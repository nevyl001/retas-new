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

function firstPlaylistUri(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) return trimmed;
  }
  return null;
}

function mapUri(body: string): string | null {
  const m = /#EXT-X-MAP:.*?URI="([^"]+)"/.exec(body);
  return m ? m[1] : null;
}

export async function probeLocalStream(
  streamName: string,
  timeoutMs = 8000
): Promise<{ ok: boolean; status: number | null; bytes?: number }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const masterUrl = `http://127.0.0.1:1984/api/stream.m3u8?src=${encodeURIComponent(streamName)}&mp4`;
    const res = await fetch(masterUrl, { method: "GET", signal: ac.signal });
    const body = await res.text();
    const bytes = body.length;
    if (res.status !== 200 || bytes <= 0 || !/^\s*#EXTM3U/m.test(body)) {
      return { ok: false, status: res.status, bytes };
    }

    let mediaBody = body;
    let mediaUrl = masterUrl;
    const child = firstPlaylistUri(body);
    if (child && !mapUri(body)) {
      mediaUrl = new URL(child, masterUrl).toString();
      const mediaRes = await fetch(mediaUrl, {
        method: "GET",
        signal: ac.signal,
      });
      mediaBody = await mediaRes.text();
      if (mediaRes.status !== 200 || !/^\s*#EXTM3U/m.test(mediaBody)) {
        return { ok: false, status: mediaRes.status, bytes };
      }
    }

    const initRel = mapUri(mediaBody);
    if (!initRel || !/init\.mp4/i.test(initRel)) {
      return { ok: false, status: res.status, bytes };
    }
    const initUrl = new URL(initRel, mediaUrl).toString();
    let initStatus = 0;
    let initBytes = 0;
    for (let i = 0; i < 8; i += 1) {
      const initRes = await fetch(initUrl, { method: "GET", signal: ac.signal });
      initStatus = initRes.status;
      initBytes = (await initRes.arrayBuffer()).byteLength;
      if (initStatus === 200 && initBytes > 0) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    const ok = initStatus === 200 && initBytes > 0;
    return { ok, status: ok ? 200 : initStatus, bytes: ok ? bytes : 0 };
  } catch {
    return { ok: false, status: null, bytes: 0 };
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
