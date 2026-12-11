/**
 * Actualiza live_stream_url / live_enabled en rivieracam_camera_endpoints.
 */
import type { LiveBridgeEnv } from "./liveBridgeEnv";

export type SyncResult =
  | { ok: true; cameraId: string; liveStreamUrl: string; updated: boolean }
  | { ok: false; error: string };

type EndpointRow = {
  camera_id?: string;
  club_slug?: string;
  channel?: number;
  live_stream_url?: string | null;
  live_enabled?: boolean | null;
};

async function restFetch(
  cfg: LiveBridgeEnv,
  pathAndQuery: string,
  init?: RequestInit
): Promise<Response> {
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    throw new Error("missing_supabase_env");
  }
  return fetch(`${cfg.supabaseUrl}${pathAndQuery}`, {
    ...init,
    headers: {
      apikey: cfg.supabaseServiceRoleKey,
      Authorization: `Bearer ${cfg.supabaseServiceRoleKey}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init?.headers || {}),
    },
  });
}

export async function fetchLiveEndpointRow(
  cfg: LiveBridgeEnv
): Promise<
  | { ok: true; row: EndpointRow | null }
  | { ok: false; error: string }
> {
  try {
    let query = `/rest/v1/rivieracam_camera_endpoints?select=camera_id,club_slug,channel,live_stream_url,live_enabled,updated_at`;
    if (cfg.liveCameraId) {
      query += `&camera_id=eq.${encodeURIComponent(cfg.liveCameraId)}`;
    } else if (cfg.liveClubSlug) {
      query += `&club_slug=eq.${encodeURIComponent(cfg.liveClubSlug)}`;
      query += `&channel=eq.${cfg.liveChannel}`;
    } else {
      return { ok: false, error: "missing_live_target" };
    }
    query += `&limit=1`;
    const res = await restFetch(cfg, query);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `http_${res.status}:${body.slice(0, 180)}` };
    }
    const rows = (await res.json()) as EndpointRow[];
    return { ok: true, row: Array.isArray(rows) && rows[0] ? rows[0] : null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** PATCH live_stream_url + live_enabled=true si cambió. */
export async function syncLiveStreamUrl(
  cfg: LiveBridgeEnv,
  liveStreamUrl: string
): Promise<SyncResult> {
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    return { ok: false, error: "missing_supabase_env" };
  }
  const url = String(liveStreamUrl || "").trim();
  if (!/^https:\/\//i.test(url)) {
    return { ok: false, error: "live_url_must_be_https" };
  }

  const current = await fetchLiveEndpointRow(cfg);
  if (!current.ok) return { ok: false, error: current.error };
  if (!current.row?.camera_id) {
    return {
      ok: false,
      error: `endpoint_not_found:${cfg.liveCameraId || `${cfg.liveClubSlug}|ch${cfg.liveChannel}`}`,
    };
  }

  const cameraId = String(current.row.camera_id);
  const sameUrl = String(current.row.live_stream_url || "").trim() === url;
  const alreadyOn = current.row.live_enabled === true;
  if (sameUrl && alreadyOn) {
    return { ok: true, cameraId, liveStreamUrl: url, updated: false };
  }

  try {
    const res = await restFetch(
      cfg,
      `/rest/v1/rivieracam_camera_endpoints?camera_id=eq.${encodeURIComponent(cameraId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          live_stream_url: url,
          live_enabled: true,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `patch_http_${res.status}:${body.slice(0, 180)}` };
    }
    return { ok: true, cameraId, liveStreamUrl: url, updated: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function probeLocalStream(
  streamName: string,
  timeoutMs = 2500
): Promise<{ ok: boolean; status: number | null }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(
      `http://127.0.0.1:1984/api/stream.m3u8?src=${encodeURIComponent(streamName)}`,
      { method: "GET", signal: ac.signal }
    );
    return { ok: res.status === 200, status: res.status };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(t);
  }
}

export async function probeHttpsUrl(
  url: string,
  timeoutMs = 5000
): Promise<{ ok: boolean; status: number | null }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: ac.signal,
      redirect: "follow",
    });
    return { ok: res.status >= 200 && res.status < 400, status: res.status };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(t);
  }
}
