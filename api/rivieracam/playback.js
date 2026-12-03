/**
 * GET /api/rivieracam/playback?assignmentId=&at=
 * Devuelve URL de reproducción autorizada para sesión Riviera Cam.
 * Para club_connector: encola job si falta y firma URL temporal si está ready.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const {
  clipDedupeKey,
  utcToDeviceLocal,
} = require("./_lib/connectorAuth");
const { safeLogError } = require("./_lib/safeLog");

const CLIP_WINDOW_SEC = 60;
const SIGNED_URL_TTL_SEC = 300;

function windowAround(atIso) {
  const t = Date.parse(atIso);
  const start = new Date(t);
  const end = new Date(t + CLIP_WINDOW_SEC * 1000);
  return { startAt: start.toISOString(), endAt: end.toISOString() };
}

async function enqueueJob(admin, row, startAt, endAt) {
  const dedupeKey = clipDedupeKey(row.assignmentId, startAt, endAt);
  const { data, error } = await admin
    .from("rivieracam_clip_jobs")
    .upsert(
      {
        dedupe_key: dedupeKey,
        assignment_id: row.assignmentId,
        club_id: row.clubId,
        court_id: row.courtId,
        camera_id: row.cameraId,
        start_at: startAt,
        end_at: endAt,
        status: "queued",
        expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dedupe_key" }
    )
    .select("id, status")
    .maybeSingle();
  if (error) throw error;
  return data;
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
    const atIso = atRaw
      ? new Date(atRaw).toISOString()
      : new Date().toISOString();

    const { data, error } = await admin.rpc("rivieracam_player_playback", {
      p_assignment_id: assignmentId,
      p_at: atIso,
    });
    if (error) {
      safeLogError("playback", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    if (data?.ok === true && data.storagePath) {
      const { data: signed, error: signErr } = await admin.storage
        .from("rivieracam-clips")
        .createSignedUrl(data.storagePath, SIGNED_URL_TTL_SEC);
      if (signErr || !signed?.signedUrl) {
        safeLogError("playback", signErr || new Error("sign_failed"));
        json(res, 503, { ok: false, error: "sign_failed" });
        return;
      }
      json(res, 200, {
        ok: true,
        playbackUrl: signed.signedUrl,
        cameraName: data.cameraName,
        angleLabel: data.angleLabel,
        courtName: data.courtName,
        offersLive: Boolean(data.offersLive),
        offersDvr: Boolean(data.offersDvr),
        timeZone: data.timeZone,
        sourceKind: data.sourceKind || "club_connector",
        status: "ready",
      });
      return;
    }

    if (data?.ok === true && data.playbackUrl) {
      json(res, 200, {
        ok: true,
        playbackUrl: data.playbackUrl,
        cameraName: data.cameraName,
        angleLabel: data.angleLabel,
        courtName: data.courtName,
        offersLive: Boolean(data.offersLive),
        offersDvr: Boolean(data.offersDvr),
        timeZone: data.timeZone,
        sourceKind: data.sourceKind || "https_playback",
        status: "ready",
      });
      return;
    }

    const errCode = data?.error || "not_available";

    if (errCode === "preparing") {
      json(res, 202, {
        ok: false,
        error: "preparing",
        status: "preparing",
        jobId: data.jobId,
        message: "Preparando video",
      });
      return;
    }

    if (errCode === "needs_job" || errCode === "no_playable_video") {
      // Check connector online for club_connector
      const clubId = data?.clubId;
      if (clubId) {
        const { data: cons } = await admin
          .from("rivieracam_connectors")
          .select("last_seen_at")
          .eq("club_id", clubId)
          .is("revoked_at", null);
        const cutoff = Date.now() - 2 * 60 * 1000;
        const online = (cons || []).some(
          (c) => c.last_seen_at && Date.parse(c.last_seen_at) >= cutoff
        );
        if (!online && data?.sourceRef) {
          json(res, 503, {
            ok: false,
            error: "connector_offline",
            status: "connector_offline",
            message: "Equipo del club desconectado",
          });
          return;
        }
      }

      const { startAt, endAt } = windowAround(atIso);
      try {
        const job = await enqueueJob(
          admin,
          {
            assignmentId,
            clubId: data.clubId,
            courtId: data.courtId,
            cameraId: data.cameraId,
          },
          startAt,
          endAt
        );
        json(res, 202, {
          ok: false,
          error: "searching",
          status: "searching",
          jobId: job?.id,
          message: "Buscando grabación",
          localFrom: utcToDeviceLocal(startAt, data.timeZone),
          localTo: utcToDeviceLocal(endAt, data.timeZone),
        });
        return;
      } catch (e) {
        safeLogError("playback_enqueue", e);
        json(res, 503, { ok: false, error: "enqueue_failed" });
        return;
      }
    }

    if (errCode === "pending_connector") {
      json(res, 404, {
        ok: false,
        error: "pending_connector",
        status: "pending",
      });
      return;
    }

    json(res, 404, {
      ok: false,
      error: errCode,
      status: "gap",
      message: "Sin grabación en este horario",
    });
  } catch (err) {
    safeLogError("playback", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
