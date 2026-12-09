/**
 * Recorta un clip de jugador desde slots warm de 15 min (disco local o R2)
 * en lugar de bajar el bloque horario completo del NVR.
 * Los slots warm se graban desde stream main (≤1080p); nunca sub/preview.
 */
import fs from "fs";
import path from "path";
import {
  buildWarmObjectKey,
  downloadFileFromR2,
  isR2Configured,
  presignR2GetUrl,
} from "./r2Client";
import { warmSlotsCacheDir, ensureDirs, tempDir } from "./paths";
import {
  makeBrowserMp4,
  concatNormalizedMp4s,
  probeFile,
  type ProbeInfo,
} from "./ffmpeg";

const SLOT_MIN = 15;

export type WarmSlotClipTimings = {
  downloadMs: number;
  encodeMs: number;
  slotsRequested: number;
  slotsFromCache: number;
  slotsDownloaded: number;
  bytesDownloaded: number;
  concurrency: number;
  effectiveMBps?: number;
  source: "warm_local" | "warm_r2" | "warm_mixed";
};

/** Fuentes listas para un encode único (trim+watermark) sin doble ffmpeg. */
export type WarmSlotPrepare = {
  slots: Array<{ startMin: number; path: string }>;
  firstSlotStartUtc: number;
  startUtcMs: number;
  endUtcMs: number;
  durationSec: number;
};

export type WarmSlotClipResult = {
  ok: boolean;
  clipPath?: string;
  probe?: ProbeInfo | null;
  error?: string;
  timings?: WarmSlotClipTimings;
  prepare?: WarmSlotPrepare;
};

function isWarmSlotsEnabled(): boolean {
  const raw = String(process.env.RIVIERACAM_CLIP_USE_WARM_SLOTS ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
}

function slotConcurrency(): number {
  const raw = Number(process.env.RIVIERACAM_CLIP_SEGMENT_CONCURRENCY || 6);
  return Math.max(1, Math.min(6, Number.isFinite(raw) ? raw : 6));
}

function isR2RangeSeekEnabled(): boolean {
  const raw = String(process.env.RIVIERACAM_CLIP_R2_RANGE_SEEK ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
}

function civilPartsInTz(utcMs: number, timeZone: string): {
  date: string;
  /** Minuto civil con fracción de segundos (11:59:39 → 719.65). */
  minuteOfDay: number;
} | null {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(utcMs));
    const get = (t: string) =>
      parts.find((p) => p.type === t)?.value || "";
    const date = `${get("year")}-${get("month")}-${get("day")}`;
    const hour = Number(get("hour") === "24" ? "0" : get("hour"));
    const minute = Number(get("minute"));
    const second = Number(get("second") || "0");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(hour) ||
      !Number.isFinite(minute)
    ) {
      return null;
    }
    const sec = Number.isFinite(second) ? Math.max(0, Math.min(59, second)) : 0;
    return { date, minuteOfDay: hour * 60 + minute + sec / 60 };
  } catch {
    return null;
  }
}

