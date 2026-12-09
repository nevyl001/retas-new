import fs from "fs";
import path from "path";
import { runCmd } from "./runCmd";
import {
  assertWatermarkLogoAvailable,
  computeWatermarkLayout,
  type WatermarkLayout,
} from "./clipPolicy";
import {
  extractReolinkWindowToElementary,
  inferDeviceOffsetSec,
  inspectReolinkContainer,
  type ReolinkCodec,
} from "./reolinkContainer";
import { tempDir } from "./paths";

export type ProbeInfo = {
  format?: string;
  videoCodec?: string;
  audioCodec?: string | null;
  durationSec?: number;
  width?: number;
  height?: number;
  pixFmt?: string;
  avgFrameRate?: string;
  rFrameRate?: string;
};

/** CLIP_QUALITY=fast|balanced (default fast). "false" vía RIVIERACAM_CLIP_FAST_ENCODE=false → balanced. */
export type ClipQuality = "fast" | "balanced";

export function resolveClipQuality(): ClipQuality {
  const q = String(process.env.CLIP_QUALITY || "")
    .trim()
    .toLowerCase();
  if (q === "balanced" || q === "fast") return q;
  const legacy = String(process.env.RIVIERACAM_CLIP_FAST_ENCODE ?? "true")
    .trim()
    .toLowerCase();
  if (legacy === "false" || legacy === "0") return "balanced";
  return "fast";
}

