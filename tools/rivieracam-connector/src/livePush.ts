/**
 * Live local HLS (piloto): Reolink preview sub → ffmpeg → ~/.rivieracam-connector/hls/
 * Opcional: RTMPS a Cloudflare Stream si CF_STREAM_* está configurado.
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import http from "http";
import path from "path";
import type { ConnectorConfig } from "./config";
import { ensureDirs, connectorHome } from "./paths";
import {
  getArchiveWindow,
  startHlsArchiveWatcher,
  stopHlsArchiveWatcher,
} from "./hlsArchive";
import {
  buildHlsPublicOrigin,
  ensureHlsDir,
  getOrCreateHlsOriginKey,
  hlsDir,
  startHlsServer,
} from "./hlsServer";

export type LivePushState = {
  running: boolean;
  startedAt: string | null;
  profile: string;
  channel: number;
  stream: "sub" | "main";
  mode: "local_hls" | "cf_stream";
  error: string | null;
  latencyEstimateMs: number;
  hlsLocalPort: number;
  hlsPublicBase: string | null;
};

const HLS_PORT = Number(process.env.RIVIERACAM_HLS_PORT || 8787);

const state: LivePushState = {
  running: false,
  startedAt: null,
  profile: "sub_h264_640x360_hls",
  channel: 0,
  stream: "sub",
  mode: "local_hls",
  error: null,
  latencyEstimateMs: 6000,
  hlsLocalPort: HLS_PORT,
  hlsPublicBase: null,
};

let previewProc: ChildProcess | null = null;
let ffmpegProc: ChildProcess | null = null;
let hlsServer: http.Server | null = null;
let stopRequested = false;

export function getLiveState(): LivePushState {
  return { ...state };
}

export function setHlsPublicBase(url: string | null): void {
  if (!url) {
    state.hlsPublicBase = null;
    return;
  }
  // Túnel + path-secret (el origen nunca es el host desnudo).
  state.hlsPublicBase = buildHlsPublicOrigin(url, getOrCreateHlsOriginKey());
}

function livePidPath(): string {
  return path.join(connectorHome(), "live.pid");
}

function rtmpsTarget(cfg: ConnectorConfig): string | null {
  const url = (cfg.cfStreamRtmpsUrl || process.env.CF_STREAM_RTMPS_URL || "").trim();
  const key = (cfg.cfStreamKey || process.env.CF_STREAM_KEY || "").trim();
  if (!url || !key) return null;
  if (url.includes(key)) return url;
  return `${url.replace(/\/$/, "")}/${key}`;
}

function clearHlsDir(): void {
  const dir = ensureHlsDir();
  for (const f of fs.readdirSync(dir)) {
    try {
      fs.rmSync(path.join(dir, f), { force: true });
    } catch {
      /* ignore */
    }
  }
}

/**
 * Starts continuous preview→ffmpeg→local HLS (default) or RTMPS.
 */
