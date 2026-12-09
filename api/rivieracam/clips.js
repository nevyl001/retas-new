/**
 * POST /api/rivieracam/clips  { assignmentId, startAt, endAt, origin? }
 * GET  /api/rivieracam/clips?jobId=[&download=1]  estado y URL firmada al descargar
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json, readJsonBody } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const {
  MAX_CLIP_SEC,
  MAX_INFLIGHT_CLIPS_PER_PLAYER,
  SIGNED_URL_TTL_SEC,
  PLAYER_CLIP_ORIGINS,
  buildClipDedupeKey,
  hasCurrentPipelineVersion,
  isWatermarkedOrigin,
  clampMaxClipSec,
  validateClipRange,
  buildClipDownloadFilename,
} = require("./_lib/clipPolicy");
const { safeLogError } = require("./_lib/safeLog");
const { armFastPollUntil } = require("./_lib/fastPoll");

const CLIP_MAX_SEC_DEFAULT = clampMaxClipSec(
  process.env.RIVIERACAM_CLIP_MAX_SEC || MAX_CLIP_SEC
);
const INFLIGHT_STATUSES = ["queued", "claimed", "uploading"];
const RATE_LOOKBACK_MS = 30 * 60 * 1000;

function friendlyClipErrorMessage(errorCode, rawMessage) {
  switch (String(errorCode || "")) {
    case "watermark_logo_missing":
      return "No se pudo aplicar la marca de agua (falta el logo oficial).";
    case "stale_claim":
      return "El equipo del club se reinició durante la exportación. Intenta de nuevo.";
    case "no_recordings_in_window":
      return "No hay grabación disponible para ese intervalo.";
    case "nvr_unreachable":
    case "block_download_failed":
    case "range_download_failed":
      return "No se pudo conectar con la grabadora del club. Intenta de nuevo.";
    case "job_timeout":
      return "La exportación tardó demasiado. Intenta con un tramo más corto.";
    case "clip_too_long":
    case "clip_too_short":
    case "invalid_range":
    case "outside_authorized_hours":
      return rawMessage || "El intervalo elegido no es válido.";
    default:
      return "No se pudo exportar la jugada. Intenta de nuevo.";
  }
}

async function loadPublishedAssignment(admin, assignmentId) {
  const { data: asg } = await admin
    .from("rivieracam_camera_assignments")
    .select(
      "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(offers_dvr, offers_live), rivieracam_courts(name, time_zone)"
    )
    .eq("id", assignmentId)
    .maybeSingle();
  if (!asg || asg.valid_to || !asg.published) return null;
  return asg;
}

async function maxClipSecForClub(admin, clubId) {
  const { data } = await admin
    .from("rivieracam_clip_limits")
    .select("max_clip_sec")
    .eq("club_id", clubId)
    .maybeSingle();
  return clampMaxClipSec(data?.max_clip_sec || CLIP_MAX_SEC_DEFAULT);
}

async function countInFlightClipsForPlayer(admin, jugadorId, excludeJobId) {
  if (!jugadorId) return 0;
  const since = new Date(Date.now() - RATE_LOOKBACK_MS).toISOString();
  const { data: events, error } = await admin
    .from("rivieracam_assignment_audit")
    .select("meta")
    .eq("action", "player_clip_requested")
    .contains("meta", { jugadorId: String(jugadorId) })
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(60);
  if (error || !Array.isArray(events) || events.length === 0) return 0;

  const jobIds = Array.from(
    new Set(
      events
        .filter((e) => String(e?.meta?.jugadorId || "") === String(jugadorId))
        .map((e) => String(e?.meta?.jobId || "").trim())
        .filter((id) => id && id !== String(excludeJobId || ""))
    )
  );
  if (!jobIds.length) return 0;

  const { count } = await admin
    .from("rivieracam_clip_jobs")
    .select("id", { count: "exact", head: true })
    .in("id", jobIds)
    .in("status", INFLIGHT_STATUSES);
  return Number(count || 0);
}

async function recordPlayerClipRequest(admin, asg, jugadorId, jobId) {
  if (!jugadorId || !jobId) return;
  try {
    await admin.from("rivieracam_assignment_audit").insert({
      assignment_id: asg.id,
      camera_id: asg.camera_id,
      court_id: asg.court_id,
      club_id: asg.club_id,
      actor_admin_id: null,
      action: "player_clip_requested",
      meta: {
        jugadorId: String(jugadorId),
        jobId: String(jobId),
      },
    });
  } catch (err) {
    safeLogError("clips/audit", err);
  }
}

async function hasLiveClipArtifact(admin, jobId) {
  const { data: clip } = await admin
    .from("rivieracam_clips")
    .select("storage_path, duration_ms, expires_at")
    .eq("job_id", jobId)
    .maybeSingle();
  if (!clip || !clip.storage_path) return null;
  if (clip.expires_at && Date.parse(clip.expires_at) <= Date.now()) {
    return null;
  }
  return clip;
}

async function handleClipsRequest(req, res, deps = {}) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  let admin;
  try {
    admin = deps.admin || createAdminClient();
  } catch (err) {
    safeLogError("clips", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const loadSession = deps.loadValidSession || loadValidSession;
    const session = await loadSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    if (req.method === "GET") {
      const jobId = String(req.query?.jobId || "").trim();
      const wantsDownload = String(req.query?.download || "").trim() === "1";
      if (!jobId) {
        json(res, 400, { ok: false, error: "job_required" });
        return;
      }
      const { data: job } = await admin
        .from("rivieracam_clip_jobs")
        .select(
          "id, status, origin, dedupe_key, start_at, end_at, error_code, error_message, assignment_id"
        )
        .eq("id", jobId)
        .maybeSingle();
      if (!job) {
        json(res, 404, { ok: false, error: "not_found" });
        return;
      }
      const asg = await loadPublishedAssignment(admin, job.assignment_id);
      if (!asg) {
        json(res, 404, { ok: false, error: "not_published" });
        return;
      }

      // Nunca entregar un clip de descarga generado sin marca de agua / pipeline actual.
      if (
        isWatermarkedOrigin(job.origin) &&
        !hasCurrentPipelineVersion(job.dedupe_key, job.origin)
      ) {
        json(res, 200, {
          ok: true,
          status: "expired",
          jobStatus: "expired",
          jobId: job.id,
          message: "Este clip expiró; vuelve a exportarlo.",
        });
        return;
      }

      const timeZone =
        asg.rivieracam_courts?.time_zone || "America/Mexico_City";
      const fileName = buildClipDownloadFilename({
        courtName: asg.rivieracam_courts?.name,
        startAt: job.start_at,
        endAt: job.end_at,
        timeZone,
      });

      if (job.status !== "ready") {
        const uiStatus =
          job.status === "failed"
            ? "failed"
            : job.status === "expired"
              ? "expired"
              : "preparing";
        json(res, 200, {
          ok: true,
          status: uiStatus,
          jobStatus: job.status,
          jobId: job.id,
          fileName,
          startAt: job.start_at,
          endAt: job.end_at,
          errorCode: job.error_code,
          message:
            uiStatus === "failed"
              ? friendlyClipErrorMessage(job.error_code, job.error_message)
              : uiStatus === "expired"
                ? "Este clip expiró; vuelve a exportarlo."
                : null,
        });
        return;
      }

      const clip = await hasLiveClipArtifact(admin, jobId);
      if (!clip) {
        json(res, 200, {
          ok: true,
          status: "expired",
          jobStatus: "expired",
          jobId: job.id,
          fileName,
          message: "Este clip expiró; vuelve a exportarlo.",
        });
        return;
      }

      if (!wantsDownload) {
        json(res, 200, {
          ok: true,
          status: "ready",
          jobStatus: "ready",
          jobId: job.id,
          fileName,
          durationMs: clip.duration_ms,
          startAt: job.start_at,
          endAt: job.end_at,
        });
        return;
      }

      // Firmar URL únicamente al descargar. `download` fuerza
      // Content-Disposition: attachment para que iOS/Android bajen nativo
      // sin fetch()/Blob en el navegador.
      const attachmentName =
        String(fileName || "").trim() || "riviera-open-clip.mp4";
      const { data: signed, error } = await admin.storage
        .from("rivieracam-clips")
        .createSignedUrl(clip.storage_path, SIGNED_URL_TTL_SEC, {
          download: attachmentName,
        });
      if (error || !signed?.signedUrl) {
        safeLogError("clips/sign", error);
        json(res, 503, { ok: false, error: "sign_failed" });
        return;
      }
      json(res, 200, {
        ok: true,
        status: "ready",
        jobStatus: "ready",
        jobId: job.id,
        downloadUrl: signed.signedUrl,
        fileName,
        durationMs: clip.duration_ms,
        startAt: job.start_at,
        endAt: job.end_at,
      });
      return;
    }

    if (req.method !== "POST") {
      json(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    const body = deps.body ?? (await readJsonBody(req)) ?? {};
    const assignmentId = String(body.assignmentId || "").trim();
    const startAt = String(body.startAt || "").trim();
    const endAt = String(body.endAt || "").trim();
    const rawOrigin = String(body.origin || "history_mark").trim();
    if (!assignmentId || !startAt || !endAt) {
      json(res, 400, {
        ok: false,
        error: "assignment_and_range_required",
        message: "Selecciona inicio y fin de la jugada.",
      });
      return;
    }

    const asg = await loadPublishedAssignment(admin, assignmentId);
    if (!asg) {
      json(res, 404, { ok: false, error: "not_published" });
      return;
    }

    const timeZone =
      asg.rivieracam_courts?.time_zone || "America/Mexico_City";
    const maxSec = await maxClipSecForClub(admin, asg.club_id);
    const rangeCheck = validateClipRange({
      startAt,
      endAt,
      timeZone,
      maxClipSec: maxSec,
      now: deps.now || new Date(),
    });
    if (!rangeCheck.ok) {
      json(res, 400, {
        ok: false,
        error: rangeCheck.error,
        maxClipSec: rangeCheck.maxClipSec || maxSec,
        message: rangeCheck.message,
      });
      return;
    }

    // Nunca permitir que /api/rivieracam/clips cree un job scrub_play sin marca de agua.
    const safeOrigin = PLAYER_CLIP_ORIGINS.includes(rawOrigin)
      ? rawOrigin
      : "history_mark";
    const dedupeKey = buildClipDedupeKey(
      assignmentId,
      rangeCheck.startIso,
      rangeCheck.endIso,
      safeOrigin
    );
    const fileName = buildClipDownloadFilename({
      courtName: asg.rivieracam_courts?.name,
      startAt: rangeCheck.startIso,
      endAt: rangeCheck.endIso,
      timeZone,
    });

    // Reutilizar job ready vigente o ya en proceso sin resetearlo a queued.
    const { data: existing } = await admin
      .from("rivieracam_clip_jobs")
      .select("id, status, dedupe_key, origin, start_at, end_at, expires_at")
      .eq("dedupe_key", dedupeKey)
      .maybeSingle();

    if (
      existing &&
      existing.status === "ready" &&
      hasCurrentPipelineVersion(existing.dedupe_key, safeOrigin)
    ) {
      const clip = await hasLiveClipArtifact(admin, existing.id);
      if (clip) {
        json(res, 200, {
          ok: true,
          status: "ready",
          jobStatus: "ready",
          jobId: existing.id,
          fileName,
          durationMs: clip.duration_ms,
          maxClipSec: maxSec,
          reused: true,
        });
        return;
      }
    }

    if (existing && INFLIGHT_STATUSES.includes(existing.status)) {
      json(res, 200, {
        ok: true,
        status: "preparing",
        jobStatus: existing.status,
        jobId: existing.id,
        fileName,
        maxClipSec: maxSec,
        reused: true,
      });
      return;
    }

    // Límite de concurrencia por jugador: máx 3 clips en proceso simultáneos.
    const inFlight = await countInFlightClipsForPlayer(
      admin,
      session.jugadorId,
      existing?.id
    );
    if (inFlight >= MAX_INFLIGHT_CLIPS_PER_PLAYER) {
      json(res, 429, {
        ok: false,
        error: "clip_rate_limited",
        maxInFlight: MAX_INFLIGHT_CLIPS_PER_PLAYER,
        message: `Ya tienes ${MAX_INFLIGHT_CLIPS_PER_PLAYER} clips en proceso. Espera a que termine uno antes de exportar otro.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + 7 * 24 * 3600 * 1000
    ).toISOString();
    let job;
    let writeErr;

    if (existing?.id) {
      // Reintento explícito de un job failed o expired: re-encolar limpiamente.
      const resUpd = await admin
        .from("rivieracam_clip_jobs")
        .update({
          status: "queued",
          origin: safeOrigin,
          connector_id: null,
          claimed_at: null,
          ready_at: null,
          expires_at: expiresAt,
          updated_at: nowIso,
          error_code: null,
          error_message: null,
        })
        .eq("id", existing.id)
        .in("status", ["failed", "expired", "ready"])
        .select("id, status")
        .maybeSingle();
      job = resUpd.data;
      writeErr = resUpd.error;
    } else {
      const resIns = await admin
        .from("rivieracam_clip_jobs")
        .upsert(
          {
            dedupe_key: dedupeKey,
            assignment_id: assignmentId,
            club_id: asg.club_id,
            court_id: asg.court_id,
            camera_id: asg.camera_id,
            start_at: rangeCheck.startIso,
            end_at: rangeCheck.endIso,
            status: "queued",
            origin: safeOrigin,
            expires_at: expiresAt,
            updated_at: nowIso,
            error_code: null,
            error_message: null,
          },
          { onConflict: "dedupe_key", ignoreDuplicates: true }
        )
        .select("id, status")
        .maybeSingle();
      job = resIns.data;
      writeErr = resIns.error;
      if (!job && !writeErr) {
        // Carrera concurrente: recuperar la fila recién insertada sin resetearla.
        const { data: raced } = await admin
          .from("rivieracam_clip_jobs")
          .select("id, status")
          .eq("dedupe_key", dedupeKey)
          .maybeSingle();
        job = raced;
      }
    }

    if (writeErr || !job?.id) {
      safeLogError("clips/enqueue", writeErr || new Error("no_job_row"));
      json(res, 503, { ok: false, error: "enqueue_failed" });
      return;
    }

    await recordPlayerClipRequest(admin, asg, session.jugadorId, job.id);

    // Acelera el poll de jobs del conector ~120 s (sin Realtime ni long-poll).
    if (job.status === "queued" || job.status === "uploading") {
      try {
        await armFastPollUntil(admin, asg.club_id);
      } catch (e) {
        safeLogError("clips/fast_poll", e);
      }
    }

    json(res, 200, {
      ok: true,
      status: job.status === "ready" ? "ready" : "preparing",
      jobStatus: job.status,
      jobId: job.id,
      fileName,
      maxClipSec: maxSec,
    });
  } catch (err) {
    safeLogError("clips", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
}

module.exports = async function handler(req, res) {
  return handleClipsRequest(req, res);
};
module.exports.handleClipsRequest = handleClipsRequest;
module.exports.friendlyClipErrorMessage = friendlyClipErrorMessage;
module.exports.countInFlightClipsForPlayer = countInFlightClipsForPlayer;
