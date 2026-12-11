/**
 * Override de host/puerto NVR para LAN o acceso remoto (DDNS / IP pública).
 * Env: NVR_HOST, NVR_RTSP_PORT, NVR_MEDIA_PORT.
 */
export type NvrHostOverride = {
  host: string | null;
  rtspPort: number | null;
  mediaPort: number | null;
};

function parsePort(raw: string | undefined): number | null {
  if (!raw || !String(raw).trim()) return null;
  const n = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || n <= 0 || n > 65535) return null;
  return n;
}

export function resolveNvrHostOverride(
  env: NodeJS.ProcessEnv = process.env
): NvrHostOverride {
  const host = String(env.NVR_HOST || "").trim() || null;
  return {
    host,
    rtspPort: parsePort(env.NVR_RTSP_PORT),
    mediaPort: parsePort(env.NVR_MEDIA_PORT),
  };
}

/**
 * Reescribe host/puerto de una URL RTSP si hay override env.
 * Conserva userinfo y path. Acepta LAN (192.168.x.x) o DDNS/IP pública.
 */
export function applyNvrHostToRtspUrl(
  url: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const override = resolveNvrHostOverride(env);
  if (!override.host && override.rtspPort == null) return url;
  try {
    const u = new URL(url);
    if (override.host) u.hostname = override.host;
    if (override.rtspPort != null) u.port = String(override.rtspPort);
    return u.toString();
  } catch {
    return url;
  }
}
