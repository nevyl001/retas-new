/**
 * Live push: Reolink preview (sub) → ffmpeg H.264/AAC → Cloudflare Stream RTMPS.
 * Perfil piloto: 640×360 @ ≤15 fps (sub nativo); re-encode H.264 yuv420p GOP 2s.
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";
import type { ConnectorConfig } from "./config";
import { ensureDirs } from "./paths";

export type LivePushState = {
  running: boolean;
  startedAt: string | null;
  profile: string;
  channel: number;
  stream: "sub" | "main";
  error: string | null;
  latencyEstimateMs: number;
};

const state: LivePushState = {
  running: false,
  startedAt: null,
  profile: "sub_h264_640x360",
  channel: 0,
  stream: "sub",
  error: null,
  latencyEstimateMs: 8000,
};

let previewProc: ChildProcess | null = null;
let ffmpegProc: ChildProcess | null = null;
let stopRequested = false;

export function getLiveState(): LivePushState {
  return { ...state };
}

function livePidPath(): string {
  return path.join(
    process.env.HOME || ".",
    ".rivieracam-connector",
    "live.pid"
  );
}

function rtmpsTarget(cfg: ConnectorConfig): string | null {
  const url = (cfg.cfStreamRtmpsUrl || process.env.CF_STREAM_RTMPS_URL || "").trim();
  const key = (cfg.cfStreamKey || process.env.CF_STREAM_KEY || "").trim();
  if (!url || !key) return null;
  // Cloudflare: rtmps://live.cloudflare.com:443/live/ + stream key
  if (url.includes(key)) return url;
  const base = url.replace(/\/$/, "");
  return `${base}/${key}`;
}

/**
 * Starts continuous preview→ffmpeg→RTMPS. Returns immediately after spawn.
 */
export async function startLivePush(
  cfg: ConnectorConfig,
  opts?: { channel?: number; stream?: "sub" | "main" }
): Promise<{ ok: boolean; error?: string; state: LivePushState }> {
  ensureDirs();
  if (state.running) {
    return { ok: true, state: getLiveState() };
  }
  const target = rtmpsTarget(cfg);
  if (!target) {
    state.error = "missing_cf_stream_rtmps";
    return {
      ok: false,
      error:
        "Falta Cloudflare Stream: CF_STREAM_RTMPS_URL + CF_STREAM_KEY (Live Input)",
      state: getLiveState(),
    };
  }

  const channel = opts?.channel ?? cfg.channelAllowlist[0] ?? 0;
  const stream = opts?.stream || "sub";
  stopRequested = false;
  state.channel = channel;
  state.stream = stream;
  state.error = null;
  state.profile =
    stream === "sub" ? "sub_h264_640x360" : "main_reencode_720p_h264";

  // Raw elementary stream from Reolink preview → pipe to ffmpeg.
  // preview capture with large packet count in a loop via continuous play is flaky;
  // use `preview play` if available, else loop capture to fifo.
  const fifo = path.join(
    process.env.HOME || ".",
    ".rivieracam-connector",
    "live-raw.h264"
  );
  try {
    fs.rmSync(fifo, { force: true });
  } catch {
    /* ignore */
  }

  const scaleArgs =
    stream === "sub"
      ? ["-vf", "scale=640:360,fps=10,format=yuv420p"]
      : ["-vf", "scale=1280:720,fps=25,format=yuv420p"];

  const ffArgs = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-fflags",
    "+genpts",
    "-f",
    "h264",
    "-r",
    stream === "sub" ? "10" : "25",
    "-i",
    "pipe:0",
    ...scaleArgs,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-tune",
    "zerolatency",
    "-profile:v",
    "baseline",
    "-pix_fmt",
    "yuv420p",
    "-g",
    stream === "sub" ? "20" : "50",
    "-keyint_min",
    stream === "sub" ? "20" : "50",
    "-b:v",
    stream === "sub" ? "600k" : "2500k",
    "-maxrate",
    stream === "sub" ? "800k" : "3000k",
    "-bufsize",
    stream === "sub" ? "1200k" : "5000k",
    "-an", // preview elementary usually video-only; keep pipeline simple
    "-f",
    "flv",
    target,
  ];

  ffmpegProc = spawn(cfg.ffmpegPath, ffArgs, {
    stdio: ["pipe", "ignore", "pipe"],
  });
  ffmpegProc.stderr?.on("data", (buf: Buffer) => {
    const line = buf.toString("utf8");
    if (/error|failed|Invalid/i.test(line)) {
      state.error = line.slice(0, 200);
    }
  });
  ffmpegProc.on("exit", (code) => {
    if (!stopRequested) {
      state.error = state.error || `ffmpeg_exit_${code}`;
      state.running = false;
      void restartLoop(cfg, channel, stream);
    }
  });

  // Pump preview packets into ffmpeg stdin in a loop.
  void pumpPreviewLoop(cfg, channel, stream, ffmpegProc);

  state.running = true;
  state.startedAt = new Date().toISOString();
  fs.writeFileSync(livePidPath(), String(process.pid));
  return { ok: true, state: getLiveState() };
}

async function pumpPreviewLoop(
  cfg: ConnectorConfig,
  channel: number,
  stream: "sub" | "main",
  ff: ChildProcess
): Promise<void> {
  while (!stopRequested && ff === ffmpegProc && !ff.killed) {
    const args = [
      "-c",
      cfg.recorderAlias,
      "--channel",
      String(channel),
      "preview",
      "capture",
      "--stream",
      stream,
      "--file",
      "-",
      "--packets",
      "200",
    ];
    const child = spawn(cfg.reolinkCliPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    previewProc = child;
    await new Promise<void>((resolve) => {
      child.stdout?.on("data", (chunk: Buffer) => {
        if (ff.stdin && !ff.stdin.destroyed) {
          try {
            ff.stdin.write(chunk);
          } catch {
            /* broken pipe */
          }
        }
      });
      child.on("exit", () => resolve());
    });
    if (stopRequested) break;
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function restartLoop(
  cfg: ConnectorConfig,
  channel: number,
  stream: "sub" | "main"
): Promise<void> {
  if (stopRequested) return;
  await new Promise((r) => setTimeout(r, 2000));
  if (stopRequested) return;
  state.running = false;
  await startLivePush(cfg, { channel, stream });
}

export async function stopLivePush(): Promise<LivePushState> {
  stopRequested = true;
  state.running = false;
  try {
    previewProc?.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  try {
    ffmpegProc?.stdin?.end();
    ffmpegProc?.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  previewProc = null;
  ffmpegProc = null;
  try {
    fs.rmSync(livePidPath(), { force: true });
  } catch {
    /* ignore */
  }
  state.startedAt = null;
  return getLiveState();
}

export async function liveDoctor(
  cfg: ConnectorConfig
): Promise<{ ok: boolean; checks: Record<string, string> }> {
  const checks: Record<string, string> = {};
  const target = rtmpsTarget(cfg);
  checks.cf_stream = target ? "configured" : "missing_CF_STREAM_RTMPS_URL_or_KEY";
  checks.live_running = state.running ? "yes" : "no";
  checks.profile = state.profile;
  checks.alias = cfg.recorderAlias;
  checks.ffmpeg = cfg.ffmpegPath;
  return { ok: Boolean(target), checks };
}