function preferVideoToolbox(): boolean {
  if (process.platform !== "darwin") return false;
  const raw = String(process.env.RIVIERACAM_CLIP_VIDEOTOOLBOX ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
}

/** Args de encode: VideoToolbox 1080p nítido; libx264 veryfast CRF20 como fallback. */
export function x264EncodeArgs(_quality: ClipQuality = resolveClipQuality()): string[] {
  if (preferVideoToolbox()) {
    // ~6 Mbps → clip 25s ≈ 15–17 MB; High + maxrate estabilizan VT en ~2s (Apple Silicon).
    return [
      "-c:v",
      "h264_videotoolbox",
      "-profile:v",
      "high",
      "-b:v",
      "6000k",
      "-maxrate",
      "8000k",
      "-bufsize",
      "12000k",
      "-pix_fmt",
      "yuv420p",
    ];
  }
  return libx264FallbackArgs(_quality);
}

export function libx264FallbackArgs(
  _quality: ClipQuality = resolveClipQuality()
): string[] {
  // Linux VPS / fallback macOS: ~15–17 MB / 25s, nítido y rápido.
  return [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-profile:v",
    "high",
    "-maxrate",
    "6500k",
    "-bufsize",
    "13000k",
    "-pix_fmt",
    "yuv420p",
  ];
}

/** Altura máx. de salida de clips (Full HD; no upscale si la fuente es menor). */
export const CLIP_OUTPUT_MAX_HEIGHT = 1080;

/** Filtro scale: conserva nativo ≤1080p; limita 4K→1080 con lanczos. */
export function scaleVfExpression(maxHeight = CLIP_OUTPUT_MAX_HEIGHT): string {
  return `scale=-2:'min(${maxHeight},ih)':flags=lanczos`;
}

/** Escala a máx 1080p solo si la fuente es mayor; no upscale. */
export function scaleFilterForMaxHeight(
  probe: ProbeInfo | null | undefined,
  maxHeight = CLIP_OUTPUT_MAX_HEIGHT
): string[] {
  const h = probe?.height;
  if (h != null && h > 0 && h <= maxHeight) return [];
  return ["-vf", scaleVfExpression(maxHeight)];
}

async function probeWithArgs(
  ffprobePath: string,
  filePath: string,
  extra: string[]
): Promise<ProbeInfo | null> {
  const res = await runCmd(ffprobePath, [
    "-v",
    "quiet",
    ...extra,
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  if (res.code !== 0) return null;
  try {
    const data = JSON.parse(res.stdout) as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        pix_fmt?: string;
        avg_frame_rate?: string;
        r_frame_rate?: string;
      }>;
    };
    const video = (data.streams || []).find((s) => s.codec_type === "video");
    const audio = (data.streams || []).find((s) => s.codec_type === "audio");
    if (!video && !data.format?.format_name) return null;
    return {
      format: data.format?.format_name,
      videoCodec: video?.codec_name,
      audioCodec: audio?.codec_name || null,
      durationSec: data.format?.duration
        ? Number(data.format.duration)
        : undefined,
      width: video?.width,
      height: video?.height,
      pixFmt: video?.pix_fmt,
      avgFrameRate: video?.avg_frame_rate,
      rFrameRate: video?.r_frame_rate,
    };
  } catch {
    return null;
  }
}

export async function probeFile(
  ffprobePath: string,
  filePath: string
): Promise<ProbeInfo | null> {
  const normal = await probeWithArgs(ffprobePath, filePath, []);
  if (normal) return normal;
  // Bloques VOD Reolink: detectar primero si es contenedor Reolink H.264 o HEVC.
  const rc = inspectReolinkContainer(filePath);
  if (rc) {
    return probeWithArgs(ffprobePath, filePath, ["-f", rc.codec]);
  }
  return probeWithArgs(ffprobePath, filePath, ["-f", "h264"]);
}

/** Cuenta frames reales de un stream elemental sin contenedor (fallback sin chunks 00dc). */
export async function countElementaryFrames(
  ffprobePath: string,
  filePath: string,
  codec: ReolinkCodec
): Promise<number | null> {
  const res = await runCmd(
    ffprobePath,
    [
      "-v",
      "quiet",
      "-f",
      codec,
      "-count_frames",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=nb_read_frames",
      "-print_format",
      "json",
      filePath,
    ],
    { timeoutMs: 180_000 }
  );
  if (res.code !== 0) return null;
  try {
    const data = JSON.parse(res.stdout) as {
      streams?: Array<{ nb_read_frames?: string | number }>;
    };
    const raw = Number(data.streams?.[0]?.nb_read_frames);
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  } catch {
    return null;
  }
}

/** True si el archivo es contenedor Reolink por chunks o ES sin contenedor MP4/MOV. */
export async function isElementaryOrReolinkBlock(
  ffprobePath: string,
  filePath: string
): Promise<boolean> {
  if (inspectReolinkContainer(filePath)) return true;
  const normal = await probeWithArgs(ffprobePath, filePath, []);
  if (normal && (normal.format || "").includes("h264")) return true;
  if (normal && (normal.format || "").includes("hevc")) return true;
  if (
    normal &&
    (normal.videoCodec === "h264" || normal.videoCodec === "hevc") &&
    !(normal.format || "").includes("mp4") &&
    !(normal.format || "").includes("mov")
  ) {
    return true;
  }
  if (normal) return false;
  const hinted = await probeWithArgs(ffprobePath, filePath, ["-f", "h264"]);
  return Boolean(hinted?.videoCodec === "h264" || hinted);
}

/** Alias de compatibilidad. */
export const isElementaryH264 = isElementaryOrReolinkBlock;

export async function decodeSmoke(
  ffmpegPath: string,
  filePath: string,
  opts?: { maxSec?: number }
): Promise<boolean> {
  const maxSec =
    opts?.maxSec != null && opts.maxSec > 0 ? opts.maxSec : undefined;
  const res = await runCmd(
    ffmpegPath,
    [
      "-v",
      "error",
      "-i",
      filePath,
      ...(maxSec != null ? ["-t", String(maxSec)] : []),
      "-f",
      "null",
      "-",
    ],
    { timeoutMs: maxSec != null ? 45_000 : 120_000 }
  );
  return res.code === 0 && !/error/i.test(res.stderr);
}

/** Audio que Safari iOS/macOS reproduce sin bloqueo. */
export function isSafariSafeAudio(codec: string | null | undefined): boolean {
  const a = String(codec || "").toLowerCase();
  if (!a) return true; // sin pista de audio
  return a === "aac" || a === "mp4a" || a === "mp3";
}

export function isBrowserCompatible(probe: ProbeInfo): boolean {
  const fmt = String(probe.format || "");
  const okContainer = fmt.includes("mp4") || fmt.includes("mov");
  const okVideo =
    probe.videoCodec === "h264" &&
    (!probe.pixFmt || probe.pixFmt === "yuv420p");
  // pcm_alaw / pcm_mulaw de Reolink bloquean Safari aunque el H.264 esté bien.
  return Boolean(okContainer && okVideo && isSafariSafeAudio(probe.audioCodec));
}

/**
 * Remux Safari-safe: video copy + AAC 64k (o -an) + moov al inicio (+faststart).
 * Usado por warm-up R2 y como paso final de clips browser.
 */
export async function makeSafariFaststartMp4(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
}): Promise<{ ok: boolean; probe: ProbeInfo | null; error?: string }> {
  const { ffmpegPath, ffprobePath, inputPath, outputPath } = input;
  if (!fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const pre = await probeFile(ffprobePath, inputPath);
  const hasAudio = Boolean(pre?.audioCodec);
  const args = [
    "-y",
    "-i",
    inputPath,
    "-c:v",
    "copy",
    ...(hasAudio ? ["-c:a", "aac", "-b:a", "64k"] : ["-an"]),
    "-movflags",
    "+faststart",
    outputPath,
  ];
  const res = await runCmd(ffmpegPath, args, { timeoutMs: 600_000 });
  if (res.code !== 0 || !fs.existsSync(outputPath)) {
    // Fallback: si copy de video falla (bitstream raro), re-encode video.
    const args2 = [
      "-y",
      "-i",
      inputPath,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      ...(hasAudio ? ["-c:a", "aac", "-b:a", "64k"] : ["-an"]),
      "-movflags",
      "+faststart",
      outputPath,
    ];
    const res2 = await runCmd(ffmpegPath, args2, { timeoutMs: 600_000 });
    if (res2.code !== 0 || !fs.existsSync(outputPath)) {
      return {
        ok: false,
        probe: pre,
        error: `safari_faststart_failed:${(res2.stderr || res.stderr).slice(0, 400)}`,
      };
    }
  }
  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return { ok: false, probe, error: "probe_not_safari_compatible" };
  }
  return { ok: true, probe };
}

