import fs from "fs";
import path from "path";
import { blocksCacheDir, ensureDirs, tempDir } from "./paths";
import { runCmd } from "./runCmd";
import {
  concatNormalizedMp4s,
  isElementaryOrReolinkBlock,
  makeBrowserMp4,
  makeBrowserMp4FromElementary,
  probeFile,
  type ProbeInfo,
} from "./ffmpeg";
import {
  isValidCachedBlock,
  makePartPath,
  pruneBlockCache,
  touchCachedBlock,
} from "./blockCache";

export type VodStream = "main" | "sub";

export type VodFile = {
  name: string;
  start?: string;
  end?: string;
  size?: number;
  streamType?: string;
};

export type ExtractTimings = {
  searchMs: number;
  downloadMs: number;
  demuxMs: number;
  encodeMs: number;
  cacheHits: number;
  blocksDownloaded: number;
  blocksUsed: number;
  realFps?: number;
  /** Segmentos/bloques pedidos (NVR o warm). */
  slotsRequested?: number;
  bytesDownloaded?: number;
  concurrency?: number;
  effectiveMBps?: number;
  downloadSource?: string;
};

export type ExtractResult = {
  ok: boolean;
  mode: "auto_range" | "auto_block_trim" | "auto_multi_block_concat" | "failed";
  clipPath?: string;
  probe?: ProbeInfo | null;
  error?: string;
  detail?: string;
  manualReferenceRequired?: boolean;
  streamUsed?: VodStream;
  timings?: ExtractTimings;
};

// Recuerda en memoria alias/canal/stream donde el NVR rechazó vod download --from/--to (cmd 143)
// para evitar perder ~3 s en cada job repitiendo un comando no soportado por el NVR.
const unsupportedRangeKeys = new Set<string>();

function rangeSupportKey(alias: string, channel: number, stream: VodStream): string {
  return `${alias}|ch${channel}|${stream}`;
}

export function resetUnsupportedRangeCache(): void {
  unsupportedRangeKeys.clear();
}

export function isRangeMagicError(stderr: string, stdout: string): boolean {
  const combined = `${stderr}\n${stdout}`;
  return (
    /unknown bc media packet magic/i.test(combined) ||
    /invalid.*magic/i.test(combined) ||
    /status\s*400/i.test(combined)
  );
}

export function isNvrUnreachableError(stderr: string, stdout: string): boolean {
  const combined = `${stderr}\n${stdout}`;
  return (
    /connection refused/i.test(combined) ||
    /timed out/i.test(combined) ||
    /no route to host/i.test(combined) ||
    /network is unreachable/i.test(combined) ||
    /failed to connect/i.test(combined) ||
    /dns/i.test(combined)
  );
}

function parseJsonSafe(s: string): unknown {
  const trimmed = s.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function parseVodSearchFiles(parsed: unknown): VodFile[] {
  if (!parsed || typeof parsed !== "object") return [];
  const obj = parsed as Record<string, unknown>;
  const data = (obj.data && typeof obj.data === "object"
    ? obj.data
    : obj) as Record<string, unknown>;
  const rawList =
    (Array.isArray(data.items) && data.items) ||
    (Array.isArray(data.files) && data.files) ||
    (Array.isArray(data.recordings) && data.recordings) ||
    (Array.isArray(obj.files) && obj.files) ||
    (Array.isArray(parsed) && parsed) ||
    [];
  const out: VodFile[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = String(r.name || r.fileName || r.file || "").trim();
    if (!name) continue;
    const start = r.startTime
      ? String(r.startTime)
      : r.start
        ? String(r.start)
        : r.from
          ? String(r.from)
          : undefined;
    const end = r.endTime
      ? String(r.endTime)
      : r.end
        ? String(r.end)
        : r.to
          ? String(r.to)
          : undefined;
    const rawSize = r.fileSize ?? r.size;
    out.push({
      name,
      start,
      end,
      size: typeof rawSize === "number" ? rawSize : undefined,
      streamType: r.streamType ? String(r.streamType) : undefined,
    });
  }
  return out;
}

export function parseLocalDateTime(s: string): Date | null {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
      String(s || "").trim()
    );
  if (!m) return null;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] || "0")
  );
}

