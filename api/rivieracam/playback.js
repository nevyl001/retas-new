/**
 * GET /api/rivieracam/playback?assignmentId=&at=
 * Devuelve URL de reproducción autorizada para sesión Riviera Cam.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { safeLogError } = require("./_lib/safeLog");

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
    safeLogError("playback", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const atRaw = String(req.query?.at || "").trim();
    const atIso = atRaw ? new Date(atRaw).toISOString() : new Date().toISOString();

    const { data, error } = await admin.rpc("rivieracam_player_playback", {
      p_assignment_id: assignmentId,
      p_at: atIso,
    });
    if (error) {
      safeLogError("playback", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
    if (!data || data.ok !== true) {
      json(res, 404, {
        ok: false,
        error: data?.error || "not_available",
      });
      return;
    }

    json(res, 200, {
      ok: true,
      playbackUrl: data.playbackUrl,
      cameraName: data.cameraName,
      angleLabel: data.angleLabel,
      courtName: data.courtName,
      offersLive: Boolean(data.offersLive),
      offersDvr: Boolean(data.offersDvr),
      timeZone: data.timeZone,
    });
  } catch (err) {
    safeLogError("playback", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
