/**
 * GET /api/rivieracam/live?assignmentId=
 *   → JSON con hlsUrl (proxy con sesión) o estado offline / needs_media
 * GET /api/rivieracam/live?assignmentId=&file=index.m3u8|segXXX.ts
 *   → proxy autenticado al origen HLS de ESA cámara (no global).
 *
 * Auth:
 * - Jugador: cookie rivieracam_session (solo cámaras publicadas).
 * - Master admin: Bearer JWT de Supabase (puede probar antes de publicar).
 *   Para playlist/segmentos Safari-friendly se emite un grant corto firmado
 *   (?grant=) — el secreto del túnel nunca sale al cliente.
 *
 * IMPORTANTE: no usar RIVIERACAM_LIVE_HLS_URL global — afecta a todas las
 * cámaras. Con Cloudflare: live_input_id = UID → HLS firmado
 * (requireSignedURLs). Túnel legado: live_playback_id = https base.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { safeLogError } = require("./_lib/safeLog");
const {
  mintAdminLiveGrant,
  verifyAdminLiveGrant,
} = require("./_lib/crypto");
const {
  isCfLiveUid,
  buildSignedCloudflareHlsUrl,
} = require("./_lib/streamSignedUrl");

const {
  MAX_CLIP_SEC,
  clampMaxClipSec,
} = require("./_lib/clipPolicy");

const DEFAULT_LATENCY_MS = 6000;
const CLIP_MAX_SEC_DEFAULT = clampMaxClipSec(
  process.env.RIVIERACAM_CLIP_MAX_SEC || MAX_CLIP_SEC
);

function isHttpsUrl(s) {
  return /^https:\/\//i.test(String(s || "").trim());
}

// live_last_at solo se refresca en heartbeat con meta completo (máx. cada 5 min).
// 7 min = 5 min de meta + margen de 2 ciclos de presence (~30s) perdidos.
const LIVE_FRESH_MS = 7 * 60 * 1000;

/**
 * Presencia del puente. No exigir live_status==="live" a rajatabla: un worker
 * de jobs en otro proceso puede marcar offline con live_last_at fresco y el
 * frontend convertía eso en «Cámara fuera de línea» sin montar el video.
 */
function isConnectorLive(cam) {
  const last = cam.live_last_at ? Date.parse(cam.live_last_at) : NaN;
  if (!Number.isFinite(last) || last <= Date.now() - LIVE_FRESH_MS) {
    return false;
  }
  if (String(cam.live_status || "") === "live") return true;
  const input = String(cam.live_input_id || "").trim();
  const playback = String(cam.live_playback_id || "").trim();
  return isHttpsUrl(playback) || isCfLiveUid(input) || isHttpsUrl(input);
}

/**
 * go2rtc vía túnel: HLS + WebRTC a partir de live_stream_url.
 * Acepta URL completa (.../api/stream.m3u8?src=) o base https://host.
 */
function deriveGo2rtcPlayUrls(liveUrl) {
  try {
    const u = new URL(String(liveUrl || "").trim());
    if (u.protocol !== "https:") return null;
    const src = u.searchParams.get("src");
    if (src) {
      const q = `src=${encodeURIComponent(src)}`;
      return {
        kind: "go2rtc",
        hlsUrl: `${u.origin}/api/stream.m3u8?${q}`,
        webrtcUrl: `${u.origin}/api/webrtc?${q}`,
        origin: u.origin,
      };
    }
    const path = u.pathname.replace(/\/$/, "") || "";
    if (/\/api\/stream\.m3u8$/i.test(path)) {
      return {
        kind: "go2rtc",
        hlsUrl: u.toString(),
        webrtcUrl: null,
        origin: u.origin,
      };
    }
    const origin = `${u.origin}${path}`.replace(/\/$/, "");
    return {
      kind: "tunnel",
      hlsUrl: `${origin}/index.m3u8`,
      webrtcUrl: null,
      origin,
    };
  } catch {
    return null;
  }
}

/**
 * Origen de medios por cámara.
 * Prioridad: endpoint.live_stream_url (go2rtc $0) → live_playback_id túnel
 * → CF Stream. No usar RIVIERACAM_LIVE_HLS_URL global.
 */