/**
 * Mezzanine warm R2 desde stream main (≤1080p).
 * Default ~4.5 Mbps → ~50 MB / 15 min; alimenta el encode final 6 Mbps del clip.
 */
export async function makeWarmR2Mp4(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
}): Promise<{ ok: boolean; probe: ProbeInfo | null; error?: string; byteSize?: number }> {
  const { ffmpegPath, ffprobePath, inputPath, outputPath } = input;
  if (!fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const pre = await probeFile(ffprobePath, inputPath);
  const hasAudio = Boolean(pre?.audioCodec);
  const scale = scaleFilterForMaxHeight(pre, CLIP_OUTPUT_MAX_HEIGHT);
  const videoBitrate =
    String(process.env.RIVIERACAM_R2_WARM_VIDEO_BITRATE || "4500k").trim() ||
    "4500k";
  const vf = scale.length ? ["-vf", scale[1]] : [];

  const tryEncode = async (encodeArgs: string[]) => {
    const args = [
      "-y",
      "-i",
      inputPath,
      ...vf,
      ...encodeArgs,
      ...(hasAudio ? ["-c:a", "aac", "-b:a", "96k"] : ["-an"]),
      "-movflags",
      "+faststart",
      "-threads",
      "0",
      outputPath,
    ];
    return runCmd(ffmpegPath, args, { timeoutMs: 900_000 });
  };

  let res = await tryEncode([
    "-c:v",
    preferVideoToolbox() ? "h264_videotoolbox" : "libx264",
    ...(preferVideoToolbox()
      ? [
          "-profile:v",
          "high",
          "-b:v",
          videoBitrate,
          "-maxrate",
          "6000k",
          "-bufsize",
          "9000k",
          "-pix_fmt",
          "yuv420p",
          "-realtime",
          "1",
        ]
      : [
          "-preset",
          "veryfast",
          "-profile:v",
          "high",
          "-b:v",
          videoBitrate,
          "-maxrate",
          "6000k",
          "-bufsize",
          "9000k",
          "-pix_fmt",
          "yuv420p",
        ]),
  ]);

  if (res.code !== 0 || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
    res = await tryEncode([
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-profile:v",
      "high",
      "-b:v",
      videoBitrate,
      "-maxrate",
      "6000k",
      "-bufsize",
      "9000k",
      "-pix_fmt",
      "yuv420p",
    ]);
  }

  if (res.code !== 0 || !fs.existsSync(outputPath)) {
    // Último recurso: remux copy (puede quedar ~62 MB).
    const fallback = await makeSafariFaststartMp4(input);
    return fallback;
  }

  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return { ok: false, probe, error: "probe_not_safari_compatible" };
  }
  return {
    ok: true,
    probe,
    byteSize: fs.statSync(outputPath).size,
  };
}

/**
 * Remux/transcode de archivo con contenedor estándar a MP4 H.264 yuv420p + faststart.
 */
function isRemoteMediaPath(p: string): boolean {
  return /^https?:\/\//i.test(String(p || "").trim());
}

