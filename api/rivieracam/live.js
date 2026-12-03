/**
 * GET /api/rivieracam/live?assignmentId=
 * HLS de directo para sesión Riviera Cam (Cloudflare Stream).
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { safeLogError } = require("./_lib/safeLog");

const DEFAULT_LATENCY_MS = 8000;
const CLIP_MAX_SEC_DEFAULT = Number(
  process.env.RIVIERACAM_CLIP_MAX_SEC || 120
);

function cloudflareHlsUrl(playbackId) {
  if (!playbackId) return null;
  // Manifest público de Stream; el acceso a la cancha se valida en esta API.
  return `https://customer-${process.env.CF_STREAM_CUSTOMER_CODE || "stream"}.cloudflarestream.com/${playbackId}/manifest/video.m3u8`;
}

function signedOrPublicHls(playbackId) {
  const override = String(process.env.RIVIERACAM_LIVE_HLS_URL || "").trim();
  if (override) return override;
  const token = String(process.env.CF_STREAM_PLAYBACK_TOKEN || "").trim();
  if (token && playbackId) {
    return `https://customer-${process.env.CF_STREAM_CUSTOMER_CODE || "stream"}.cloudflarestream.com/${playbackId}/manifest/video.m3u8?token=${encodeURIComponent(token)}`;
  }
  return cloudflareHlsUrl(playbackId);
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
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const { data: asg } = await admin
      .from("rivieracam_camera_assignments")
      .select(
        "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(id, name, offers_live, offers_dvr, live_input_id, live_playback_id, live_status, live_latency_ms, live_last_at, source_kind), rivieracam_courts(name, time_zone)"
      )
      .eq("id", assignmentId)
      .maybeSingle();

    if (!asg || asg.valid_to) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }
    if (!asg.published) {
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

    if (!cam.live_input_id && !process.env.RIVIERACAM_LIVE_HLS_URL) {
      json(res, 200, {
        ok: true,
        status: "needs_media_service",
        message:
          "Falta Cloudflare Stream Live Input. Configura CF_STREAM_* en el puente y vincula live_input_id.",
        piece: "Cloudflare Stream Live Input",
        latencyMs: cam.live_latency_ms || DEFAULT_LATENCY_MS,
        maxClipSec,
        cameraName: cam.name,
        courtName: court.name,
      });
      return;
    }

    const playbackId = cam.live_playback_id || cam.live_input_id;
    const hlsUrl = signedOrPublicHls(playbackId);
    const connectorLive =
      cam.live_status === "live" &&
      cam.live_last_at &&
      Date.parse(cam.live_last_at) > Date.now() - 3 * 60 * 1000;

    if (!connectorLive && !process.env.RIVIERACAM_LIVE_HLS_URL) {
      json(res, 200, {
        ok: true,
        status: cam.live_status === "error" ? "error" : "offline",
        message:
          cam.live_status === "offline" || !cam.live_status
            ? "Equipo del club desconectado o directo no iniciado (live:start)"
            : `Estado live: ${cam.live_status}`,
        latencyMs: cam.live_latency_ms || DEFAULT_LATENCY_MS,
        maxClipSec,
        cameraName: cam.name,
        courtName: court.name,
      });
      return;
    }

    json(res, 200, {
      ok: true,
      status: "live",
      hlsUrl,
      latencyMs: cam.live_latency_ms || DEFAULT_LATENCY_MS,
      maxClipSec,
      cameraName: cam.name,
      courtName: court.name,
      timeZone: court.time_zone || "America/Mexico_City",
      liveLastAt: cam.live_last_at,
    });
  } catch (err) {
    safeLogError("live", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
