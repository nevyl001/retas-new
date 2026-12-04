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

const DEFAULT_LATENCY_MS = 6000;
const CLIP_MAX_SEC_DEFAULT = Number(
  process.env.RIVIERACAM_CLIP_MAX_SEC || 120
);

function isHttpsUrl(s) {
  return /^https:\/\//i.test(String(s || "").trim());
}

const LIVE_FRESH_MS = 3 * 60 * 1000;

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
 * Origen de medios por cámara.
 * Prioridad: túnel HTTPS del puente (NVR → HLS local) cuando live_playback_id
 * está publicado. CF Stream es opcional y no debe ocultar un directo funcional
 * si el UID quedó huérfano sin claves / sin contrato Stream.
 */
function resolveCameraMedia(cam) {
  const input = String(cam.live_input_id || "").trim();
  const playback = String(cam.live_playback_id || "").trim();
  if (isHttpsUrl(playback)) {
    return { kind: "tunnel", origin: playback.replace(/\/$/, "") };
  }
  if (isCfLiveUid(input)) {
    return { kind: "cloudflare", uid: input };
  }
  if (isHttpsUrl(input)) {
    return { kind: "tunnel", origin: input.replace(/\/$/, "") };
  }
  return { kind: "none" };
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

    const { data: lim } = await admin
      .from("rivieracam_clip_limits")
      .select("max_clip_sec")
      .eq("club_id", asg.club_id)
      .maybeSingle();
    const maxClipSec = lim?.max_clip_sec || CLIP_MAX_SEC_DEFAULT;
    const latencyMs = cam.live_latency_ms || DEFAULT_LATENCY_MS;

    const media = resolveCameraMedia(cam);
    const origin = media.kind === "tunnel" ? media.origin : null;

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

    // Proxy de segmentos/playlist: solo túnel local. CF Stream no se proxifica.
    if (file != null) {
      if (!origin) {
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
          "Falta origen HLS en esta cámara (Cloudflare Stream Live Input o túnel del puente). No uses RIVIERACAM_LIVE_HLS_URL global.",
        piece: "Cloudflare Stream Live Input (recomendado) o túnel HTTPS del puente",
        latencyMs,
        maxClipSec,
        cameraName: cam.name,
        courtName: court.name,
      });
      return;
    }

    if (!isConnectorLive(cam)) {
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
    } else {
      // Túnel: si no responde, no fingir directo sano.
      try {
        const probe = await fetch(`${origin}/index.m3u8`, {
          headers: { Accept: "*/*" },
          signal: AbortSignal.timeout(8000),
        });
        if (!probe.ok) {
          json(res, 200, {
            ok: true,
            status: "offline",
            message:
              probe.status === 404
                ? "El puente aún no genera video HLS"
                : "Fallo de entrega del directo (túnel/HLS). La cámara puede seguir grabando.",
            reason: "delivery_failed",
            latencyMs,
            maxClipSec,
            cameraName: cam.name,
            courtName: court.name,
          });
          return;
        }
        const bodyText = await probe.text();
        if (!/^\s*#EXTM3U/m.test(bodyText)) {
          json(res, 200, {
            ok: true,
            status: "offline",
            message:
              "Fallo de entrega del directo (respuesta no HLS). La cámara puede seguir en línea en el NVR.",
            reason: "delivery_failed",
            latencyMs,
            maxClipSec,
            cameraName: cam.name,
            courtName: court.name,
          });
          return;
        }
      } catch {
        json(res, 200, {
          ok: true,
          status: "offline",
          message:
            "Fallo de entrega del directo (túnel inalcanzable). La cámara no está necesariamente desconectada.",
          reason: "delivery_failed",
          latencyMs,
          maxClipSec,
          cameraName: cam.name,
          courtName: court.name,
        });
        return;
      }
      hlsUrl = buildHlsProxyUrl(assignmentId, grant || undefined);
      mediaMode = "local_tunnel_proxy";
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
