import fs from "fs";
import path from "path";
import {
  isElementaryH264,
  makeBrowserMp4,
  makeBrowserMp4FromElementary,
  probeFile,
  type ProbeInfo,
} from "./ffmpeg";
import { blocksCacheDir, ensureDirs, tempDir } from "./paths";
import { runCmd } from "./runCmd";

export type ExtractMode = "auto_range" | "auto_block_trim" | "failed";
export type VodStream = "sub" | "main";

export type ExtractResult = {
  ok: boolean;
  mode: ExtractMode;
  clipPath?: string;
  probe?: ProbeInfo | null;
  error?: string;
  /** Cuando la automática falla: export manual en Reolink Client es referencia, no integración. */
  manualReferenceRequired?: boolean;
  detail?: string;
};

export type VodFile = {
  name: string;
  start?: string;
  end?: string;
  size?: number;
  streamType?: string;
};

function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(t.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function isRangeMagicError(stderr: string, stdout: string): boolean {
  const blob = `${stderr}\n${stdout}`.toLowerCase();
  return (
    blob.includes("unknown bc media packet magic") ||
    blob.includes("packet magic") ||
    /\b400\b/.test(blob)
  );
}

function normalizeVodItem(raw: Record<string, unknown>): VodFile | null {
  const name = String(raw.name || "").trim();
  if (!name) return null;
  const start = String(raw.startTime || raw.start || "").trim() || undefined;
  const end = String(raw.endTime || raw.end || "").trim() || undefined;
  const sizeRaw = raw.fileSize ?? raw.size;
  const size =
    typeof sizeRaw === "number"
      ? sizeRaw
      : Number.isFinite(Number(sizeRaw))
        ? Number(sizeRaw)
        : undefined;
  const streamType = String(raw.streamType || "").trim() || undefined;
  return { name, start, end, size, streamType };
}

/** Normaliza la respuesta real de reolink-cli (`data.items`) y variantes legacy. */
export function parseVodSearchFiles(parsed: unknown): VodFile[] {
  if (!parsed || typeof parsed !== "object") return [];
  const data = (parsed as { data?: unknown }).data;
  if (!data) return [];
  if (Array.isArray(data)) {
    return data
      .map((x) =>
        x && typeof x === "object"
          ? normalizeVodItem(x as Record<string, unknown>)
          : null
      )
      .filter((x): x is VodFile => Boolean(x));
  }
  if (typeof data !== "object") return [];
  const obj = data as {
    items?: unknown[];
    files?: unknown[];
    recordings?: unknown[];
  };
  const list = obj.items || obj.files || obj.recordings || [];
  if (!Array.isArray(list)) return [];
  return list
    .map((x) =>
      x && typeof x === "object"
        ? normalizeVodItem(x as Record<string, unknown>)
        : null
    )
    .filter((x): x is VodFile => Boolean(x));
}

export function pickOverlappingFile(
  files: VodFile[],
  fromLocal: string,
  toLocal: string
): VodFile | null {
  if (!files.length) return null;
  const fromMs = parseLocalDateTime(fromLocal)?.getTime() ?? NaN;
  const toMs = parseLocalDateTime(toLocal)?.getTime() ?? NaN;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return files[0] || null;
  }
  let best: VodFile | null = null;
  let bestOverlap = -1;
  for (const f of files) {
    const s = f.start ? parseLocalDateTime(f.start)?.getTime() : NaN;
    const e = f.end ? parseLocalDateTime(f.end)?.getTime() : NaN;
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    const overlap = Math.min(e as number, toMs) - Math.max(s as number, fromMs);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = f;
    }
  }
  if (best && bestOverlap > 0) return best;
  return files[0] || null;
}

export async function vodSearch(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  stream?: VodStream;
}): Promise<{ ok: boolean; files: VodFile[]; raw?: string; error?: string }> {
  const stream = input.stream || "sub";
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "--output",
      "json",
      "vod",
      "search",
      "--stream",
      stream,
      "--from",
      input.fromLocal,
      "--to",
      input.toLocal,
      "--limit",
      "0",
    ],
    { timeoutMs: 120_000 }
  );
  const parsed = parseJsonLoose(res.stdout);
  if (res.code !== 0 && !parsed) {
    return {
      ok: false,
      files: [],
      error: res.stderr || "vod_search_failed",
      raw: res.stdout,
    };
  }
  const files = parseVodSearchFiles(parsed);
  return { ok: true, files, raw: res.stdout };
}

async function downloadByRange(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
  stream?: VodStream;
}): Promise<{ ok: boolean; error?: string; magic?: boolean }> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const stream = input.stream || "sub";
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "vod",
      "download",
      "--stream",
      stream,
      "--from",
      input.fromLocal,
      "--to",
      input.toLocal,
      "-o",
      input.outPath,
    ],
    { timeoutMs: 600_000 }
  );
  if (
    res.code === 0 &&
    fs.existsSync(input.outPath) &&
    fs.statSync(input.outPath).size > 0
  ) {
    return { ok: true };
  }
  const magic = isRangeMagicError(res.stderr, res.stdout);
  return {
    ok: false,
    magic,
    error: (res.stderr || res.stdout || "range_download_failed").slice(0, 500),
  };
}