export async function startLivePush(
  cfg: ConnectorConfig,
  opts?: { channel?: number; stream?: "sub" | "main"; mode?: "local_hls" | "cf_stream" }
): Promise<{ ok: boolean; error?: string; state: LivePushState }> {
  ensureDirs();
  if (state.running) {
    return { ok: true, state: getLiveState() };
  }

  const preferCf = opts?.mode === "cf_stream";
  const target = rtmpsTarget(cfg);
  const mode: "local_hls" | "cf_stream" =
    preferCf && target ? "cf_stream" : "local_hls";

  if (mode === "cf_stream" && !target) {
    state.error = "missing_cf_stream_rtmps";
    return {
      ok: false,
      error: "Falta CF_STREAM_RTMPS_URL + CF_STREAM_KEY",
      state: getLiveState(),
    };
  }

  const channel = opts?.channel ?? cfg.liveChannel ?? cfg.channelAllowlist[0] ?? 0;
  const stream = opts?.stream || cfg.liveStream || "sub";
  stopRequested = false;
  state.channel = channel;
  state.stream = stream;
  state.mode = mode;
  state.error = null;
  state.profile =
    mode === "local_hls" ? "sub_h264_640x360_hls" : "sub_h264_rtmps";

  clearHlsDir();
  if (mode === "local_hls") {
    if (!hlsServer) {
      const originKey = getOrCreateHlsOriginKey();
      hlsServer = startHlsServer(HLS_PORT, originKey);
      state.hlsLocalPort = HLS_PORT;
      if (state.hlsPublicBase) {
        state.hlsPublicBase = buildHlsPublicOrigin(
          state.hlsPublicBase,
          originKey
        );
      }
    }
    // Playlist en vivo corto (~16s); archivo aparte conserva la ventana configurable.
    startHlsArchiveWatcher();
  }

  const scaleArgs = ["-vf", "scale=640:360,fps=10,format=yuv420p"];
  const commonVideo = [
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
    "20",
    "-keyint_min",
    "20",
    "-b:v",
    "600k",
    "-maxrate",
    "800k",
    "-bufsize",
    "1200k",
    "-an",
  ];

  const ffArgs =
    mode === "local_hls"
      ? [
          "-hide_banner",
          "-loglevel",
          "warning",
          "-fflags",
          "+genpts",
          "-f",
          "h264",
          "-r",
          "10",
          "-i",
          "pipe:0",
          ...commonVideo,
          "-f",
          "hls",
          "-hls_time",
          "2",
          "-hls_list_size",
          "8",
          "-hls_flags",
          "delete_segments+append_list+independent_segments",
          "-hls_segment_filename",
          path.join(hlsDir(), "seg%03d.ts"),
          path.join(hlsDir(), "index.m3u8"),
        ]
      : [
          "-hide_banner",
          "-loglevel",
          "warning",
          "-fflags",
          "+genpts",
          "-f",
          "h264",
          "-r",
          "10",
          "-i",
          "pipe:0",
          ...commonVideo,
          "-f",
          "flv",
          String(target),
        ];

  ffmpegProc = spawn(cfg.ffmpegPath || "/opt/homebrew/bin/ffmpeg", ffArgs, {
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
      void restartLoop(cfg, channel, stream, mode);
    }
  });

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
    await new Promise((r) => setTimeout(r, 30));
  }
}

async function restartLoop(
  cfg: ConnectorConfig,
  channel: number,
  stream: "sub" | "main",
  mode: "local_hls" | "cf_stream"
): Promise<void> {
  if (stopRequested) return;
  await new Promise((r) => setTimeout(r, 1500));
  if (stopRequested) return;
  state.running = false;
  await startLivePush(cfg, { channel, stream, mode });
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
    hlsServer?.close();
  } catch {
    /* ignore */
  }
  hlsServer = null;
  stopHlsArchiveWatcher();
  try {
    fs.rmSync(livePidPath(), { force: true });
  } catch {
    /* ignore */
  }
  state.startedAt = null;
  return getLiveState();
}

export function getLiveArchiveWindow() {
  return getArchiveWindow();
}

export async function liveDoctor(
  cfg: ConnectorConfig
): Promise<{ ok: boolean; checks: Record<string, string> }> {
  const checks: Record<string, string> = {};
  const target = rtmpsTarget(cfg);
  const liveUid = String(
    cfg.cfStreamLiveInputId || process.env.CF_STREAM_LIVE_INPUT_ID || ""
  ).trim();
  checks.mode_default = "local_hls";
  checks.cf_rtmps = target ? "ok" : "missing_CF_STREAM_RTMPS_URL_or_KEY";
  checks.cf_live_input_id = liveUid || "missing_CF_STREAM_LIVE_INPUT_ID";
  checks.cf_ready_for_flag =
    target && liveUid ? "yes_use_live:start_--cf" : "no_fill_CF_STREAM_*";
  checks.live_running = state.running ? "yes" : "no";
  checks.live_mode = state.mode;
  checks.hls_dir = hlsDir();
  checks.hls_port = String(HLS_PORT);
  checks.hls_public =
    state.mode === "cf_stream"
      ? "ignored_in_cf_mode"
      : state.hlsPublicBase || "none";
  checks.profile = state.profile;
  checks.alias = cfg.recorderAlias;
  checks.ffmpeg = cfg.ffmpegPath;
  const ff = fs.existsSync(cfg.ffmpegPath) || cfg.ffmpegPath === "ffmpeg";
  checks.ffmpeg_ok = ff ? "path_set" : "check_PATH";
  const ok = ff;
  return { ok, checks };
}