/**
 * Devuelve los bloques VOD que solapan [fromLocal, toLocal],
 * ordenados cronológicamente, más `margin` vecinos a cada lado
 * (default 1) para margen de corte.
 */
export function pickOverlappingFiles(
  files: VodFile[],
  fromLocal: string,
  toLocal: string,
  margin: number = 0
): VodFile[] {
  if (!files.length) return [];
  const a = parseLocalDateTime(fromLocal)?.getTime();
  const b = parseLocalDateTime(toLocal)?.getTime();
  if (a == null || b == null || b <= a) return [files[0]];

  const sorted = [...files].sort((x, y) => {
    const xs = x.start ? parseLocalDateTime(x.start)?.getTime() ?? 0 : 0;
    const ys = y.start ? parseLocalDateTime(y.start)?.getTime() ?? 0 : 0;
    return xs - ys;
  });

  // Deduplicar por nombre preservando orden.
  const unique: VodFile[] = [];
  const seen = new Set<string>();
  for (const f of sorted) {
    if (!f.name || seen.has(f.name)) continue;
    seen.add(f.name);
    unique.push(f);
  }

  const hitIdx: number[] = [];
  unique.forEach((f, i) => {
    const fs0 = f.start ? parseLocalDateTime(f.start)?.getTime() : null;
    const fe0 = f.end ? parseLocalDateTime(f.end)?.getTime() : null;
    if (fs0 == null || fe0 == null) return;
    if (fs0 < b && fe0 > a) hitIdx.push(i);
  });

  if (!hitIdx.length) return [];

  const safeMargin = Math.max(0, Math.floor(margin));
  const from = Math.max(0, hitIdx[0] - safeMargin);
  const to = Math.min(unique.length - 1, hitIdx[hitIdx.length - 1] + safeMargin);
  return unique.slice(from, to + 1);
}

/** Descarga en paralelo con concurrencia acotada. */
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  const out: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, () => run()));
  return out;
}

function segmentDownloadConcurrency(): number {
  const raw = Number(process.env.RIVIERACAM_CLIP_SEGMENT_CONCURRENCY || 5);
  return Math.max(1, Math.min(6, Number.isFinite(raw) ? raw : 5));
}

/** Mantiene compatibilidad con callers existentes que esperan un solo bloque. */
export function pickOverlappingFile(
  files: VodFile[],
  fromLocal: string,
  toLocal: string
): VodFile | null {
  const list = pickOverlappingFiles(files, fromLocal, toLocal);
  return list[0] || files[0] || null;
}

export async function vodSearch(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  stream?: VodStream;
  limit?: number;
}): Promise<{ ok: boolean; files: VodFile[]; error?: string; unreachable?: boolean; raw?: unknown }> {
  const stream = input.stream || "sub";
  const args = [
    "-c",
    input.alias,
    "--channel",
    String(input.channel),
    "vod",
    "search",
    "--from",
    input.fromLocal,
    "--to",
    input.toLocal,
    "--stream",
    stream,
    "--limit",
    String(input.limit ?? 200),
  ];
  const res = await runCmd(input.reolinkCli, args, { timeoutMs: 90_000 });
  const parsed = parseJsonSafe(res.stdout);
  if (res.code !== 0) {
    const unreachable = isNvrUnreachableError(res.stderr, res.stdout);
    return {
      ok: false,
      files: [],
      unreachable,
      error: unreachable
        ? "nvr_unreachable"
        : `vod_search_exit_${res.code}:${(res.stderr || res.stdout).slice(0, 300)}`,
      raw: parsed,
    };
  }
  return { ok: true, files: parseVodSearchFiles(parsed), raw: parsed };
}

function blockCacheKey(
  alias: string,
  channel: number,
  name: string,
  stream: VodStream
): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return `${alias}_ch${channel}_${stream}_${safe}`;
}