async function downloadByName(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  name: string;
  outPath: string;
  stream?: VodStream;
}): Promise<{ ok: boolean; error?: string }> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const stream = input.stream || "sub";
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "vod",
      "download",
      "--stream",
      stream,
      input.name,
      "-o",
      input.outPath,
    ],
    { timeoutMs: 900_000 }
  );
  if (
    res.code === 0 &&
    fs.existsSync(input.outPath) &&
    fs.statSync(input.outPath).size > 0
  ) {
    return { ok: true };
  }
  return {
    ok: false,
    error: (res.stderr || res.stdout || "name_download_failed").slice(0, 500),
  };
}

function parseLocalDateTime(local: string): Date | null {
  // Device-local without offset: treat as wall clock; Date parses as local machine TZ.
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? d : null;
}

function blockCacheKey(
  alias: string,
  channel: number,
  name: string,
  stream: VodStream
): string {
  const safe = name.replace(/[^\w.-]+/g, "_");
  return `${alias}_ch${channel}_${stream}_${safe}`;
}

/**
 * Extrae un clip navegable. Intenta corte en dispositivo; si falla (magic),
 * descarga el bloque completo una vez, lo cachea y recorta con ffmpeg.
 * scrub → stream sub; descarga de jugada → main (con fallback sub si hace falta).
 */