export async function makeBrowserMp4(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
  startOffsetSec?: number;
  durationSec?: number;
  /** Omitir decodeSmoke (p. ej. cuando sigue un watermark que ya verifica). */
  skipDecodeSmoke?: boolean;
}): Promise<{ ok: boolean; probe: ProbeInfo | null; error?: string; encodeMs?: number }> {
  const t0 = Date.now();
  const { ffmpegPath, ffprobePath, inputPath, outputPath } = input;
  const remote = isRemoteMediaPath(inputPath);
  if (!remote && !fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const pre = remote ? null : await probeFile(ffprobePath, inputPath);
  const ss =
    input.startOffsetSec != null && input.startOffsetSec > 0
      ? ["-ss", String(input.startOffsetSec)]
      : [];
  const t =
    input.durationSec != null && input.durationSec > 0
      ? ["-t", String(input.durationSec)]
      : [];

  const needsTrim = ss.length > 0 || t.length > 0;
  const videoOk =
    pre &&
    pre.videoCodec === "h264" &&
    (!pre.pixFmt || pre.pixFmt === "yuv420p");
  // Intento 1: -c copy (también con -ss/-t; precisión ±2–3 s aceptable en modo fast).
  const quality = resolveClipQuality();
  const tryCopy = Boolean(videoOk) && !remote;
  const hasAudio = Boolean(pre?.audioCodec);
  const dropAudio = quality === "fast" && !hasAudio;
  const audioArgs = hasAudio && !dropAudio
    ? (["-c:a", "aac", "-b:a", "128k"] as string[])
    : remote
      ? (["-c:a", "aac", "-b:a", "128k"] as string[])
      : (["-an"] as string[]);

  const runEncode = async (args: string[]) =>
    runCmd(ffmpegPath, args, { timeoutMs: 600_000 });

  // -ss ANTES de -i = fast seek / HTTP range en R2 firmado.
  const copyArgs = [
    "-y",
    ...ss,
    "-i",
    inputPath,
    ...t,
    "-c:v",
    "copy",
    ...audioArgs,
    "-avoid_negative_ts",
    "make_zero",
    "-movflags",
    "+faststart",
    outputPath,
  ];

  const scaleArgs = scaleFilterForMaxHeight(pre, CLIP_OUTPUT_MAX_HEIGHT);
  const reencodeArgs = [
    "-y",
    ...ss,
    "-i",
    inputPath,
    ...t,
    ...scaleArgs,
    ...x264EncodeArgs(quality),
    ...audioArgs,
    "-movflags",
    "+faststart",
    "-threads",
    "0",
    outputPath,
  ];

  const softFallbackArgs = [
    "-y",
    ...ss,
    "-i",
    inputPath,
    ...t,
    ...scaleArgs,
    ...libx264FallbackArgs(quality),
    ...audioArgs,
    "-movflags",
    "+faststart",
    "-threads",
    "0",
    outputPath,
  ];

  let res = tryCopy
    ? await runEncode(copyArgs)
    : await runEncode(reencodeArgs);

  if (tryCopy && (res.code !== 0 || !fs.existsSync(outputPath))) {
    res = await runEncode(reencodeArgs);
  } else if (tryCopy && needsTrim && fs.existsSync(outputPath)) {
    // Validar duración ±3 s respecto a lo pedido; si falla, re-encode.
    const expected =
      input.durationSec != null && input.durationSec > 0
        ? input.durationSec
        : null;
    if (expected != null) {
      const mid = await probeFile(ffprobePath, outputPath);
      const got = mid?.durationSec;
      if (
        got == null ||
        Math.abs(got - expected) > 3
      ) {
        res = await runEncode(reencodeArgs);
      }
    }
  }

  // VideoToolbox a veces falla en filtros; fallback libx264.
  if (
    preferVideoToolbox() &&
    (res.code !== 0 || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000)
  ) {
    res = await runEncode(softFallbackArgs);
  }

  if (res.code !== 0 || !fs.existsSync(outputPath)) {
    return {
      ok: false,
      probe: pre,
      error: `ffmpeg_failed:${res.stderr.slice(0, 400)}`,
      encodeMs: Date.now() - t0,
    };
  }

  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return {
      ok: false,
      probe,
      error: "probe_not_browser_compatible",
      encodeMs: Date.now() - t0,
    };
  }
  if (!input.skipDecodeSmoke) {
    const decoded = await decodeSmoke(ffmpegPath, outputPath);
    if (!decoded) {
      return {
        ok: false,
        probe,
        error: "decode_smoke_failed",
        encodeMs: Date.now() - t0,
      };
    }
  }
  return { ok: true, probe, encodeMs: Date.now() - t0 };
}

/**
 * Fuente única compartida (scrub_play y clips de descarga) para recortar un bloque VOD Reolink
 * a velocidad real 1x:
 * 1. Si el archivo tiene contenedor de chunks Reolink (00dc/01dc H264 o H265), busca el
 *    keyframe exacto por epoch Unix embebido, extrae ES limpio y calcula FPS reales desde los PTS.
 * 2. Si no tiene encabezados 00dc (ES crudo), mide los FPS reales con ffprobe -count_frames / duración real.
 */