function resolveCameraMedia(cam, endpoint) {
  if (endpoint?.live_enabled) {
    const raw = String(endpoint.live_stream_url || "").trim();
    if (isHttpsUrl(raw)) {
      const derived = deriveGo2rtcPlayUrls(raw);
      if (derived) return derived;
    }
  }
  const input = String(cam.live_input_id || "").trim();
  const playback = String(cam.live_playback_id || "").trim();
  if (isHttpsUrl(playback)) {
    return {
      kind: "tunnel",
      origin: playback.replace(/\/$/, ""),
      hlsUrl: `${playback.replace(/\/$/, "")}/index.m3u8`,
      webrtcUrl: null,
    };
  }
  if (isCfLiveUid(input)) {
    return { kind: "cloudflare", uid: input, hlsUrl: null, webrtcUrl: null };
  }
  if (isHttpsUrl(input)) {
    return {
      kind: "tunnel",
      origin: input.replace(/\/$/, ""),
      hlsUrl: `${input.replace(/\/$/, "")}/index.m3u8`,
      webrtcUrl: null,
    };
  }
  return { kind: "none" };
}

async function loadCameraEndpoint(admin, cameraId) {
  if (!cameraId) return null;
  const { data } = await admin
    .from("rivieracam_camera_endpoints")
    .select("camera_id, live_stream_url, live_enabled")
    .eq("camera_id", cameraId)
    .maybeSingle();
  return data || null;
}

async function loadAssignment(admin, assignmentId) {
  const { data: asg } = await admin
    .from("rivieracam_camera_assignments")
    .select(
      "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(id, name, offers_live, offers_dvr, live_input_id, live_playback_id, live_status, live_latency_ms, live_last_at, source_kind, club_id), rivieracam_courts(name, time_zone)"
    )
    .eq("id", assignmentId)
    .maybeSingle();
  return asg;
}

function readBearer(req) {
  const h = String(req.headers.authorization || "");
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

/** Master admin vía JWT de la app (admin_users). */
async function loadMasterAdmin(admin, req) {
  const token = readBearer(req);
  if (!token) return null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user?.id) return null;
    const { data: row } = await admin
      .from("admin_users")
      .select("user_id")
      .eq("user_id", data.user.id)
      .maybeSingle();
    if (!row?.user_id) return null;
    return { userId: data.user.id };
  } catch {
    return null;
  }
}

/**
 * Acceso al directo:
 * - player: sesión Riviera Cam
 * - admin: Bearer master admin
 * - admin_grant: grant firmado en query (playlist/segs tras mint)
 */
async function resolveLiveAccess(admin, req, assignmentId) {
  const session = await loadValidSession(admin, req);
  if (session) return { kind: "player", session };

  const grant = req.query?.grant != null ? String(req.query.grant) : "";
  if (grant && verifyAdminLiveGrant(assignmentId, grant)) {
    return { kind: "admin_grant", grant };
  }

  const master = await loadMasterAdmin(admin, req);
  if (master) return { kind: "admin", ...master };

  return null;
}