async function downloadByRange(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
  stream: VodStream;
}): Promise<{ ok: boolean; magic: boolean; unreachable?: boolean; error?: string }> {
  const args = [
    "-c",
    input.alias,
    "--channel",
    String(input.channel),
    "vod",
    "download",
    "--from",
    input.fromLocal,
    "--to",
    input.toLocal,
    "--stream",
    input.stream,
    "--file",
    input.outPath,
  ];
  const res = await runCmd(input.reolinkCli, args, { timeoutMs: 600_000 });
  if (res.code === 0 && fs.existsSync(input.outPath) && fs.statSync(input.outPath).size > 0) {
    return { ok: true, magic: false };
  }
  const magic = isRangeMagicError(res.stderr, res.stdout);
  const unreachable = isNvrUnreachableError(res.stderr, res.stdout);
  return {
    ok: false,
    magic,
    unreachable,
    error: unreachable
      ? "nvr_unreachable"
      : `${res.stderr || res.stdout}`.slice(0, 300) || `exit_${res.code}`,
  };
}

async function downloadByNameAtomic(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  name: string;
  targetPath: string;
  expectedBytes?: number;
  stream: VodStream;
}): Promise<{ ok: boolean; unreachable?: boolean; error?: string }> {
  const partPath = makePartPath(input.targetPath);
  const args = [
    "-c",
    input.alias,
    "--channel",
    String(input.channel),
    "vod",
    "download",
    "--stream",
    input.stream,
    "--file",
    partPath,
    input.name,
  ];
  try {
    const res = await runCmd(input.reolinkCli, args, { timeoutMs: 900_000 });
    if (res.code !== 0) {
      const unreachable = isNvrUnreachableError(res.stderr, res.stdout);
      return {
        ok: false,
        unreachable,
        error: unreachable
          ? "nvr_unreachable"
          : `${res.stderr || res.stdout}`.slice(0, 300) || `exit_${res.code}`,
      };
    }
    if (!isValidCachedBlock(partPath, input.expectedBytes)) {
      return {
        ok: false,
        error: "downloaded_block_truncated_or_empty",
      };
    }
    fs.renameSync(partPath, input.targetPath);
    return { ok: true };
  } finally {
    try {
      if (fs.existsSync(partPath)) {
        fs.rmSync(partPath, { force: true });
      }
    } catch {
      /* ignore */
    }
  }
}

/**
 * Extrae clip MP4 compatible navegador a velocidad real 1x:
 * 1. Intenta vod download --from/--to si el NVR lo soporta (salta tras primer error magic).
 * 2. Busca TODOS los bloques solapados vía vod search (expandiendo ±2 min el query para
 *    no perder el bloque contenedor en bordes de hora).
 * 3. Descarga atómicamente los bloques faltantes a cache/blocks (con poda LRU/TTL).
 * 4. Extrae cada sub-ventana con FPS reales medidos (contenedor Reolink 00dc/01dc o ffprobe).
 * 5. Si cruza 2+ bloques, normaliza cada segmento y concatena limpiamente sin saltos.
 */
