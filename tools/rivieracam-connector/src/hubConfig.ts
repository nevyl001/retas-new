/**
 * Config del hub VPS multi-club (env).
 */
export type HubConfig = {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  apiBase: string;
  ffmpegPath: string;
  ffprobePath: string;
  reolinkCliPath: string;
  catalogPollMs: number;
  clipPollMs: number;
  /** TZ civil para grid 00/15/30/45 (producto). */
  slotTimeZone: string;
  dayStartMin: number;
  dayEndMin: number;
};

function env(name: string, fallback = ""): string {
  return String(process.env[name] || fallback).trim();
}

export function loadHubConfig(): HubConfig {
  const supabaseUrl = env("SUPABASE_URL") || env("RIVIERACAM_SUPABASE_URL");
  const supabaseServiceRoleKey =
    env("SUPABASE_SERVICE_ROLE_KEY") ||
    env("RIVIERACAM_SUPABASE_SERVICE_ROLE_KEY");
  const apiBase = (
    env("RIVIERACAM_CONNECTOR_API_BASE") ||
    env("RIVIERAOPEN_API_BASE") ||
    "https://appriviera.rivieraopen.com"
  ).replace(/\/$/, "");

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error(
      "hub_incomplete_config: define SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY"
    );
  }

  const catalogPollMs = Math.max(
    15_000,
    Number(env("RIVIERACAM_HUB_CATALOG_POLL_MS", "60000")) || 60_000
  );
  const clipPollMs = Math.max(
    2_000,
    Number(env("RIVIERACAM_HUB_CLIP_POLL_MS", "5000")) || 5_000
  );

  return {
    supabaseUrl: supabaseUrl.replace(/\/$/, ""),
    supabaseServiceRoleKey,
    apiBase,
    ffmpegPath: env("FFMPEG_PATH", "ffmpeg") || "ffmpeg",
    ffprobePath: env("FFPROBE_PATH", "ffprobe") || "ffprobe",
    reolinkCliPath: env("REOLINK_CLI_PATH", "reolink-cli") || "reolink-cli",
    catalogPollMs,
    clipPollMs,
    slotTimeZone: env("RIVIERACAM_HUB_SLOT_TZ", "America/Mexico_City"),
    dayStartMin: 7 * 60,
    dayEndMin: 23 * 60,
  };
}