export async function extractClip(input: {
  reolinkCli: string;
  ffmpegPath: string;
  ffprobePath: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
  /** scrub_play → sub; history_mark/live_mark/dvr → main then sub fallback */
  stream?: VodStream;
  allowStreamFallback?: boolean;
}): Promise<ExtractResult> {
  ensureDirs();
  const work = path.join(tempDir(), `extract-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });
  const primary: VodStream = input.stream || "sub";
  const streams: VodStream[] =
    input.allowStreamFallback && primary === "main"
      ? ["main", "sub"]
      : [primary];

  try {
    let lastError = "";
    for (const stream of streams) {
      const result = await extractClipWithStream({
        ...input,
        stream,
        work,
      });
      if (result.ok) return result;
      lastError = result.error || lastError;
      if (!input.allowStreamFallback) return result;
    }
    return {
      ok: false,
      mode: "failed",
      error: lastError || "extract_failed",
      manualReferenceRequired: true,
    };
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

async function extractClipWithStream(input: {
  reolinkCli: string;
  ffmpegPath: string;
  ffprobePath: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
  stream: VodStream;
  work: string;
}): Promise<ExtractResult> {
  const rangeOut = path.join(input.work, `range-${input.stream}.bin`);
  const range = await downloadByRange({
    reolinkCli: input.reolinkCli,
    alias: input.alias,
    channel: input.channel,
    fromLocal: input.fromLocal,
    toLocal: input.toLocal,
    outPath: rangeOut,
    stream: input.stream,
  });

  if (range.ok) {
    const mp4 = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: rangeOut,
      outputPath: input.outPath,
    });
    if (mp4.ok) {
      return {
        ok: true,
        mode: "auto_range",
        clipPath: input.outPath,
        probe: mp4.probe,
        detail: `stream_${input.stream}`,
      };
    }
  } else if (!range.magic) {
    return {
      ok: false,
      mode: "failed",
      error: range.error || "range_download_failed",
      manualReferenceRequired: true,
      detail: `auto_range_failed_non_magic_${input.stream}`,
    };
  }

  const search = await vodSearch({
    reolinkCli: input.reolinkCli,
    alias: input.alias,
    channel: input.channel,
    fromLocal: input.fromLocal,
    toLocal: input.toLocal,
    stream: input.stream,
  });
  if (!search.ok || search.files.length === 0) {
    return {
      ok: false,
      mode: "failed",
      error: search.error || "no_recordings_in_window",
      manualReferenceRequired: true,
      detail: range.error,
    };
  }

  const file = pickOverlappingFile(
    search.files,
    input.fromLocal,
    input.toLocal
  );
  if (!file?.name) {
    return {
      ok: false,
      mode: "failed",
      error: "recording_name_missing",
      manualReferenceRequired: true,
    };
  }

  const cacheKey = blockCacheKey(
    input.alias,
    input.channel,
    file.name,
    input.stream
  );
  const cached = path.join(blocksCacheDir(), cacheKey);
  if (!fs.existsSync(cached) || fs.statSync(cached).size === 0) {
    const dl = await downloadByName({
      reolinkCli: input.reolinkCli,
      alias: input.alias,
      channel: input.channel,
      name: file.name,
      outPath: cached,
      stream: input.stream,
    });
    if (!dl.ok) {
      return {
        ok: false,
        mode: "failed",
        error: dl.error || "block_download_failed",
        manualReferenceRequired: true,
        detail: `download_by_name_failed_${input.stream}`,
      };
    }
  }

  const elementary = await isElementaryH264(input.ffprobePath, cached);
  const windowStart = parseLocalDateTime(input.fromLocal);
  const windowEnd = parseLocalDateTime(input.toLocal);
  const blockStart = file.start ? parseLocalDateTime(file.start) : null;
  const blockEnd = file.end ? parseLocalDateTime(file.end) : null;

  if (
    elementary &&
    blockStart &&
    blockEnd &&
    windowStart &&
    windowEnd
  ) {
    const mp4Es = await makeBrowserMp4FromElementary({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: cached,
      outputPath: input.outPath,
      blockStartMs: blockStart.getTime(),
      blockEndMs: blockEnd.getTime(),
      windowStartMs: windowStart.getTime(),
      windowEndMs: windowEnd.getTime(),
      workDir: input.work,
    });
    if (!mp4Es.ok) {
      return {
        ok: false,
        mode: "failed",
        error: mp4Es.error || "elementary_trim_failed",
        manualReferenceRequired: true,
        probe: mp4Es.probe,
      };
    }
    return {
      ok: true,
      mode: "auto_block_trim",
      clipPath: input.outPath,
      probe: mp4Es.probe,
      detail: `stream_${input.stream}_es_block_${file.name}`,
    };
  }

  const blockProbe = await probeFile(input.ffprobePath, cached);
  if (!blockProbe) {
    return {
      ok: false,
      mode: "failed",
      error: "block_probe_failed",
      manualReferenceRequired: true,
      detail: "downloaded_file_not_valid_media",
    };
  }

  let startOffsetSec = 0;
  let durationSec: number | undefined;
  if (blockStart && windowStart && windowEnd) {
    startOffsetSec = Math.max(
      0,
      (windowStart.getTime() - blockStart.getTime()) / 1000
    );
    durationSec = Math.max(
      1,
      (windowEnd.getTime() - windowStart.getTime()) / 1000
    );
  }

  const mp4 = await makeBrowserMp4({
    ffmpegPath: input.ffmpegPath,
    ffprobePath: input.ffprobePath,
    inputPath: cached,
    outputPath: input.outPath,
    startOffsetSec,
    durationSec,
  });
  if (!mp4.ok) {
    return {
      ok: false,
      mode: "failed",
      error: mp4.error || "trim_failed",
      manualReferenceRequired: true,
      probe: mp4.probe,
    };
  }
  return {
    ok: true,
    mode: "auto_block_trim",
    clipPath: input.outPath,
    probe: mp4.probe,
    detail: `stream_${input.stream}_block_${file.name}`,
  };
}

/** Consolida items VOD en tramos recorded para la barra 07–23. */
export function consolidateCoverageSegments(
  files: VodFile[],
  dayStartMin: number,
  dayEndMin: number
): Array<{ startMin: number; endMin: number; kind: "recorded" | "gap" }> {
  const recorded: Array<{ startMin: number; endMin: number }> = [];
  for (const f of files) {
    if (!f.start || !f.end) continue;
    const s = parseLocalDateTime(f.start);
    const e = parseLocalDateTime(f.end);
    if (!s || !e) continue;
    const startMin = s.getHours() * 60 + s.getMinutes();
    const endMin = e.getHours() * 60 + e.getMinutes() + (e.getSeconds() > 0 ? 1 : 0);
    const a = Math.max(dayStartMin, startMin);
    const b = Math.min(dayEndMin, endMin);
    if (b > a) recorded.push({ startMin: a, endMin: b });
  }
  recorded.sort((x, y) => x.startMin - y.startMin);
  const merged: Array<{ startMin: number; endMin: number }> = [];
  for (const r of recorded) {
    const last = merged[merged.length - 1];
    if (last && r.startMin <= last.endMin + 1) {
      last.endMin = Math.max(last.endMin, r.endMin);
    } else {
      merged.push({ ...r });
    }
  }
  const out: Array<{ startMin: number; endMin: number; kind: "recorded" | "gap" }> =
    [];
  let cursor = dayStartMin;
  for (const m of merged) {
    if (m.startMin > cursor) {
      out.push({ startMin: cursor, endMin: m.startMin, kind: "gap" });
    }
    out.push({ startMin: m.startMin, endMin: m.endMin, kind: "recorded" });
    cursor = Math.max(cursor, m.endMin);
  }
  if (cursor < dayEndMin) {
    out.push({ startMin: cursor, endMin: dayEndMin, kind: "gap" });
  }
  if (!out.length) {
    out.push({ startMin: dayStartMin, endMin: dayEndMin, kind: "gap" });
  }
  return out;
}