function rewritePlaylist(text, assignmentId, grant) {
  return text
    .split("\n")
    .map((line) => {
      const t = line.trim();
      if (!t || t.startsWith("#")) return line;
      if (/^https?:\/\//i.test(t)) return line;
      const file = t.replace(/^\.\//, "");
      let url = `/api/rivieracam/live?assignmentId=${encodeURIComponent(
        assignmentId
      )}&file=${encodeURIComponent(file)}`;
      if (grant) {
        url += `&grant=${encodeURIComponent(grant)}`;
      }
      return url;
    })
    .join("\n");
}

async function proxyHlsFile(originBase, file, assignmentId, res, grant) {
  const safe = String(file || "index.m3u8").replace(/^\/+/, "");
  if (safe.includes("..") || safe.includes("://")) {
    json(res, 400, { ok: false, error: "bad_file" });
    return;
  }
  const upstream = `${originBase}/${safe}`;
  const upstreamRes = await fetch(upstream, {
    headers: { Accept: "*/*" },
  });
  if (!upstreamRes.ok) {
    json(res, upstreamRes.status === 404 ? 404 : 502, {
      ok: false,
      error: "upstream_failed",
      status: upstreamRes.status,
    });
    return;
  }
  let body = Buffer.from(await upstreamRes.arrayBuffer());
  // Forzar tipos reales de HLS (el túnel a veces manda text/html/octet-stream).
  let ct = "application/octet-stream";
  if (safe.endsWith(".m3u8")) {
    const text = body.toString("utf8");
    if (!/^\s*#EXTM3U/m.test(text)) {
      json(res, 502, { ok: false, error: "upstream_not_hls" });
      return;
    }
    body = Buffer.from(rewritePlaylist(text, assignmentId, grant), "utf8");
    ct = "application/vnd.apple.mpegurl";
  } else if (safe.endsWith(".ts") || safe.endsWith(".m4s")) {
    if (body.length < 188 || body[0] !== 0x47) {
      // No exigir sync byte estricto en todos los paquetes; sí rechazar HTML.
      const head = body.slice(0, 64).toString("utf8").toLowerCase();
      if (head.includes("<!doctype") || head.includes("<html")) {
        json(res, 502, { ok: false, error: "upstream_not_segment" });
        return;
      }
    }
    ct = safe.endsWith(".m4s") ? "video/iso.segment" : "video/mp2t";
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", ct);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.end(body);
}

function buildHlsProxyUrl(assignmentId, grant) {
  let url = `/api/rivieracam/live?assignmentId=${encodeURIComponent(
    assignmentId
  )}&file=index.m3u8`;
  if (grant) url += `&grant=${encodeURIComponent(grant)}`;
  return url;
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET") {
    json(res, 405, { ok: false, error: "method_not_allowed" });
    return;
  }

  const assignmentId = String(req.query?.assignmentId || "").trim();
  const file = req.query?.file != null ? String(req.query.file) : null;
  if (!assignmentId) {
    json(res, 400, { ok: false, error: "assignment_required" });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("live", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const access = await resolveLiveAccess(admin, req, assignmentId);
    if (!access) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const asg = await loadAssignment(admin, assignmentId);
    if (!asg || asg.valid_to) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }

    const isAdmin = access.kind === "admin" || access.kind === "admin_grant";
    // Jugador: solo publicadas. Admin: puede probar antes de publicar.
    if (!isAdmin && !asg.published) {
      json(res, 404, { ok: false, error: "not_published" });
      return;
    }

    const cam = asg.rivieracam_cameras || {};
    const court = asg.rivieracam_courts || {};
    if (!cam.offers_live) {
      json(res, 404, { ok: false, error: "live_not_offered" });
      return;
    }

    const endpoint = await loadCameraEndpoint(admin, asg.camera_id || cam.id);

    const { data: lim } = await admin
      .from("rivieracam_clip_limits")
      .select("max_clip_sec")
      .eq("club_id", asg.club_id)
      .maybeSingle();
    const maxClipSec = clampMaxClipSec(
      lim?.max_clip_sec || CLIP_MAX_SEC_DEFAULT
    );
    const latencyMs = cam.live_latency_ms || DEFAULT_LATENCY_MS;

    let media = resolveCameraMedia(cam, endpoint);
    let origin =
      media.kind === "tunnel" || media.kind === "go2rtc" ? media.origin : null;
    const go2rtcAlwaysOn =
      media.kind === "go2rtc" && Boolean(endpoint?.live_enabled);

    let grant =
      access.kind === "admin_grant"
        ? access.grant
        : access.kind === "admin"
          ? null
          : null;
    // Mint grant for admin JSON responses so native HLS can fetch segments.
    if (access.kind === "admin" && origin) {
      try {
        grant = mintAdminLiveGrant(assignmentId);
      } catch (err) {
        safeLogError("live_grant", err);
        json(res, 503, { ok: false, error: "service_unavailable" });
        return;
      }
    }

    // Proxy de segmentos/playlist: solo túnel local legacy. go2rtc/CF no se proxifican.
    if (file != null) {
      if (!origin || media.kind === "go2rtc") {
        json(res, 404, { ok: false, error: "no_hls_origin" });
        return;
      }
      if (!isConnectorLive(cam)) {
        json(res, 503, { ok: false, error: "live_offline" });
        return;
      }
      await proxyHlsFile(
        origin,
        file || "index.m3u8",
        assignmentId,
        res,
        grant || undefined
      );
      return;
    }

    if (media.kind === "none") {
      json(res, 200, {
        ok: true,
        status: "needs_media_service",
        message:
          "Falta origen HLS en esta cámara (go2rtc live_stream_url, Cloudflare Stream o túnel del puente).",
        piece: "go2rtc + cloudflared (recomendado $0) o Cloudflare Stream",
        latencyMs,
        maxClipSec,
        cameraName: cam.name,
        courtName: court.name,
      });
      return;
    }

    if (!go2rtcAlwaysOn && !isConnectorLive(cam)) {
      json(res, 200, {
        ok: true,
        status: "offline",
        message: "Cámara temporalmente fuera de línea",
        reason: "connector_heartbeat_stale",
        latencyMs,
        maxClipSec,
        cameraName: cam.name,
        courtName: court.name,
      });
      return;
    }

    let hlsUrl = null;
    let webrtcUrl = null;
    let mediaMode = null;

    if (media.kind === "cloudflare") {
      try {
        const signed = await buildSignedCloudflareHlsUrl(media.uid);
        if (!signed) {
          json(res, 200, {
            ok: true,
            status: "needs_media_service",
            message:
              "Live Input listo, pero faltan claves de firma en el servidor (CF_STREAM_CUSTOMER_CODE + CF_STREAM_SIGNING_KEY_* o CF_STREAM_API_TOKEN).",
            piece: "Firma Cloudflare Stream en Vercel",
            latencyMs,
            maxClipSec,
            cameraName: cam.name,
            courtName: court.name,
          });
          return;
        }
        hlsUrl = signed.hlsUrl;
        mediaMode = "cloudflare_stream_signed";
      } catch (err) {
        safeLogError("live_cf_sign", err);
        json(res, 503, { ok: false, error: "service_unavailable" });
        return;
      }
    } else if (media.kind === "go2rtc") {
      let go2rtcOk = false;
      try {
        const probe = await fetch(media.hlsUrl, {
          headers: { Accept: "*/*" },
          signal: AbortSignal.timeout(8000),
        });
        if (probe.ok) {
          const bodyText = await probe.text();
          // go2rtc a veces responde 200 con playlist vacía si el RTSP no entrega.
          go2rtcOk = /^\s*#EXTM3U/m.test(bodyText) && bodyText.length > 16;
        } else {
          safeLogError("live_go2rtc_probe", {
            message: "go2rtc_probe_http_failed",
            status: probe.status,
          });
        }
      } catch (err) {
        safeLogError("live_go2rtc_probe", err);
      }

      if (go2rtcOk) {
        hlsUrl = media.hlsUrl;
        webrtcUrl = media.webrtcUrl || null;
        mediaMode = "go2rtc_tunnel";
      } else {
        // Fallback al HLS del connector (live_playback_id) si el túnel go2rtc
        // está caído o la playlist viene vacía — no dejar al jugador en negro.
        const fallback = resolveCameraMedia(cam, null);
        if (fallback.kind === "tunnel" && fallback.hlsUrl) {
          media = fallback;
          origin = fallback.origin;
          hlsUrl = fallback.hlsUrl;
          webrtcUrl = null;
          mediaMode = "go2rtc_fallback_connector_tunnel";
          safeLogError("live_go2rtc_fallback", {
            message: "go2rtc_unhealthy_using_connector_hls",
          });
        } else if (fallback.kind === "cloudflare") {
          media = fallback;
          // cloudflare branch handled below by reusing signed URL path
          try {
            const signed = await buildSignedCloudflareHlsUrl(fallback.uid);
            if (signed) {
              hlsUrl = signed.hlsUrl;
              mediaMode = "go2rtc_fallback_cloudflare";
            }
          } catch (err) {
            safeLogError("live_go2rtc_fallback_cf", err);
          }
        } else {
          json(res, 200, {
            ok: true,
            status: "offline",
            message:
              "La señal de la cámara no está disponible ahora (NVR/túnel). Reintenta en unos segundos.",
            reason: "go2rtc_unhealthy_no_fallback",
            latencyMs,
            maxClipSec,
            cameraName: cam.name,
            courtName: court.name,
          });
          return;
        }
      }
    } else {
      // Túnel del puente legacy: origen HTTPS directo (path-secret).
      let probeOk = false;
      let probeStatus = null;
      try {
        const probe = await fetch(media.hlsUrl || `${origin}/index.m3u8`, {
          headers: { Accept: "*/*" },
          signal: AbortSignal.timeout(8000),
        });
        probeStatus = probe.status;
        if (probe.ok) {
          const bodyText = await probe.text();
          probeOk = /^\s*#EXTM3U/m.test(bodyText);
        }
      } catch {
        probeStatus = "unreachable";
      }
      hlsUrl = media.hlsUrl || `${origin}/index.m3u8`;
      mediaMode = probeOk
        ? "local_tunnel_direct"
        : "local_tunnel_direct_unprobed";
      if (!probeOk) {
        safeLogError("live_tunnel_probe", {
          message: "tunnel_probe_failed_serving_direct",
          probeStatus,
        });
      }
    }

    // Ventana de recorte reciente reportada por el puente (archivo HLS local).
    let clipWindow = null;
    try {
      const { data: conn } = await admin
        .from("rivieracam_connectors")
        .select("meta, last_seen_at")
        .eq("club_id", asg.club_id)
        .order("last_seen_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const win = conn?.meta && conn.meta.hlsWindow;
      if (win && typeof win === "object") {
        clipWindow = {
          earliestUtc: win.earliestUtc || null,
          latestUtc: win.latestUtc || null,
          windowSec: win.windowSec || null,
          gapCount: win.gapCount || 0,
        };
      }
    } catch {
      /* ignore */
    }

    json(res, 200, {
      ok: true,
      status: "live",
      hlsUrl,
      webrtcUrl: webrtcUrl || undefined,
      latencyMs,
      maxClipSec,
      cameraName: cam.name,
      courtName: court.name,
      timeZone: court.time_zone || "America/Mexico_City",
      liveLastAt: cam.live_last_at,
      mediaMode,
      clipWindow,
      previewRole: isAdmin ? "admin" : "player",
    });
  } catch (err) {
    safeLogError("live", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
