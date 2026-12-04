/**
 * GET /api/rivieracam/playback?assignmentId=&at=
 * Ventana scrub ~90s (origin scrub_play) para buscar jugada sin exportar el partido.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const {
  clipDedupeKey,
  utcToDeviceLocal,
} = require("./_lib/connectorAuth");
const {
  isWithinAuthorizedHours,
} = require("./_lib/scheduleWindow");
const { safeLogError } = require("./_lib/safeLog");

const CLIP_WINDOW_SEC = 90;
const SIGNED_URL_TTL_SEC = 300;

function windowAround(atIso) {
  const t = Date.parse(atIso);
  const start = new Date(t);
  const end = new Date(t + CLIP_WINDOW_SEC * 1000);
  return { startAt: start.toISOString(), endAt: end.toISOString() };
}

async function enqueueJob(admin, row, startAt, endAt, origin) {
  const dedupeKey = clipDedupeKey(row.assignmentId, startAt, endAt);
  // No re-encolar ni resetear jobs listos / en curso para el mismo instante.
  const { data: existing } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, status, start_at, end_at")
    .eq("dedupe_key", dedupeKey)
    .maybeSingle();
  if (
    existing &&
    ["ready", "queued", "claimed", "uploading"].includes(existing.status)
  ) {
    return existing;
  }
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
        origin: origin || "scrub_play",
        expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        updated_at: new Date().toISOString(),
        error_code: null,
        error_message: null,
      },
      { onConflict: "dedupe_key" }
    )
    .select("id, status, start_at, end_at")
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

    const timeZone = data?.timeZone || "America/Mexico_City";
    if (!isWithinAuthorizedHours(atIso, timeZone)) {
      json(res, 404, {
        ok: false,
        error: "outside_authorized_hours",
        status: "gap",
        message: "Horario fuera de 07:00–23:00",
      });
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
      // Prefer job window times if available.
      let windowStartAt = null;
      let windowEndAt = null;
      const { data: clipRow } = await admin
        .from("rivieracam_clips")
        .select("job_id")
        .eq("storage_path", data.storagePath)
        .maybeSingle();
      if (clipRow?.job_id) {
        const { data: job } = await admin
          .from("rivieracam_clip_jobs")
          .select("start_at, end_at")
          .eq("id", clipRow.job_id)
          .maybeSingle();
        windowStartAt = job?.start_at || null;
        windowEndAt = job?.end_at || null;
      }
      json(res, 200, {
        ok: true,
        playbackUrl: signed.signedUrl,
        cameraName: data.cameraName,
        angleLabel: data.angleLabel,
        courtName: data.courtName,
        offersLive: Boolean(data.offersLive),
        offersDvr: Boolean(data.offersDvr),
        timeZone,
        sourceKind: data.sourceKind || "club_connector",
        status: "ready",
        windowStartAt,
        windowEndAt,
        windowSec: CLIP_WINDOW_SEC,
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
        timeZone,
        sourceKind: data.sourceKind || "https_playback",
        status: "ready",
        windowSec: CLIP_WINDOW_SEC,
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
        windowSec: CLIP_WINDOW_SEC,
      });
      return;
    }

    if (errCode === "needs_job" || errCode === "no_playable_video") {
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
          endAt,
          "scrub_play"
        );
        json(res, 202, {
          ok: false,
          error: "searching",
          status: "searching",
          jobId: job?.id,
          message: "Cargando tramo para reproducir…",
          localFrom: utcToDeviceLocal(startAt, timeZone),
          localTo: utcToDeviceLocal(endAt, timeZone),
          windowStartAt: startAt,
          windowEndAt: endAt,
          windowSec: CLIP_WINDOW_SEC,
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
