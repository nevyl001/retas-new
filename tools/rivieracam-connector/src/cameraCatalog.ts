/**
 * Catálogo de canchas activas desde rivieracam_camera_endpoints (service_role).
 */
import type { HubConfig } from "./hubConfig";
import { normalizeClubSlug } from "./r2Client";

export type CameraEndpoint = {
  cameraId: string;
  clubId: string;
  clubSlug: string;
  channel: number;
  rtspMainUrl: string | null;
  rtspSubUrl: string | null;
  nvrHost: string | null;
  nvrPort: number | null;
  nvrUser: string | null;
  nvrPass: string | null;
  timezone: string;
  recordingEnabled: boolean;
  connectorId: string | null;
  connectorToken: string | null;
  liveStreamUrl: string | null;
  liveEnabled: boolean;
  updatedAt: string | null;
};

export function endpointWorkerKey(ep: CameraEndpoint): string {
  return `${ep.clubSlug}|ch${ep.channel}|${ep.cameraId}`;
}

type Row = {
  camera_id?: string;
  club_id?: string;
  club_slug?: string;
  channel?: number;
  rtsp_main_url?: string | null;
  rtsp_sub_url?: string | null;
  nvr_host?: string | null;
  nvr_port?: number | null;
  nvr_user?: string | null;
  nvr_pass?: string | null;
  timezone?: string | null;
  recording_enabled?: boolean;
  connector_id?: string | null;
  connector_token?: string | null;
  live_stream_url?: string | null;
  live_enabled?: boolean | null;
  updated_at?: string | null;
};

export function parseEndpointRow(row: Row): CameraEndpoint | null {
  const cameraId = String(row.camera_id || "").trim();
  const clubId = String(row.club_id || "").trim();
  const clubSlug = normalizeClubSlug(row.club_slug);
  if (!cameraId || !clubId || !clubSlug) return null;
  const channel = Math.max(0, Math.min(63, Number(row.channel) || 0));
  return {
    cameraId,
    clubId,
    clubSlug,
    channel,
    rtspMainUrl: row.rtsp_main_url?.trim() || null,
    rtspSubUrl: row.rtsp_sub_url?.trim() || null,
    nvrHost: row.nvr_host?.trim() || null,
    nvrPort:
      row.nvr_port != null && Number.isFinite(Number(row.nvr_port))
        ? Number(row.nvr_port)
        : null,
    nvrUser: row.nvr_user?.trim() || null,
    nvrPass: row.nvr_pass != null ? String(row.nvr_pass) : null,
    timezone: String(row.timezone || "America/Mexico_City").trim() ||
      "America/Mexico_City",
    recordingEnabled: row.recording_enabled !== false,
    connectorId: row.connector_id?.trim() || null,
    connectorToken: row.connector_token?.trim() || null,
    liveStreamUrl: row.live_stream_url?.trim() || null,
    liveEnabled: row.live_enabled === true,
    updatedAt: row.updated_at || null,
  };
}

export async function fetchActiveEndpoints(
  hub: HubConfig
): Promise<{ ok: true; endpoints: CameraEndpoint[] } | { ok: false; error: string }> {
  const url = new URL(
    `${hub.supabaseUrl}/rest/v1/rivieracam_camera_endpoints`
  );
  url.searchParams.set("recording_enabled", "eq.true");
  url.searchParams.set(
    "select",
    [
      "camera_id",
      "club_id",
      "club_slug",
      "channel",
      "rtsp_main_url",
      "rtsp_sub_url",
      "nvr_host",
      "nvr_port",
      "nvr_user",
      "nvr_pass",
      "timezone",
      "recording_enabled",
      "connector_id",
      "connector_token",
      "live_stream_url",
      "live_enabled",
      "updated_at",
    ].join(",")
  );
  url.searchParams.set("order", "club_slug.asc,channel.asc");

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: {
        apikey: hub.supabaseServiceRoleKey,
        Authorization: `Bearer ${hub.supabaseServiceRoleKey}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        ok: false,
        error: `catalog_http_${res.status}:${body.slice(0, 200)}`,
      };
    }
    const raw = (await res.json()) as unknown;
    if (!Array.isArray(raw)) {
      return { ok: false, error: "catalog_not_array" };
    }
    const endpoints = raw
      .map((r) => parseEndpointRow(r as Row))
      .filter((e): e is CameraEndpoint => Boolean(e));
    return { ok: true, endpoints };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
