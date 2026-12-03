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

export async function probeFile(
  ffprobePath: string,
  filePath: string
): Promise<ProbeInfo | null> {
  const res = await runCmd(ffprobePath, [
    "-v",
    "quiet",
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
