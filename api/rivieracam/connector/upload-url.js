const { createAdminClient } = require("../_lib/supabaseAdmin");
const { json, readJsonBody } = require("../_lib/http");
const { loadConnectorFromRequest } = require("../_lib/connectorAuth");
const { safeLogError } = require("../_lib/safeLog");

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
    safeLogError("connector/upload-url", err);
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
      .select("id, club_id, status, connector_id")
      .eq("id", jobId)
      .maybeSingle();

    if (!job || String(job.club_id) !== String(connector.clubId)) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }
    if (!["claimed", "uploading"].includes(job.status)) {
      json(res, 409, { ok: false, error: "not_uploadable" });
      return;
    }
    if (job.connector_id && String(job.connector_id) !== String(connector.id)) {
      json(res, 403, { ok: false, error: "connector_mismatch" });
      return;
    }

    const storagePath = `${connector.clubId}/${jobId}.mp4`;
    const { data: signed, error } = await admin.storage
      .from("rivieracam-clips")
      .createSignedUploadUrl(storagePath);

    if (error || !signed?.signedUrl) {
      safeLogError("connector/upload-url", error || new Error("no_signed"));
      json(res, 503, { ok: false, error: "sign_failed" });
      return;
    }

    await admin
      .from("rivieracam_clip_jobs")
      .update({
        status: "uploading",
        connector_id: connector.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId);

    json(res, 200, {
      ok: true,
      uploadUrl: signed.signedUrl,
      storagePath,
      token: signed.token || null,
    });
  } catch (err) {
    safeLogError("connector/upload-url", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
