/**
 * POST /api/rivieracam/clips  { assignmentId, startAt, endAt, origin? }
 * GET  /api/rivieracam/clips?jobId=  estado + signed download
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json, readJsonBody } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { clipDedupeKey } = require("./_lib/connectorAuth");
const {
  rangeWithinAuthorizedHours,
} = require("./_lib/scheduleWindow");
const { safeLogError } = require("./_lib/safeLog");

const ALLOWED_ORIGINS = [
  "dvr",
  "live_mark",
  "admin_test",
  "scrub_play",
  "history_mark",
];

const CLIP_MAX_SEC_DEFAULT = Number(
  process.env.RIVIERACAM_CLIP_MAX_SEC || 120
);
const SIGNED_URL_TTL_SEC = 300;

async function loadPublishedAssignment(admin, assignmentId) {
  const { data: asg } = await admin
    .from("rivieracam_camera_assignments")
    .select(
      "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(offers_dvr, offers_live), rivieracam_courts(time_zone)"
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
  return data?.max_clip_sec || CLIP_MAX_SEC_DEFAULT;
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("clips", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    if (req.method === "GET") {
      const jobId = String(req.query?.jobId || "").trim();
      if (!jobId) {
        json(res, 400, { ok: false, error: "job_required" });
        return;
      }
      const { data: job } = await admin
        .from("rivieracam_clip_jobs")
        .select("id, status, start_at, end_at, error_code, error_message, assignment_id")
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

      if (job.status !== "ready") {
        json(res, 200, {
          ok: true,
          status: job.status === "failed" ? "failed" : "preparing",
          jobId: job.id,
          startAt: job.start_at,
          endAt: job.end_at,
          errorCode: job.error_code,
          message: job.error_message,
        });
        return;
      }

      const { data: clip } = await admin
        .from("rivieracam_clips")
        .select("storage_path, duration_ms, expires_at")
        .eq("job_id", jobId)
        .maybeSingle();
      if (!clip || (clip.expires_at && Date.parse(clip.expires_at) < Date.now())) {
        json(res, 200, {
          ok: true,
          status: "expired",
          jobId: job.id,
        });
        return;
      }
      const { data: signed, error } = await admin.storage
        .from("rivieracam-clips")
        .createSignedUrl(clip.storage_path, SIGNED_URL_TTL_SEC);
      if (error || !signed?.signedUrl) {
        safeLogError("clips/sign", error);
        json(res, 503, { ok: false, error: "sign_failed" });
        return;
      }
      json(res, 200, {
        ok: true,
        status: "ready",
        jobId: job.id,
        downloadUrl: signed.signedUrl,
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

    const body = (await readJsonBody(req)) || {};
    const assignmentId = String(body.assignmentId || "").trim();
    const startAt = String(body.startAt || "").trim();
    const endAt = String(body.endAt || "").trim();
    const origin = String(body.origin || "live_mark");
    if (!assignmentId || !startAt || !endAt) {
      json(res, 400, { ok: false, error: "assignment_and_range_required" });
      return;
    }
    const startMs = Date.parse(startAt);
    const endMs = Date.parse(endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      json(res, 400, { ok: false, error: "invalid_range" });
      return;
    }

    const asg = await loadPublishedAssignment(admin, assignmentId);
    if (!asg) {
      json(res, 404, { ok: false, error: "not_published" });
      return;
    }
    const timeZone =
      asg.rivieracam_courts?.time_zone || "America/Mexico_City";
    if (!rangeWithinAuthorizedHours(startAt, endAt, timeZone)) {
      json(res, 400, {
        ok: false,
        error: "outside_authorized_hours",
        message: "El intervalo debe estar entre 07:00 y 23:00",
      });
      return;
    }
    const maxSec = await maxClipSecForClub(admin, asg.club_id);
    const durSec = (endMs - startMs) / 1000;
    if (durSec > maxSec) {
      json(res, 400, {
        ok: false,
        error: "clip_too_long",
        maxClipSec: maxSec,
        message: `El clip no puede superar ${maxSec} s`,
      });
      return;
    }
    if (durSec < 2) {
      json(res, 400, { ok: false, error: "clip_too_short" });
      return;
    }

    const safeOrigin = ALLOWED_ORIGINS.includes(origin)
      ? origin
      : "history_mark";

    const dedupeKey = clipDedupeKey(assignmentId, startAt, endAt);
    const { data: job, error } = await admin
      .from("rivieracam_clip_jobs")
      .upsert(
        {
          dedupe_key: dedupeKey,
          assignment_id: assignmentId,
          club_id: asg.club_id,
          court_id: asg.court_id,
          camera_id: asg.camera_id,
          start_at: startAt,
          end_at: endAt,
          status: "queued",
          origin: safeOrigin,
          expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
          error_code: null,
          error_message: null,
        },
        { onConflict: "dedupe_key" }
      )
      .select("id, status")
      .maybeSingle();

    if (error) {
      safeLogError("clips/enqueue", error);
      json(res, 503, { ok: false, error: "enqueue_failed" });
      return;
    }

    json(res, 200, {
      ok: true,
      status: job.status === "ready" ? "ready" : "preparing",
      jobId: job.id,
      maxClipSec: maxSec,
    });
  } catch (err) {
    safeLogError("clips", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