export async function makeBrowserMp4FromElementary(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
  blockStartMs: number;
  blockEndMs: number;
  windowStartMs: number;
  windowEndMs: number;
  windowStartUtcMs?: number;
  windowEndUtcMs?: number;
  workDir: string;
  /** Ancho máximo de salida (p. ej. 1920 ≈ 1080p). Se aplica a H.264 y HEVC. */
  maxOutputWidth?: number;
}): Promise<{
  ok: boolean;
  probe: ProbeInfo | null;
  error?: string;
  realFps?: number;
  demuxMs?: number;
  encodeMs?: number;
}> {
  const {
    ffmpegPath,
    ffprobePath,
    inputPath,
    outputPath,
    blockStartMs,
    blockEndMs,
    windowStartMs,
    windowEndMs,
    windowStartUtcMs,
    windowEndUtcMs,
    workDir,
    maxOutputWidth,
  } = input;

  if (!fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  const blockDurMs = Math.max(1000, blockEndMs - blockStartMs);
  const size = fs.statSync(inputPath).size;
  if (size < 1024) {
    return { ok: false, probe: null, error: "block_too_small" };
  }
  const winDurMs = Math.max(1000, windowEndMs - windowStartMs);
  const durationSec = Math.max(1, Number((winDurMs / 1000).toFixed(3)));

  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const containerHeader = inspectReolinkContainer(inputPath);
  let esPath: string | null = null;
  let aacSidePath: string | null = null;
  let codec: ReolinkCodec = "h264";
  let realFps = 10;
  let trimStartSec = 0;
  let demuxMs = 0;

  try {
    if (containerHeader) {
      codec = containerHeader.codec;
      const offsetSec = inferDeviceOffsetSec(
        blockEndMs,
        containerHeader.lastEpochSec
      );
      let targetStartEpochSec = windowStartMs / 1000 + offsetSec;
      let targetEndEpochSec = windowEndMs / 1000 + offsetSec;

      if (
        typeof windowStartUtcMs === "number" &&
        typeof windowEndUtcMs === "number" &&
        Number.isFinite(windowStartUtcMs) &&
        Number.isFinite(windowEndUtcMs)
      ) {
        const sUtc = windowStartUtcMs / 1000;
        const eUtc = windowEndUtcMs / 1000;
        if (
          sUtc >= containerHeader.firstEpochSec - 120 &&
          sUtc <= containerHeader.lastEpochSec + 120
        ) {
          targetStartEpochSec = sUtc;
          targetEndEpochSec = eUtc;
        }
      }

      esPath = path.join(
        workDir,
        `reolink-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${codec}`
      );
      const aacPath = path.join(
        workDir,
        `reolink-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.aac`
      );
      const extracted = extractReolinkWindowToElementary({
        blockPath: inputPath,
        header: containerHeader,
        targetStartEpochSec,
        targetEndEpochSec,
        outEsPath: esPath,
        outAacPath: aacPath,
      });

      if (!extracted) {
        return {
          ok: false,
          probe: null,
          error: "reolink_window_extract_empty",
        };
      }
      realFps = extracted.realFps;
      trimStartSec = extracted.trimStartSec;
      demuxMs = extracted.demuxMs;
      if (extracted.aacPath && fs.existsSync(extracted.aacPath)) {
        aacSidePath = extracted.aacPath;
      }
    } else {
      // Fallback para ES crudo sin contenedor Reolink 00dc: medir FPS reales del bloque.
      const tDemux = Date.now();
      const totalFrames = await countElementaryFrames(
        ffprobePath,
        inputPath,
        "h264"
      );
      if (!totalFrames) {
        return {
          ok: false,
          probe: null,
          error: "unable_to_measure_real_fps",
        };
      }
      const blockDurSec = blockDurMs / 1000;
      realFps = Math.max(
        1,
        Math.min(60, Number((totalFrames / blockDurSec).toFixed(4)))
      );

      const startOff = Math.max(0, windowStartMs - blockStartMs);
      const byteStart = Math.min(
        size - 1,
        Math.floor((size * startOff) / blockDurMs)
      );
      const byteLen = Math.min(
        size - byteStart,
        Math.floor((size * winDurMs) / blockDurMs) + 3_000_000
      );
      esPath = path.join(
        workDir,
        `slice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.h264`
      );
      const fd = fs.openSync(inputPath, "r");
      try {
        const buf = Buffer.alloc(byteLen);
        const read = fs.readSync(fd, buf, 0, byteLen, byteStart);
        fs.writeFileSync(esPath, buf.subarray(0, read));
      } finally {
        fs.closeSync(fd);
      }
      demuxMs = Date.now() - tDemux;
    }

    const tEnc = Date.now();
    const quality = resolveClipQuality();
    // Preferir altura ≤1080 (lanczos); si maxOutputWidth está set, escala por ancho.
    const vfArgs =
      maxOutputWidth && maxOutputWidth > 0
        ? ["-vf", `scale='min(${maxOutputWidth},iw)':-2:flags=lanczos`]
        : scaleFilterForMaxHeight(
            { height: undefined },
            CLIP_OUTPUT_MAX_HEIGHT
          );
    const hasSideAudio = Boolean(
      aacSidePath && fs.existsSync(aacSidePath) && fs.statSync(aacSidePath).size > 32
    );
    const baseBeforeEncode = [
      "-y",
      "-fflags",
      "+genpts",
      "-f",
      codec,
      "-framerate",
      String(realFps),
      "-i",
      esPath,
      ...(hasSideAudio && aacSidePath ? ["-i", aacSidePath] : []),
      ...(trimStartSec > 0 ? ["-ss", String(trimStartSec)] : []),
      "-t",
      String(durationSec),
      ...vfArgs,
      "-r",
      "25",
      "-map",
      "0:v:0",
      ...(hasSideAudio ? ["-map", "1:a:0"] : []),
    ];
    const baseAfterEncode = [
      "-video_track_timescale",
      "90000",
      ...(hasSideAudio
        ? ["-c:a", "aac", "-b:a", "96k", "-ac", "1", "-ar", "16000", "-shortest"]
        : ["-an"]),
      "-movflags",
      "+faststart",
      "-threads",
      "0",
      outputPath,
    ];
    let res = await runCmd(
      ffmpegPath,
      [...baseBeforeEncode, ...x264EncodeArgs(quality), ...baseAfterEncode],
      { timeoutMs: 600_000 }
    );
    if (
      preferVideoToolbox() &&
      (res.code !== 0 ||
        !fs.existsSync(outputPath) ||
        fs.statSync(outputPath).size < 1000)
    ) {
      res = await runCmd(
        ffmpegPath,
        [
          ...baseBeforeEncode,
          ...libx264FallbackArgs(quality),
          ...baseAfterEncode,
        ],
        { timeoutMs: 600_000 }
      );
    }
    // Limpieza temprana del AAC lateral si el encode ya terminó.
    if (aacSidePath) {
      try {
        fs.rmSync(aacSidePath, { force: true });
      } catch {
        /* ignore */
      }
      aacSidePath = null;
    }
    const encodeMs = Date.now() - tEnc;
    if (
      res.code !== 0 ||
      !fs.existsSync(outputPath) ||
      fs.statSync(outputPath).size < 1000
    ) {
      return {
        ok: false,
        probe: null,
        error: `elementary_ffmpeg_failed:${(res.stderr || "").slice(0, 400)}`,
        realFps,
        demuxMs,
        encodeMs,
      };
    }

    const probe = await probeFile(ffprobePath, outputPath);
    if (!probe || !isBrowserCompatible(probe)) {
      return {
        ok: false,
        probe,
        error: "probe_not_browser_compatible",
        realFps,
        demuxMs,
        encodeMs,
      };
    }
    const decoded = await decodeSmoke(ffmpegPath, outputPath);
    if (!decoded) {
      return {
        ok: false,
        probe,
        error: "decode_smoke_failed",
        realFps,
        demuxMs,
        encodeMs,
      };
    }
    return { ok: true, probe, realFps, demuxMs, encodeMs };
  } finally {
    if (esPath) {
      try {
        fs.rmSync(esPath, { force: true });
      } catch {
        /* ignore */
      }
    }
    if (aacSidePath) {
      try {
        fs.rmSync(aacSidePath, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Concatena segmentos MP4 ya normalizados (misma resolución, h264, yuv420p,
 * timescale 90000) usando el demuxer concat + re-encode limpio para garantizar
 * timestamps continuos sin saltos ni congelamientos.
 */
export async function concatNormalizedMp4s(input: {
  ffmpegPath: string;
  ffprobePath: string;
  segmentPaths: string[];
  outputPath: string;
  workDir: string;
  targetDurationSec?: number;
}): Promise<{
  ok: boolean;
  probe: ProbeInfo | null;
  error?: string;
  encodeMs?: number;
}> {
  const t0 = Date.now();
  const {
    ffmpegPath,
    ffprobePath,
    segmentPaths,
    outputPath,
    workDir,
    targetDurationSec,
  } = input;

  if (!segmentPaths.length) {
    return { ok: false, probe: null, error: "concat_no_segments" };
  }
  if (segmentPaths.length === 1) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.copyFileSync(segmentPaths[0], outputPath);
    const probe = await probeFile(ffprobePath, outputPath);
    return probe && isBrowserCompatible(probe)
      ? { ok: true, probe, encodeMs: Date.now() - t0 }
      : { ok: false, probe, error: "probe_not_browser_compatible" };
  }

  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const listPath = path.join(workDir, `concat-${Date.now()}.txt`);
  const lines = segmentPaths.map(
    (p) => `file '${path.resolve(p).replace(/'/g, "'\\''")}'`
  );
  fs.writeFileSync(listPath, `${lines.join("\n")}\n`, "utf8");

  try {
    const firstProbe = await probeFile(ffprobePath, segmentPaths[0]);
    const hasAudio = Boolean(firstProbe?.audioCodec);
    const quality = resolveClipQuality();
    const encodeArgs = x264EncodeArgs(quality);
    const buildConcatArgs = (vArgs: string[]) => [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listPath,
      ...(targetDurationSec && targetDurationSec > 0
        ? ["-t", String(targetDurationSec)]
        : []),
      ...vArgs,
      "-video_track_timescale",
      "90000",
      ...(hasAudio ? ["-c:a", "aac", "-b:a", "64k"] : ["-an"]),
      "-movflags",
      "+faststart",
      "-threads",
      "0",
      outputPath,
    ];
    let args = buildConcatArgs(encodeArgs);
    let res = await runCmd(ffmpegPath, args, { timeoutMs: 600_000 });
    if (
      preferVideoToolbox() &&
      (res.code !== 0 ||
        !fs.existsSync(outputPath) ||
        fs.statSync(outputPath).size < 1000)
    ) {
      args = buildConcatArgs(libx264FallbackArgs(quality));
      res = await runCmd(ffmpegPath, args, { timeoutMs: 600_000 });
    }
    const encodeMs = Date.now() - t0;
    if (
      res.code !== 0 ||
      !fs.existsSync(outputPath) ||
      fs.statSync(outputPath).size < 1000
    ) {
      return {
        ok: false,
        probe: null,
        error: `concat_ffmpeg_failed:${(res.stderr || "").slice(0, 400)}`,
        encodeMs,
      };
    }
    const probe = await probeFile(ffprobePath, outputPath);
    if (!probe || !isBrowserCompatible(probe)) {
      return {
        ok: false,
        probe,
        error: "probe_not_browser_compatible",
        encodeMs,
      };
    }
    const decoded = await decodeSmoke(ffmpegPath, outputPath);
    if (!decoded) {
      return { ok: false, probe, error: "decode_smoke_failed", encodeMs };
    }
    return { ok: true, probe, encodeMs };
  } finally {
    try {
      fs.rmSync(listPath, { force: true });
    } catch {
      /* ignore */
    }
  }
}

const scaledLogoCache = new Map<string, string>();

/** Pre-escala el PNG del sello al ancho de salida (cache en disco/tmp). */
async function ensureScaledWatermarkPng(
  ffmpegPath: string,
  logoPath: string,
  logoWidth: number
): Promise<string | null> {
  const w = Math.max(24, Math.round(logoWidth / 2) * 2);
  const key = `${logoPath}|${w}`;
  const hit = scaledLogoCache.get(key);
  if (hit && fs.existsSync(hit)) return hit;
  try {
    const dir = path.join(tempDir(), "wm-logo");
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `ro-${w}.png`);
    if (fs.existsSync(out) && fs.statSync(out).size > 200) {
      scaledLogoCache.set(key, out);
      return out;
    }
    const res = await runCmd(
      ffmpegPath,
      [
        "-y",
        "-i",
        logoPath,
        "-vf",
        `scale=${w}:-1`,
        "-frames:v",
        "1",
        out,
      ],
      { timeoutMs: 30_000 }
    );
    if (res.code !== 0 || !fs.existsSync(out)) return null;
    scaledLogoCache.set(key, out);
    return out;
  } catch {
    return null;
  }
}

/**
 * Marca de agua Riviera Open (wm2):
 * - Sello PNG compuesto (logo + frase) centrado, ya con fondo transparente.
 * - Sin drawtext: el ffmpeg de Homebrew no incluye freetype.
 * - Si falta el asset, falla con watermark_logo_missing (sin fallback).
 */
export async function applyWatermarkToMp4(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
  logoPath?: string;
  /** Recorte + sello en un solo encode (evita doble ffmpeg en clips warm). */
  startOffsetSec?: number;
  durationSec?: number;
}): Promise<{
  ok: boolean;
  probe: ProbeInfo | null;
  errorCode?: string;
  error?: string;
  layout?: WatermarkLayout;
  ffmpegArgs?: string[];
  watermarkMs?: number;
}> {
  const t0 = Date.now();
  const { ffmpegPath, ffprobePath, inputPath, outputPath, logoPath } = input;
  const remote = isRemoteMediaPath(inputPath);

  const logoCheck = assertWatermarkLogoAvailable(logoPath);
  if (!logoCheck.ok) {
    return {
      ok: false,
      probe: null,
      errorCode: logoCheck.errorCode,
      error: logoCheck.errorMessage,
      watermarkMs: Date.now() - t0,
    };
  }

  if (!remote && !fs.existsSync(inputPath)) {
    return {
      ok: false,
      probe: null,
      errorCode: "input_missing",
      error: "Archivo base de clip no encontrado",
      watermarkMs: Date.now() - t0,
    };
  }

  // Probe local para audio + layout del sello sobre la salida ≤1080p (no upscale).
  const pre = remote ? null : await probeFile(ffprobePath, inputPath);
  if (!remote && !pre) {
    return {
      ok: false,
      probe: pre,
      errorCode: "watermark_probe_failed",
      error: "No se pudieron medir las dimensiones del video para la marca de agua",
      watermarkMs: Date.now() - t0,
    };
  }

  // Dimensiones de salida reales (scale no hace upscale): min(1080, ih).
  const srcW = pre?.width && pre.width > 0 ? pre.width : 1920;
  const srcH = pre?.height && pre.height > 0 ? pre.height : 1080;
  const outH = Math.min(CLIP_OUTPUT_MAX_HEIGHT, srcH);
  const outW = Math.max(2, Math.round((srcW * outH) / srcH / 2) * 2);
  const layout = computeWatermarkLayout(outW, outH);
  const quality = resolveClipQuality();
  const logoSized = await ensureScaledWatermarkPng(
    ffmpegPath,
    logoCheck.logoPath,
    layout.logoWidth
  );
  const logoInput = logoSized || logoCheck.logoPath;
  // PNG wm2 ya es RGBA transparente; colorkey solo como red de seguridad
  // por si alguien apunta al logo legacy con fondo negro.
  const logoChain = logoSized
    ? `[1:v]format=rgba,colorkey=0x000000:0.12:0.18,colorchannelmixer=aa=${layout.opacity}[wm]`
    : `[1:v]scale=${layout.logoWidth}:-1,format=rgba,colorkey=0x000000:0.12:0.18,colorchannelmixer=aa=${layout.opacity}[wm]`;
  // Escala a máx 1080p (lanczos, sin upscale) y estampa el sello sobre el frame escalado.
  const filterComplex = `[0:v]${scaleVfExpression(CLIP_OUTPUT_MAX_HEIGHT)}[base];${logoChain};[base][wm]overlay=(W-w)/2:(H-h)/2[vout]`;

  // -ss ANTES de -i: seek rápido / HTTP Range (no lee todo el bloque de 15 min).
  const ss =
    input.startOffsetSec != null && input.startOffsetSec > 0
      ? (["-ss", String(input.startOffsetSec)] as string[])
      : [];
  const tOut =
    input.durationSec != null && input.durationSec > 0
      ? (["-t", String(input.durationSec)] as string[])
      : [];

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const buildArgs = (encodeArgs: string[]) => [
    "-y",
    ...ss,
    "-i",
    inputPath,
    "-i",
    logoInput,
    "-filter_complex",
    filterComplex,
    "-map",
    "[vout]",
    ...tOut,
    ...encodeArgs,
    ...(pre?.audioCodec || remote
      ? ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "96k", "-shortest"]
      : ["-an"]),
    "-movflags",
    "+faststart",
    "-threads",
    "0",
    outputPath,
  ];

  let args = buildArgs(x264EncodeArgs(quality));
  let res = await runCmd(ffmpegPath, args, { timeoutMs: 180_000 });
  if (
    preferVideoToolbox() &&
    (res.code !== 0 ||
      !fs.existsSync(outputPath) ||
      fs.statSync(outputPath).size < 1000)
  ) {
    args = buildArgs(libx264FallbackArgs(quality));
    res = await runCmd(ffmpegPath, args, { timeoutMs: 180_000 });
  }
  const watermarkMs = Date.now() - t0;
  if (
    res.code !== 0 ||
    !fs.existsSync(outputPath) ||
    fs.statSync(outputPath).size < 1000
  ) {
    return {
      ok: false,
      probe: null,
      errorCode: "watermark_ffmpeg_failed",
      error: (res.stderr || "ffmpeg watermark failed").slice(0, 400),
      layout,
      ffmpegArgs: args,
      watermarkMs,
    };
  }

  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return {
      ok: false,
      probe,
      errorCode: "probe_not_browser_compatible",
      error: "MP4 con marca de agua incompatible con navegador",
      layout,
      ffmpegArgs: args,
      watermarkMs,
    };
  }
  // Sin decodeSmoke completo: el probe + tamaño bastan; ahorra 1–3 s por clip.

  return {
    ok: true,
    probe,
    layout,
    ffmpegArgs: args,
    watermarkMs,
  };
}
