const { createAdminClient } = require("../_lib/supabaseAdmin");
const { json, readJsonBody } = require("../_lib/http");
const { loadConnectorFromRequest } = require("../_lib/connectorAuth");
const { safeLogError } = require("../_lib/safeLog");

const CLIP_TTL_DAYS = 7;

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    json(res, 405, { ok: false, error: "method_not_allowed" });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("connector/jobs-complete", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const connector = await loadConnectorFromRequest(admin, req);
    if (!connector) {
      json(res, 401, { ok: false, error: "unauthorized" });
      return;
    }
    const body = (await readJsonBody(req)) || {};
    const jobId = String(body.jobId || "").trim();
    if (!jobId) {
      json(res, 400, { ok: false, error: "job_required" });
      return;
    }

    const { data: job } = await admin
      .from("rivieracam_clip_jobs")
      .select("id, club_id, status")
      .eq("id", jobId)
      .maybeSingle();

    if (!job || String(job.club_id) !== String(connector.clubId)) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }

    if (body.ok === false) {
      await admin
        .from("rivieracam_clip_jobs")
        .update({
          status: "failed",
          error_code: String(body.errorCode || "failed").slice(0, 80),
          error_message: body.errorMessage
            ? String(body.errorMessage).slice(0, 500)
            : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", jobId);
      json(res, 200, { ok: true, status: "failed" });
      return;
    }

    const storagePath = String(body.storagePath || "").trim();
    if (!storagePath.startsWith(`${connector.clubId}/`)) {
      json(res, 400, { ok: false, error: "invalid_storage_path" });
      return;
    }

    const expiresAt = new Date(
      Date.now() + CLIP_TTL_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();
    const readyAt = new Date().toISOString();

    const { error: clipErr } = await admin.from("rivieracam_clips").upsert(
      {
        job_id: jobId,
        storage_path: storagePath,
        duration_ms:
          typeof body.durationMs === "number" ? body.durationMs : null,
        byte_size: typeof body.byteSize === "number" ? body.byteSize : null,
        sha256: body.sha256 ? String(body.sha256) : null,
        content_type: "video/mp4",
        ready_at: readyAt,
        expires_at: expiresAt,
      },
      { onConflict: "job_id" }
    );

    if (clipErr) {
      safeLogError("connector/jobs-complete", clipErr);
      json(res, 503, { ok: false, error: "clip_persist_failed" });
      return;
    }

    await admin
      .from("rivieracam_clip_jobs")
      .update({
        status: "ready",
        ready_at: readyAt,
        expires_at: expiresAt,
        connector_id: connector.id,
        error_code: null,
        error_message: null,
        updated_at: readyAt,
      })
      .eq("id", jobId);

    json(res, 200, { ok: true, status: "ready" });
  } catch (err) {
    safeLogError("connector/jobs-complete", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
