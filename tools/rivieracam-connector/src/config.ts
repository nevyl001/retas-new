import fs from "fs";
import { configPath, ensureDirs } from "./paths";

export type ConnectorConfig = {
  apiBase: string;
  clubId: string;
  connectorId: string;
  token: string;
  recorderAlias: string;
  reolinkCliPath: string;
  ffmpegPath: string;
  ffprobePath: string;
  channelAllowlist: number[];
  /** Cloudflare Stream Live Input RTMPS base (sin key) o URL completa */
  cfStreamRtmpsUrl?: string;
  /** Stream key del Live Input */
  cfStreamKey?: string;
  /** Playback / live input uid para que la API arme la HLS */
  cfStreamLiveInputId?: string;
  liveChannel?: number;
  liveStream?: "sub" | "main";
};

const DEFAULTS: Partial<ConnectorConfig> = {
  reolinkCliPath: "reolink-cli",
  ffmpegPath: "ffmpeg",
  ffprobePath: "ffprobe",
  channelAllowlist: [0],
};

export function loadConfig(): ConnectorConfig {
  ensureDirs();
  const p = configPath();
  if (!fs.existsSync(p)) {
    throw new Error(`missing_config:${p}`);
  }
  const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<ConnectorConfig>;
  const cfg: ConnectorConfig = {
    apiBase: String(raw.apiBase || process.env.RIVIERACAM_CONNECTOR_API_BASE || "").replace(
      /\/$/,
      ""
    ),
    clubId: String(raw.clubId || ""),
    connectorId: String(raw.connectorId || ""),
    token: String(raw.token || process.env.RIVIERACAM_CONNECTOR_TOKEN || ""),
    recorderAlias: String(
      raw.recorderAlias || process.env.RIVIERACAM_RECORDER_ALIAS || "riviera-nev"
    ),
    reolinkCliPath: String(
      raw.reolinkCliPath || process.env.REOLINK_CLI_PATH || DEFAULTS.reolinkCliPath
    ),
    ffmpegPath: String(raw.ffmpegPath || process.env.FFMPEG_PATH || DEFAULTS.ffmpegPath),
    ffprobePath: String(
      raw.ffprobePath || process.env.FFPROBE_PATH || DEFAULTS.ffprobePath
    ),
    channelAllowlist: Array.isArray(raw.channelAllowlist)
      ? raw.channelAllowlist.map((n) => Number(n))
      : [0],
    cfStreamRtmpsUrl: String(
      raw.cfStreamRtmpsUrl || process.env.CF_STREAM_RTMPS_URL || ""
    ),
    cfStreamKey: String(raw.cfStreamKey || process.env.CF_STREAM_KEY || ""),
    cfStreamLiveInputId: String(
      raw.cfStreamLiveInputId || process.env.CF_STREAM_LIVE_INPUT_ID || ""
    ),
    liveChannel: Number(raw.liveChannel ?? 0),
    liveStream: raw.liveStream === "main" ? "main" : "sub",
  };
  if (!cfg.apiBase || !cfg.token || !cfg.clubId || !cfg.connectorId) {
    throw new Error("incomplete_config");
  }
  return cfg;
}

export function saveConfig(cfg: ConnectorConfig): void {
  ensureDirs();
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}