export async function extractClip(input: {
  reolinkCli: string;
  ffmpegPath: string;
  ffprobePath: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  startUtcMs?: number;
  endUtcMs?: number;
  outPath: string;
  stream?: VodStream;
  allowStreamFallback?: boolean;
  /** Ancho máximo de salida (1920 ≈ 1080p). Aplica a main/HEVC sin upscale. */
  maxOutputWidth?: number;
}): Promise<ExtractResult> {
  ensureDirs();
  const work = fs.mkdtempSync(path.join(tempDir(), "extract-"));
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
        maxOutputWidth: input.maxOutputWidth,
      });
      if (result.ok) return result;
      lastError = result.error || lastError;
      if (!input.allowStreamFallback || result.error === "nvr_unreachable") {
        return result;
      }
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
  startUtcMs?: number;
  endUtcMs?: number;
  outPath: string;
  stream: VodStream;
  work: string;
  maxOutputWidth?: number;
}): Promise<ExtractResult> {
  const timings: ExtractTimings = {
    searchMs: 0,
    downloadMs: 0,
    demuxMs: 0,
    encodeMs: 0,
    cacheHits: 0,
    blocksDownloaded: 0,
    blocksUsed: 0,
  };

  const rKey = rangeSupportKey(input.alias, input.channel, input.stream);
  let rangeErr: string | undefined;

  if (!unsupportedRangeKeys.has(rKey)) {
    const rangeOut = path.join(input.work, `range-${input.stream}.bin`);
    const tRange = Date.now();
    const range = await downloadByRange({
      reolinkCli: input.reolinkCli,
      alias: input.alias,
      channel: input.channel,
      fromLocal: input.fromLocal,
      toLocal: input.toLocal,
      outPath: rangeOut,
      stream: input.stream,
    });
    timings.downloadMs += Date.now() - tRange;

    if (range.ok) {
      const mp4 = await makeBrowserMp4({
        ffmpegPath: input.ffmpegPath,
        ffprobePath: input.ffprobePath,
        inputPath: rangeOut,
        outputPath: input.outPath,
      });
      timings.encodeMs += mp4.encodeMs || 0;
      if (mp4.ok) {
        return {
          ok: true,
          mode: "auto_range",
          clipPath: input.outPath,
          probe: mp4.probe,
          detail: `stream_${input.stream}`,
          streamUsed: input.stream,
          timings,
        };
      }
    } else if (range.magic) {
      unsupportedRangeKeys.add(rKey);
      rangeErr = range.error;
    } else {
      return {
        ok: false,
        mode: "failed",
        error: range.unreachable ? "nvr_unreachable" : range.error || "range_download_failed",
        manualReferenceRequired: true,
        detail: `auto_range_failed_non_magic_${input.stream}`,
        streamUsed: input.stream,
        timings,
      };
    }
  }

  const tSearch = Date.now();
  const search = await vodSearch({
    reolinkCli: input.reolinkCli,
    alias: input.alias,
    channel: input.channel,
    fromLocal: input.fromLocal,
    toLocal: input.toLocal,
    stream: input.stream,
  });
  timings.searchMs = Date.now() - tSearch;

  if (!search.ok) {
    return {
      ok: false,
      mode: "failed",
      error: search.unreachable ? "nvr_unreachable" : search.error || "vod_search_failed",
      manualReferenceRequired: true,
      detail: rangeErr,
      streamUsed: input.stream,
      timings,
    };
  }

  // Margen 1 solo si los bloques son cortos; en NVR horario (+1) baja 2–3 h enteras.
  const strictRange = String(process.env.RIVIERACAM_CLIP_STRICT_RANGE ?? "true")
    .trim()
    .toLowerCase();
  const useMargin =
    strictRange === "false" || strictRange === "0" ? 1 : 0;
  const overlapping = pickOverlappingFiles(
    search.files,
    input.fromLocal,
    input.toLocal,
    useMargin
  );
  if (!overlapping.length) {
    return {
      ok: false,
      mode: "failed",
      error: "no_recordings_in_window",
      manualReferenceRequired: true,
      detail: rangeErr,
      streamUsed: input.stream,
      timings,
    };
  }

  const windowStart = parseLocalDateTime(input.fromLocal);
  const windowEnd = parseLocalDateTime(input.toLocal);
  if (!windowStart || !windowEnd || windowEnd.getTime() <= windowStart.getTime()) {
    return {
      ok: false,
      mode: "failed",
      error: "invalid_range",
      streamUsed: input.stream,
      timings,
    };
  }

  const windowStartMs = windowStart.getTime();
  const windowEndMs = windowEnd.getTime();
  const totalWantSec = Math.max(1, (windowEndMs - windowStartMs) / 1000);
  const protectedCachePaths: string[] = [];
  const planned = overlapping.map((file) => {
    const cacheKey = blockCacheKey(
      input.alias,
      input.channel,
      file.name,
      input.stream
    );
    const cachePath = path.join(blocksCacheDir(), cacheKey);
    protectedCachePaths.push(cachePath);
    return { file, cachePath };
  });

  type BlockReady = {
    file: VodFile;
    cachePath: string;
    ok: boolean;
    unreachable?: boolean;
    error?: string;
    cacheHit?: boolean;
    downloaded?: boolean;
    bytes?: number;
  };

  const concurrency = segmentDownloadConcurrency();
  timings.concurrency = concurrency;
  timings.slotsRequested = planned.length;
  timings.downloadSource = `nvr_${input.stream}`;

  const tDlAll = Date.now();
  const prepared = await mapPool(
    planned,
    concurrency,
    async ({ file, cachePath }): Promise<BlockReady> => {
      if (isValidCachedBlock(cachePath, file.size)) {
        touchCachedBlock(cachePath);
        return {
          file,
          cachePath,
          ok: true,
          cacheHit: true,
          bytes: fs.existsSync(cachePath) ? fs.statSync(cachePath).size : 0,
        };
      }
      const dl = await downloadByNameAtomic({
        reolinkCli: input.reolinkCli,
        alias: input.alias,
        channel: input.channel,
        name: file.name,
        targetPath: cachePath,
        expectedBytes: file.size,
        stream: input.stream,
      });
      if (!dl.ok) {
        return {
          file,
          cachePath,
          ok: false,
          unreachable: dl.unreachable,
          error: dl.error || "block_download_failed",
        };
      }
      const bytes = fs.existsSync(cachePath) ? fs.statSync(cachePath).size : 0;
      return { file, cachePath, ok: true, downloaded: true, bytes };
    }
  );
  timings.downloadMs += Date.now() - tDlAll;

  const failed = prepared.find((p) => !p.ok);
  if (failed) {
    return {
      ok: false,
      mode: "failed",
      error: failed.unreachable
        ? "nvr_unreachable"
        : failed.error || "block_download_failed",
      manualReferenceRequired: true,
      detail: `download_by_name_failed_${input.stream}_${failed.file.name}`,
      streamUsed: input.stream,
      timings,
    };
  }

  let bytesDownloaded = 0;
  for (const p of prepared) {
    if (p.cacheHit) timings.cacheHits += 1;
    if (p.downloaded) {
      timings.blocksDownloaded += 1;
      bytesDownloaded += p.bytes || 0;
    }
  }
  timings.bytesDownloaded = bytesDownloaded;
  if (timings.downloadMs > 0 && bytesDownloaded > 0) {
    timings.effectiveMBps = Number(
      ((bytesDownloaded / 1e6) / (timings.downloadMs / 1000)).toFixed(3)
    );
  }
  pruneBlockCache(blocksCacheDir(), { protectPaths: protectedCachePaths });

  const blockFiles = prepared.map((p) => ({
    file: p.file,
    cachePath: p.cachePath,
  }));

  timings.blocksUsed = blockFiles.length;

  // Planificar sub-ventanas no solapadas para cada bloque (evita repetir ~2 s en el borde de hora).
  const utcOffsetMs =
    typeof input.startUtcMs === "number" && Number.isFinite(input.startUtcMs)
      ? input.startUtcMs - windowStartMs
      : null;

  const segmentsToExtract: Array<{
    file: VodFile;
    cachePath: string;
    blockStartMs: number;
    blockEndMs: number;
    subStartMs: number;
    subEndMs: number;
  }> = [];

  let cursorMs = windowStartMs;
  for (let idx = 0; idx < blockFiles.length; idx += 1) {
    const { file, cachePath } = blockFiles[idx];
    const bStart = file.start ? parseLocalDateTime(file.start)?.getTime() : null;
    const bEnd = file.end ? parseLocalDateTime(file.end)?.getTime() : null;
    if (bStart == null || bEnd == null || bEnd <= bStart) continue;

    const segStart = Math.max(cursorMs, bStart);
    const segEnd =
      idx === blockFiles.length - 1
        ? Math.min(windowEndMs, bEnd)
        : Math.min(windowEndMs, bEnd);
    if (segEnd - segStart < 500) continue;

    segmentsToExtract.push({
      file,
      cachePath,
      blockStartMs: bStart,
      blockEndMs: bEnd,
      subStartMs: segStart,
      subEndMs: segEnd,
    });
    cursorMs = segEnd;
    if (cursorMs >= windowEndMs) break;
  }

  if (!segmentsToExtract.length) {
    return {
      ok: false,
      mode: "failed",
      error: "no_recordings_in_window",
      streamUsed: input.stream,
      timings,
    };
  }

  // Extraer cada bloque a MP4 normalizado (o directamente al outPath si es 1 bloque).
  const segmentOutputs: string[] = [];
  let lastProbe: ProbeInfo | null = null;

  for (let idx = 0; idx < segmentsToExtract.length; idx += 1) {
    const seg = segmentsToExtract[idx];
    const segOut =
      segmentsToExtract.length === 1
        ? input.outPath
        : path.join(input.work, `seg-${idx}.mp4`);
    const isReolinkOrEs = await isElementaryOrReolinkBlock(
      input.ffprobePath,
      seg.cachePath
    );

    if (isReolinkOrEs) {
      const mp4Es = await makeBrowserMp4FromElementary({
        ffmpegPath: input.ffmpegPath,
        ffprobePath: input.ffprobePath,
        inputPath: seg.cachePath,
        outputPath: segOut,
        blockStartMs: seg.blockStartMs,
        blockEndMs: seg.blockEndMs,
        windowStartMs: seg.subStartMs,
        windowEndMs: seg.subEndMs,
        windowStartUtcMs:
          utcOffsetMs != null ? seg.subStartMs + utcOffsetMs : undefined,
        windowEndUtcMs:
          utcOffsetMs != null ? seg.subEndMs + utcOffsetMs : undefined,
        workDir: input.work,
        maxOutputWidth:
          input.maxOutputWidth && input.maxOutputWidth > 0
            ? input.maxOutputWidth
            : input.stream === "main"
              ? 1920
              : undefined,
      });
      timings.demuxMs += mp4Es.demuxMs || 0;
      timings.encodeMs += mp4Es.encodeMs || 0;
      if (mp4Es.realFps) timings.realFps = mp4Es.realFps;

      if (!mp4Es.ok) {
        return {
          ok: false,
          mode: "failed",
          error: mp4Es.error || "elementary_trim_failed",
          manualReferenceRequired: true,
          probe: mp4Es.probe,
          streamUsed: input.stream,
          timings,
        };
      }
      lastProbe = mp4Es.probe;
    } else {
      const blockProbe = await probeFile(input.ffprobePath, seg.cachePath);
      if (!blockProbe) {
        return {
          ok: false,
          mode: "failed",
          error: "block_probe_failed",
          manualReferenceRequired: true,
          detail: "downloaded_file_not_valid_media",
          streamUsed: input.stream,
          timings,
        };
      }
      const startOffsetSec = Math.max(0, (seg.subStartMs - seg.blockStartMs) / 1000);
      const durationSec = Math.max(1, (seg.subEndMs - seg.subStartMs) / 1000);
      const mp4 = await makeBrowserMp4({
        ffmpegPath: input.ffmpegPath,
        ffprobePath: input.ffprobePath,
        inputPath: seg.cachePath,
        outputPath: segOut,
        startOffsetSec,
        durationSec,
      });
      timings.encodeMs += mp4.encodeMs || 0;
      if (!mp4.ok) {
        return {
          ok: false,
          mode: "failed",
          error: mp4.error || "trim_failed",
          manualReferenceRequired: true,
          probe: mp4.probe,
          streamUsed: input.stream,
          timings,
        };
      }
      lastProbe = mp4.probe;
    }

    segmentOutputs.push(segOut);
  }

  if (segmentOutputs.length === 1) {
    return {
      ok: true,
      mode: "auto_block_trim",
      clipPath: input.outPath,
      probe: lastProbe,
      detail: `stream_${input.stream}_block_${segmentsToExtract[0].file.name}`,
      streamUsed: input.stream,
      timings,
    };
  }

  const joined = await concatNormalizedMp4s({
    ffmpegPath: input.ffmpegPath,
    ffprobePath: input.ffprobePath,
    segmentPaths: segmentOutputs,
    outputPath: input.outPath,
    workDir: input.work,
    targetDurationSec: totalWantSec,
  });
  timings.encodeMs += joined.encodeMs || 0;
  if (!joined.ok) {
    return {
      ok: false,
      mode: "failed",
      error: joined.error || "multi_block_concat_failed",
      manualReferenceRequired: true,
      probe: joined.probe,
      streamUsed: input.stream,
      timings,
    };
  }

  return {
    ok: true,
    mode: "auto_multi_block_concat",
    clipPath: input.outPath,
    probe: joined.probe,
    detail: `stream_${input.stream}_blocks_${segmentsToExtract.map((s) => s.file.name).join("+")}`,
    streamUsed: input.stream,
    timings,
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
    const endMin =
      e.getHours() * 60 + e.getMinutes() + (e.getSeconds() > 0 ? 1 : 0);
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
  const out: Array<{
    startMin: number;
    endMin: number;
    kind: "recorded" | "gap";
  }> = [];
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
