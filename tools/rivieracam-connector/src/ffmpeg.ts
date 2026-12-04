import fs from "fs";
import path from "path";
import { runCmd } from "./runCmd";

export type ProbeInfo = {
  format?: string;
  videoCodec?: string;
  audioCodec?: string | null;
  durationSec?: number;
  width?: number;
  height?: number;
  pixFmt?: string;
};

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
      }>;
    };
    const video = (data.streams || []).find((s) => s.codec_type === "video");
    const audio = (data.streams || []).find((s) => s.codec_type === "audio");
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
  // Bloques VOD Reolink suelen ser ES H.264 sin contenedor.
  return probeWithArgs(ffprobePath, filePath, ["-f", "h264"]);
}

/** True si ffprobe normal falla pero el archivo parece ES H.264. */
export async function isElementaryH264(
  ffprobePath: string,
  filePath: string
): Promise<boolean> {
  const normal = await probeWithArgs(ffprobePath, filePath, []);
  if (normal && (normal.format || "").includes("h264")) return true;
  if (normal && normal.videoCodec === "h264" && !(normal.format || "").includes("mp4")) {
    return true;
  }
  if (normal) return false;
  const hinted = await probeWithArgs(ffprobePath, filePath, ["-f", "h264"]);
  return Boolean(hinted?.videoCodec === "h264" || hinted);
}

export async function decodeSmoke(
  ffmpegPath: string,
  filePath: string
): Promise<boolean> {
  const res = await runCmd(
    ffmpegPath,
    ["-v", "error", "-i", filePath, "-f", "null", "-"],
    { timeoutMs: 120_000 }
  );
  return res.code === 0 && !/error/i.test(res.stderr);
}

function isBrowserCompatible(probe: ProbeInfo): boolean {
  const fmt = String(probe.format || "");
  const okContainer = fmt.includes("mp4") || fmt.includes("mov");
  const okVideo =
    probe.videoCodec === "h264" &&
    (!probe.pixFmt || probe.pixFmt === "yuv420p");
  return Boolean(okContainer && okVideo);
}

/**
 * Remux/transcode a MP4 H.264 yuv420p + faststart.
 * Si ya es compatible, intenta stream copy; si no, re-encode.
 */
export async function makeBrowserMp4(input: {
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputPath: string;
  startOffsetSec?: number;
  durationSec?: number;
}): Promise<{ ok: boolean; probe: ProbeInfo | null; error?: string }> {
  const { ffmpegPath, ffprobePath, inputPath, outputPath } = input;
  if (!fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const pre = await probeFile(ffprobePath, inputPath);
  const ss =
    input.startOffsetSec != null && input.startOffsetSec > 0
      ? ["-ss", String(input.startOffsetSec)]
      : [];
  const t =
    input.durationSec != null && input.durationSec > 0
      ? ["-t", String(input.durationSec)]
      : [];

  const needsTrim = ss.length > 0 || t.length > 0;
  const canCopy = pre && isBrowserCompatible(pre) && !needsTrim;

  const args = [
    "-y",
    ...ss,
    "-i",
    inputPath,
    ...t,
    ...(canCopy
      ? ["-c", "copy"]
      : [
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-movflags",
          "+faststart",
        ]),
    ...(canCopy ? ["-movflags", "+faststart"] : []),
    outputPath,
  ];

  const res = await runCmd(ffmpegPath, args, { timeoutMs: 600_000 });
  if (res.code !== 0 || !fs.existsSync(outputPath)) {
    return {
      ok: false,
      probe: pre,
      error: `ffmpeg_failed:${res.stderr.slice(0, 400)}`,
    };
  }

  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return {
      ok: false,
      probe,
      error: "probe_not_browser_compatible",
    };
  }
  const decoded = await decodeSmoke(ffmpegPath, outputPath);
  if (!decoded) {
    return { ok: false, probe, error: "decode_smoke_failed" };
  }
  return { ok: true, probe };
}

/**
 * Recorta un ES H.264 (bloques VOD Reolink) por offset de bytes estimado
 * desde la duración civil del bloque — los timestamps del ES no son fiables.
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
  workDir: string;
}): Promise<{ ok: boolean; probe: ProbeInfo | null; error?: string }> {
  const {
    ffmpegPath,
    ffprobePath,
    inputPath,
    outputPath,
    blockStartMs,
    blockEndMs,
    windowStartMs,
    windowEndMs,
    workDir,
  } = input;
  if (!fs.existsSync(inputPath)) {
    return { ok: false, probe: null, error: "input_missing" };
  }
  const blockDurMs = Math.max(1000, blockEndMs - blockStartMs);
  const size = fs.statSync(inputPath).size;
  if (size < 1024) {
    return { ok: false, probe: null, error: "block_too_small" };
  }
  const startOff = Math.max(0, windowStartMs - blockStartMs);
  const winDurMs = Math.max(2000, windowEndMs - windowStartMs);
  const byteStart = Math.min(
    size - 1,
    Math.floor((size * startOff) / blockDurMs)
  );
  // Margen extra de bytes por cabeceras/SPS y bitrate variable.
  const byteLen = Math.min(
    size - byteStart,
    Math.floor((size * winDurMs) / blockDurMs) + 3_000_000
  );
  fs.mkdirSync(workDir, { recursive: true });
  const slicePath = path.join(workDir, `slice-${Date.now()}.h264`);
  const fd = fs.openSync(inputPath, "r");
  try {
    const buf = Buffer.alloc(byteLen);
    const read = fs.readSync(fd, buf, 0, byteLen, byteStart);
    fs.writeFileSync(slicePath, buf.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const durationSec = Math.max(2, winDurMs / 1000);
  const args = [
    "-y",
    "-fflags",
    "+genpts",
    "-f",
    "h264",
    "-framerate",
    "25",
    "-i",
    slicePath,
    "-t",
    String(durationSec),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-an",
    "-movflags",
    "+faststart",
    outputPath,
  ];
  const res = await runCmd(ffmpegPath, args, { timeoutMs: 600_000 });
  try {
    fs.rmSync(slicePath, { force: true });
  } catch {
    /* ignore */
  }
  if (res.code !== 0 || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
    return {
      ok: false,
      probe: null,
      error: `elementary_ffmpeg_failed:${(res.stderr || "").slice(0, 400)}`,
    };
  }
  const probe = await probeFile(ffprobePath, outputPath);
  if (!probe || !isBrowserCompatible(probe)) {
    return { ok: false, probe, error: "probe_not_browser_compatible" };
  }
  const decoded = await decodeSmoke(ffmpegPath, outputPath);
  if (!decoded) {
    return { ok: false, probe, error: "decode_smoke_failed" };
  }
  return { ok: true, probe };
}