function localSlotPath(
  channel: number,
  date: string,
  startMin: number,
  clubSlug?: string
): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  const slot = `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
  const parts = [warmSlotsCacheDir()];
  if (clubSlug) parts.push(String(clubSlug).trim().toLowerCase());
  parts.push(`ch${channel}`, date, `${slot}.mp4`);
  return path.join(...parts);
}

/** Persiste una copia local tras el warm-up R2 (sin peticiones a Supabase). */
export function persistWarmSlotLocally(
  channel: number,
  date: string,
  startMin: number,
  sourcePath: string,
  clubSlug?: string
): string | null {
  if (!isWarmSlotsEnabled() || !fs.existsSync(sourcePath)) return null;
  try {
    ensureDirs();
    const dest = localSlotPath(channel, date, startMin, clubSlug);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(sourcePath, dest);
    return dest;
  } catch {
    return null;
  }
}

/**
 * Slots de 15 min que cubren [startMin, endMin) en minutos civiles (pueden
 * ser fraccionarios). end exclusivo: 12:00:00 no pide el slot 12:00;
 * 12:00:04 sí (bug previo: sin segundos, 11:59→12:00:04 pedía solo 11:45).
 */
function neededSlotStarts(startMin: number, endMin: number): number[] {
  const first = Math.floor(startMin / SLOT_MIN) * SLOT_MIN;
  const endExclusive = Math.max(startMin, endMin);
  const last =
    Math.floor((endExclusive - 1e-6) / SLOT_MIN) * SLOT_MIN;
  const out: number[] = [];
  for (let m = first; m <= last; m += SLOT_MIN) out.push(m);
  return out;
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i]);
    }
  }
  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: n }, () => run()));
  return out;
}

/**
 * Si hay slots warm locales o en R2 que cubren [startUtcMs, endUtcMs],
 * descarga (si hace falta) y recorta a MP4.
 */
export async function extractClipFromWarmSlots(input: {
  ffmpegPath: string;
  ffprobePath: string;
  channel: number;
  startUtcMs: number;
  endUtcMs: number;
  timeZone?: string;
  /** Prefijo R2 / caché multi-club (hub VPS). */
  clubSlug?: string;
  outPath: string;
  /**
   * Solo resuelve rutas locales/R2 (sin encode). Útil para aplicar
   * watermark+trim en un solo paso desde el worker.
   */
  prepareOnly?: boolean;
  /** Si el siguiente paso es watermark, omitir decodeSmoke intermedio. */
  skipDecodeSmoke?: boolean;
}): Promise<WarmSlotClipResult> {
  if (!isWarmSlotsEnabled()) {
    return { ok: false, error: "warm_slots_disabled" };
  }
  const tz = input.timeZone || "America/Mexico_City";
  const slug = input.clubSlug?.trim() || undefined;
  const startCivil = civilPartsInTz(input.startUtcMs, tz);
  const endCivil = civilPartsInTz(input.endUtcMs, tz);
  if (!startCivil || !endCivil || startCivil.date !== endCivil.date) {
    // Cruce de medianoche: dejar al path NVR.
    return { ok: false, error: "warm_slots_cross_day" };
  }
  const date = startCivil.date;
  const slotStarts = neededSlotStarts(
    startCivil.minuteOfDay,
    endCivil.minuteOfDay
  );
  if (!slotStarts.length) return { ok: false, error: "warm_slots_empty" };

  ensureDirs();
  const concurrency = slotConcurrency();
  const t0 = Date.now();
  type SlotReady = {
    startMin: number;
    path: string;
    ok: boolean;
    error?: string;
    cacheHit?: boolean;
    downloadedBytes?: number;
    rangeSeek?: boolean;
  };

  const prepared = await mapPool(
    slotStarts,
    concurrency,
    async (startMin): Promise<SlotReady> => {
      const local = localSlotPath(input.channel, date, startMin, slug);
      // 1) Reusar MP4 local del warm-cache / tmp del conector (0 ms de red).
      if (fs.existsSync(local) && fs.statSync(local).size > 100_000) {
        return { startMin, path: local, ok: true, cacheHit: true };
      }
      if (!isR2Configured()) {
        return { startMin, path: local, ok: false, error: "missing_local_no_r2" };
      }
      const key = buildWarmObjectKey(input.channel, date, startMin, slug);
      // 2) URL firmada + HTTP Range: FFmpeg hará -ss antes de -i (sin bajar 60 MB).
      //    En paralelo, rellena caché local para el siguiente clip del mismo slot.
      if (isR2RangeSeekEnabled()) {
        const signed = await presignR2GetUrl(key, 600);
        if (signed.ok) {
          void downloadFileFromR2(key, local).catch(() => undefined);
          return {
            startMin,
            path: signed.url,
            ok: true,
            rangeSeek: true,
            downloadedBytes: 0,
          };
        }
      }
      // 3) Fallback: bajar el slot completo a disco y reutilizarlo.
      const dl = await downloadFileFromR2(key, local);
      if (!dl.ok) {
        return { startMin, path: local, ok: false, error: dl.error };
      }
      return {
        startMin,
        path: local,
        ok: true,
        downloadedBytes: dl.byteSize,
      };
    }
  );

  const downloadMs = Date.now() - t0;
  const slotsFromCache = prepared.filter((p) => p.ok && p.cacheHit).length;
  const slotsDownloaded = prepared.filter(
    (p) => p.ok && (p.downloadedBytes || 0) > 0
  ).length;
  const bytesDownloaded = prepared.reduce(
    (sum, p) => sum + (p.downloadedBytes || 0),
    0
  );
  const anyLocal = slotsFromCache > 0;
  const anyR2 = slotsDownloaded > 0;
  const anyRange = prepared.some((p) => p.ok && p.rangeSeek);
  const failed = prepared.find((p) => !p.ok);
  if (failed) {
    return {
      ok: false,
      error: failed.error || "warm_slot_missing",
      timings: {
        downloadMs,
        encodeMs: 0,
        slotsRequested: slotStarts.length,
        slotsFromCache,
        slotsDownloaded,
        bytesDownloaded,
        concurrency,
        source: anyLocal && anyR2 ? "warm_mixed" : anyR2 ? "warm_r2" : "warm_local",
      },
    };
  }

  const tEnc = Date.now();
  const durationSec = Math.max(1, (input.endUtcMs - input.startUtcMs) / 1000);
  // Inicio del primer slot en UTC (aprox. desde el offset civil del clip).
  const firstSlotStartUtc =
    input.startUtcMs - (startCivil.minuteOfDay - slotStarts[0]) * 60_000;
  const sourceTag = (): WarmSlotClipTimings["source"] =>
    anyRange && !anyLocal
      ? "warm_r2"
      : anyLocal && (anyR2 || anyRange)
        ? "warm_mixed"
        : anyR2
          ? "warm_r2"
          : "warm_local";
  const baseTimings = (): Omit<WarmSlotClipTimings, "encodeMs" | "source"> => ({
    downloadMs,
    slotsRequested: slotStarts.length,
    slotsFromCache,
    slotsDownloaded,
    bytesDownloaded,
    concurrency,
    effectiveMBps:
      downloadMs > 0
        ? Number(((bytesDownloaded / 1e6) / (downloadMs / 1000)).toFixed(3))
        : undefined,
  });

  const prepare: WarmSlotPrepare = {
    slots: prepared.map((p) => ({ startMin: p.startMin, path: p.path })),
    firstSlotStartUtc,
    startUtcMs: input.startUtcMs,
    endUtcMs: input.endUtcMs,
    durationSec,
  };

  if (input.prepareOnly) {
    return {
      ok: true,
      prepare,
      timings: {
        ...baseTimings(),
        encodeMs: 0,
        source: sourceTag(),
      },
    };
  }

  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });

  if (prepared.length === 1) {
    const ssFirst = Math.max(0, (input.startUtcMs - firstSlotStartUtc) / 1000);
    const cut = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: prepared[0].path,
      outputPath: input.outPath,
      startOffsetSec: ssFirst,
      durationSec,
      skipDecodeSmoke: input.skipDecodeSmoke === true,
    });
    const encodeMs = Date.now() - tEnc;
    if (!cut.ok) {
      return {
        ok: false,
        error: cut.error || "warm_trim_failed",
        timings: { ...baseTimings(), encodeMs, source: sourceTag() },
        prepare,
      };
    }
    return {
      ok: true,
      clipPath: input.outPath,
      probe: cut.probe,
      prepare,
      timings: {
        ...baseTimings(),
        encodeMs: cut.encodeMs || encodeMs,
        source: sourceTag(),
      },
    };
  }

  // Varios slots: recortar cada uno a la sub-ventana y concatenar.
  const parts: string[] = [];
  let cursorUtc = input.startUtcMs;
  for (let i = 0; i < prepared.length; i += 1) {
    const startMin = prepared[i].startMin;
    const slotStartUtc =
      firstSlotStartUtc + (startMin - slotStarts[0]) * 60_000;
    const slotEndUtc = slotStartUtc + SLOT_MIN * 60_000;
    const segEnd = Math.min(input.endUtcMs, slotEndUtc);
    const segStart = Math.max(cursorUtc, input.startUtcMs);
    if (segEnd - segStart < 400) continue;
    const ss = Math.max(0, (segStart - slotStartUtc) / 1000);
    const dur = Math.max(1, (segEnd - segStart) / 1000);
    const partPath = path.join(
      tempDir(),
      `warm-part-${startMin}-${Date.now()}-${i}.mp4`
    );
    const cut = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: prepared[i].path,
      outputPath: partPath,
      startOffsetSec: ss,
      durationSec: dur,
      skipDecodeSmoke: true,
    });
    if (!cut.ok) {
      for (const p of parts) {
        try {
          fs.rmSync(p, { force: true });
        } catch {
          /* ignore */
        }
      }
      return {
        ok: false,
        error: cut.error || "warm_part_trim_failed",
        timings: {
          ...baseTimings(),
          encodeMs: Date.now() - tEnc,
          source: sourceTag(),
        },
      };
    }
    parts.push(partPath);
    cursorUtc = segEnd;
  }

  if (!parts.length) {
    return { ok: false, error: "warm_no_parts" };
  }

  let finalOk = false;
  let probe: ProbeInfo | null = null;
  if (parts.length === 1) {
    fs.renameSync(parts[0], input.outPath);
    probe = await probeFile(input.ffprobePath, input.outPath);
    finalOk = Boolean(probe);
  } else {
    const joined = await concatNormalizedMp4s({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      segmentPaths: parts,
      outputPath: input.outPath,
      workDir: tempDir(),
      targetDurationSec: durationSec,
    });
    finalOk = joined.ok;
    probe = joined.probe || null;
    for (const p of parts) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  const encodeMs = Date.now() - tEnc;
  if (!finalOk) {
    return {
      ok: false,
      error: "warm_concat_failed",
      timings: { ...baseTimings(), encodeMs, source: sourceTag() },
    };
  }

  return {
    ok: true,
    clipPath: input.outPath,
    probe,
    timings: { ...baseTimings(), encodeMs, source: sourceTag() },
  };
}

/**
 * Encode a partir de un prepare previo (sin volver a listar/bajar slots).
 */
export async function encodeWarmClipFromPrepare(input: {
  ffmpegPath: string;
  ffprobePath: string;
  prepare: WarmSlotPrepare;
  outPath: string;
  skipDecodeSmoke?: boolean;
  downloadMs?: number;
  slotsFromCache?: number;
  slotsDownloaded?: number;
  bytesDownloaded?: number;
  concurrency?: number;
  source?: WarmSlotClipTimings["source"];
}): Promise<WarmSlotClipResult> {
  const prep = input.prepare;
  const tEnc = Date.now();
  const source = input.source || "warm_local";
  const baseTimings = (): Omit<WarmSlotClipTimings, "encodeMs" | "source"> => ({
    downloadMs: input.downloadMs || 0,
    slotsRequested: prep.slots.length,
    slotsFromCache: input.slotsFromCache || 0,
    slotsDownloaded: input.slotsDownloaded || 0,
    bytesDownloaded: input.bytesDownloaded || 0,
    concurrency: input.concurrency || 1,
  });

  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });

  if (prep.slots.length === 1) {
    const ssFirst = Math.max(
      0,
      (prep.startUtcMs - prep.firstSlotStartUtc) / 1000
    );
    const cut = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: prep.slots[0].path,
      outputPath: input.outPath,
      startOffsetSec: ssFirst,
      durationSec: prep.durationSec,
      skipDecodeSmoke: input.skipDecodeSmoke === true,
    });
    const encodeMs = Date.now() - tEnc;
    if (!cut.ok) {
      return {
        ok: false,
        error: cut.error || "warm_trim_failed",
        prepare: prep,
        timings: { ...baseTimings(), encodeMs, source },
      };
    }
    return {
      ok: true,
      clipPath: input.outPath,
      probe: cut.probe,
      prepare: prep,
      timings: {
        ...baseTimings(),
        encodeMs: cut.encodeMs || encodeMs,
        source,
      },
    };
  }

  const parts: string[] = [];
  let cursorUtc = prep.startUtcMs;
  const slotStarts = prep.slots.map((s) => s.startMin);
  for (let i = 0; i < prep.slots.length; i += 1) {
    const startMin = prep.slots[i].startMin;
    const slotStartUtc =
      prep.firstSlotStartUtc + (startMin - slotStarts[0]) * 60_000;
    const slotEndUtc = slotStartUtc + SLOT_MIN * 60_000;
    const segEnd = Math.min(prep.endUtcMs, slotEndUtc);
    const segStart = Math.max(cursorUtc, prep.startUtcMs);
    if (segEnd - segStart < 400) continue;
    const ss = Math.max(0, (segStart - slotStartUtc) / 1000);
    const dur = Math.max(1, (segEnd - segStart) / 1000);
    const partPath = path.join(
      tempDir(),
      `warm-part-${startMin}-${Date.now()}-${i}.mp4`
    );
    const cut = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: prep.slots[i].path,
      outputPath: partPath,
      startOffsetSec: ss,
      durationSec: dur,
      skipDecodeSmoke: true,
    });
    if (!cut.ok) {
      for (const p of parts) {
        try {
          fs.rmSync(p, { force: true });
        } catch {
          /* ignore */
        }
      }
      return {
        ok: false,
        error: cut.error || "warm_part_trim_failed",
        prepare: prep,
        timings: {
          ...baseTimings(),
          encodeMs: Date.now() - tEnc,
          source,
        },
      };
    }
    parts.push(partPath);
    cursorUtc = segEnd;
  }

  if (!parts.length) {
    return { ok: false, error: "warm_no_parts", prepare: prep };
  }

  let finalOk = false;
  let probe: ProbeInfo | null = null;
  if (parts.length === 1) {
    fs.renameSync(parts[0], input.outPath);
    probe = await probeFile(input.ffprobePath, input.outPath);
    finalOk = Boolean(probe);
  } else {
    const joined = await concatNormalizedMp4s({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      segmentPaths: parts,
      outputPath: input.outPath,
      workDir: tempDir(),
      targetDurationSec: prep.durationSec,
    });
    finalOk = joined.ok;
    probe = joined.probe || null;
    for (const p of parts) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  const encodeMs = Date.now() - tEnc;
  if (!finalOk) {
    return {
      ok: false,
      error: "warm_concat_failed",
      prepare: prep,
      timings: { ...baseTimings(), encodeMs, source },
    };
  }
  return {
    ok: true,
    clipPath: input.outPath,
    probe,
    prepare: prep,
    timings: { ...baseTimings(), encodeMs, source },
  };
}

export const __test = {
  neededSlotStarts,
  localSlotPath,
  isWarmSlotsEnabled,
  civilPartsInTz,
  SLOT_MIN,
};
