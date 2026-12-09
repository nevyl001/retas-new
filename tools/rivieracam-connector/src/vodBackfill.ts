/**
 * Backfill VOD NVR (secundario): rellena huecos de slots warm en R2.
 * Loguea stdout/stderr completos si falla.
 */
import fs from "fs";
import path from "path";
import type { CameraEndpoint } from "./cameraCatalog";
import type { HubConfig } from "./hubConfig";
import { extractClip } from "./reolinkExtract";
import { makeWarmR2Mp4 } from "./ffmpeg";
import { persistWarmSlotLocally } from "./clipFromWarmSlots";
import {
  buildWarmObjectKey,
  isR2Configured,
  listR2Keys,
  r2ObjectExists,
  uploadFileToR2,
} from "./r2Client";
import { connectorHome, ensureDirs, tempDir } from "./paths";
import {
  civilPartsInTz,
  lastClosedSlot,
  SLOT_MIN,
  slotLabel,
} from "./slotClock";
import { DAY_END_MIN, DAY_START_MIN, shiftCivilDate } from "./vodCoverage";

function logDir(): string {
  return path.join(connectorHome(), "logs");
}

function writeBackfillLog(input: {
  endpoint: CameraEndpoint;
  date: string;
  startMin: number;
  error: string;
  stdout?: string;
  stderr?: string;
}): string {
  ensureDirs();
  fs.mkdirSync(logDir(), { recursive: true });
  const name = `backfill-${input.endpoint.clubSlug}-ch${input.endpoint.channel}-${input.date}-${slotLabel(input.startMin)}-${Date.now()}.log`;
  const p = path.join(logDir(), name);
  const body = [
    `ts=${new Date().toISOString()}`,
    `club=${input.endpoint.clubSlug}`,
    `channel=${input.endpoint.channel}`,
    `camera=${input.endpoint.cameraId}`,
    `date=${input.date}`,
    `startMin=${input.startMin}`,
    `error=${input.error}`,
    "",
    "===== STDOUT =====",
    input.stdout || "",
    "",
    "===== STDERR =====",
    input.stderr || "",
    "",
  ].join("\n");
  fs.writeFileSync(p, body, "utf8");
  return p;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function localRangeIso(
  date: string,
  startMin: number,
  endMin: number
): { from: string; to: string } {
  return {
    from: `${date}T${pad(Math.floor(startMin / 60))}:${pad(startMin % 60)}:00`,
    to: `${date}T${pad(Math.floor(endMin / 60))}:${pad(endMin % 60)}:00`,
  };
}

/** Lista startMin faltantes en [dayStart, dayEnd) para una fecha. */
export async function listMissingSlots(input: {
  clubSlug: string;
  channel: number;
  date: string;
  dayStartMin: number;
  dayEndMin: number;
}): Promise<number[]> {
  const prefix = `${input.clubSlug}/ch${input.channel}/${input.date}/`;
  const keys = await listR2Keys(prefix, 200);
  const have = new Set<number>();
  for (const k of keys) {
    const base = path.basename(k, ".mp4");
    const m = /^(\d{2})-(\d{2})$/.exec(base);
    if (!m) continue;
    have.add(Number(m[1]) * 60 + Number(m[2]));
  }
  const missing: number[] = [];
  for (
    let t = input.dayStartMin;
    t < input.dayEndMin;
    t += SLOT_MIN
  ) {
    if (!have.has(t)) missing.push(t);
  }
  return missing;
}

export type BackfillResult = {
  attempted: number;
  uploaded: number;
  failed: number;
  logs: string[];
};

/**
 * Intenta rellenar hasta `maxSlots` huecos recientes vía extractClip NVR.
 * Requiere alias reolink alcanzable; si falla, deja log completo.
 */
export async function runVodBackfill(input: {
  hub: HubConfig;
  endpoint: CameraEndpoint;
  maxSlots?: number;
}): Promise<BackfillResult> {
  const { hub, endpoint } = input;
  const out: BackfillResult = {
    attempted: 0,
    uploaded: 0,
    failed: 0,
    logs: [],
  };
  if (!isR2Configured()) return out;
  if (!endpoint.nvrHost && !endpoint.rtspMainUrl) return out;

  const alias =
    String(process.env.RIVIERACAM_HUB_NVR_ALIAS || "").trim() ||
    `${endpoint.clubSlug}-ch${endpoint.channel}`;

  const closed = lastClosedSlot(hub.slotTimeZone);
  const today = civilPartsInTz(hub.slotTimeZone).date;
  const dates = [today, shiftCivilDate(today, -1)];
  const candidates: Array<{ date: string; startMin: number }> = [];

  for (const date of dates) {
    const missing = await listMissingSlots({
      clubSlug: endpoint.clubSlug,
      channel: endpoint.channel,
      date,
      dayStartMin: hub.dayStartMin,
      dayEndMin: hub.dayEndMin,
    });
    for (const startMin of missing) {
      // No backfill del slot aún abierto.
      if (date === closed.date && startMin > closed.startMin) continue;
      if (date === closed.date && startMin === closed.startMin + SLOT_MIN) {
        continue;
      }
      candidates.push({ date, startMin });
    }
  }

  // Más recientes primero.
  candidates.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return b.startMin - a.startMin;
  });

  const maxSlots = Math.max(1, Math.min(8, input.maxSlots ?? 2));
  const slice = candidates.slice(0, maxSlots);

  for (const slot of slice) {
    out.attempted += 1;
    const objectKey = buildWarmObjectKey(
      endpoint.channel,
      slot.date,
      slot.startMin,
      endpoint.clubSlug
    );
    if (await r2ObjectExists(objectKey)) continue;

    const endMin = slot.startMin + SLOT_MIN;
    const { from, to } = localRangeIso(slot.date, slot.startMin, endMin);
    const work = path.join(
      tempDir(),
      `backfill-${endpoint.clubSlug}-${slot.date}-${slotLabel(slot.startMin)}`
    );
    fs.mkdirSync(work, { recursive: true });
    const rawPath = path.join(work, "raw.mp4");
    const outPath = path.join(work, "warm.mp4");

    const extracted = await extractClip({
      reolinkCli: hub.reolinkCliPath,
      ffmpegPath: hub.ffmpegPath,
      ffprobePath: hub.ffprobePath,
      alias,
      channel: endpoint.channel,
      fromLocal: from,
      toLocal: to,
      outPath: rawPath,
      stream: "main",
      allowStreamFallback: false,
      maxOutputWidth: 1920,
    });

    if (!extracted.ok || !extracted.clipPath) {
      out.failed += 1;
      const logPath = writeBackfillLog({
        endpoint,
        date: slot.date,
        startMin: slot.startMin,
        error: extracted.error || extracted.detail || "extract_failed",
        stdout: extracted.timings
          ? JSON.stringify(extracted.timings)
          : undefined,
        stderr: extracted.detail || extracted.error || "",
      });
      out.logs.push(logPath);
      console.log(
        JSON.stringify({
          event: "vod_backfill_failed",
          ts: new Date().toISOString(),
          clubSlug: endpoint.clubSlug,
          channel: endpoint.channel,
          date: slot.date,
          startMin: slot.startMin,
          error: extracted.error || "extract_failed",
          logPath,
        })
      );
      continue;
    }

    const packed = await makeWarmR2Mp4({
      ffmpegPath: hub.ffmpegPath,
      ffprobePath: hub.ffprobePath,
      inputPath: extracted.clipPath,
      outputPath: outPath,
    });
    const uploadPath =
      packed.ok && fs.existsSync(outPath) ? outPath : extracted.clipPath;
    const up = await uploadFileToR2(objectKey, uploadPath);
    if (!up.ok) {
      out.failed += 1;
      const logPath = writeBackfillLog({
        endpoint,
        date: slot.date,
        startMin: slot.startMin,
        error: up.error || "upload_failed",
      });
      out.logs.push(logPath);
      continue;
    }
    persistWarmSlotLocally(
      endpoint.channel,
      slot.date,
      slot.startMin,
      uploadPath,
      endpoint.clubSlug
    );
    out.uploaded += 1;
    console.log(
      JSON.stringify({
        event: "vod_backfill_uploaded",
        ts: new Date().toISOString(),
        clubSlug: endpoint.clubSlug,
        channel: endpoint.channel,
        objectKey,
        byteSize: up.byteSize,
      })
    );
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  return out;
}

// Re-export for tests / callers that already import DAY_* from vodCoverage.
export { DAY_START_MIN, DAY_END_MIN };
