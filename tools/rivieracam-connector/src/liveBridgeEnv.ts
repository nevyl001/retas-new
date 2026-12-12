/**
 * Env del live-bridge: .secrets/env, .env y variables del proceso.
 */
import fs from "fs";
import path from "path";

export type LiveBridgeEnv = {
  nvrHost: string;
  nvrRtspPort: number;
  nvrMediaPort: number;
  nvrUser: string;
  nvrPass: string;
  streamName: string;
  rtspPath: string;
  reconnectSec: number;
  supabaseUrl: string | null;
  supabaseServiceRoleKey: string | null;
  liveCameraId: string | null;
  liveClubSlug: string | null;
  liveChannel: number;
  cloudflareTunnelToken: string | null;
  livePublicUrl: string | null;
  secretsDir: string;
  go2rtcConfigPath: string;
  logDir: string;
};

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i <= 0) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

function applyFile(file: string): void {
  if (!fs.existsSync(file)) return;
  const parsed = parseEnvFile(fs.readFileSync(file, "utf8"));
  for (const [k, v] of Object.entries(parsed)) {
    if (process.env[k] == null || process.env[k] === "") {
      process.env[k] = v;
    }
  }
}

export function loadLiveBridgeEnvFiles(connectorRoot?: string): string[] {
  const root =
    connectorRoot || path.resolve(__dirname, "..");
  const loaded: string[] = [];
  const candidates = [
    path.join(root, ".secrets", "env"),
    path.join(root, ".env"),
    path.join(root, ".secrets", "padelito.env"),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    applyFile(file);
    loaded.push(file);
  }
  return loaded;
}

function env(name: string, fallback = ""): string {
  return String(process.env[name] || fallback).trim();
}

function port(name: string, fallback: number): number {
  const n = Number.parseInt(env(name, String(fallback)), 10);
  return Number.isFinite(n) && n > 0 && n <= 65535 ? n : fallback;
}

/** padelito_ch0 → { clubSlug: padelito, channel: 0 } */
export function parseStreamName(
  streamName: string
): { clubSlug: string; channel: number } {
  const m = /^([a-z0-9-]+)_ch(\d+)$/i.exec(streamName.trim());
  if (m) {
    return { clubSlug: m[1].toLowerCase(), channel: Number(m[2]) || 0 };
  }
  return { clubSlug: streamName.toLowerCase() || "padelito", channel: 0 };
}

export function resolveLiveBridgeEnv(
  connectorRoot?: string
): LiveBridgeEnv {
  const root = connectorRoot || path.resolve(__dirname, "..");
  loadLiveBridgeEnvFiles(root);
  const streamName = env("GO2RTC_STREAM_NAME", "padelito_ch0") || "padelito_ch0";
  const parsed = parseStreamName(streamName);
  const secretsDir = path.join(root, ".secrets");
  const logDir =
    env("RIVIERACAM_LOG_DIR") ||
    path.join(process.env.HOME || ".", ".rivieracam-connector", "logs");

  return {
    nvrHost: env("NVR_HOST", "192.168.100.17") || "192.168.100.17",
    nvrRtspPort: port("NVR_RTSP_PORT", 554),
    nvrMediaPort: port("NVR_MEDIA_PORT", 9000),
    nvrUser: env("NVR_USER", "admin") || "admin",
    nvrPass: env("NVR_PASS", "PASS") || "PASS",
    streamName,
    rtspPath: env("NVR_RTSP_PATH", "/h264Preview_01_sub") || "/h264Preview_01_sub",
    reconnectSec: Math.max(
      5,
      Number.parseInt(env("RIVIERACAM_LIVE_RECONNECT_SEC", "15"), 10) || 15
    ),
    supabaseUrl: (
      env("SUPABASE_URL") ||
      env("RIVIERACAM_SUPABASE_URL") ||
      ""
    ).replace(/\/$/, "") || null,
    supabaseServiceRoleKey:
      env("SUPABASE_SERVICE_ROLE_KEY") ||
      env("RIVIERACAM_SUPABASE_SERVICE_ROLE_KEY") ||
      null,
    liveCameraId: env("LIVE_CAMERA_ID") || null,
    liveClubSlug:
      env("RIVIERACAM_LIVE_CLUB_SLUG") || parsed.clubSlug || null,
    liveChannel: Number.isFinite(Number(env("RIVIERACAM_LIVE_CHANNEL")))
      ? Number(env("RIVIERACAM_LIVE_CHANNEL"))
      : parsed.channel,
    cloudflareTunnelToken:
      env("CLOUDFLARE_TUNNEL_TOKEN") ||
      env("CLOUDFLARED_TUNNEL_TOKEN") ||
      null,
    // LIVE_PUBLIC_BASE (preferido) o LIVE_PUBLIC_URL — origen HTTPS del túnel fijo.
    livePublicUrl:
      (
        env("LIVE_PUBLIC_BASE") ||
        env("LIVE_PUBLIC_URL") ||
        env("RIVIERACAM_HLS_PUBLIC_BASE") ||
        ""
      )
        .replace(/\/api\/stream\.m3u8(?:\?.*)?$/i, "")
        .replace(/\/$/, "") || null,
    secretsDir,
    go2rtcConfigPath: path.join(secretsDir, "go2rtc.yaml"),
    logDir,
  };
}

export function buildHlsUrl(publicBase: string, streamName: string): string {
  const base = publicBase.replace(/\/$/, "");
  return `${base}/api/stream.m3u8?src=${encodeURIComponent(streamName)}`;
}

export function renderGo2rtcYaml(cfg: LiveBridgeEnv): string {
  // Una sola fuente ffmpeg hacia el NVR. H.264 se copia; el audio sale AAC 44.1 kHz para MSE/HLS.
  const rtsp = `rtsp://${cfg.nvrUser}:${cfg.nvrPass}@${cfg.nvrHost}:${cfg.nvrRtspPort}${cfg.rtspPath}`;
  return `# Generado por liveBridgeSupervisor — no editar a mano si usas .secrets/env
api:
  listen: "127.0.0.1:1985"
  origin: "*"

rtsp:
  listen: ":8554"

webrtc:
  listen: ":8555"
  candidates: []

ffmpeg:
  bin: ffmpeg

streams:
  ${cfg.streamName}:
    - ffmpeg:${rtsp}#video=copy#audio=aac#raw=-ar 44100 -ac 2

preload:
  ${cfg.streamName}: video
`;
}
