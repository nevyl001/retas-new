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
    safeLogError("connector/jobs-claim", err);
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
    if (!["queued", "uploading"].includes(job.status)) {
      json(res, 409, { ok: false, error: "not_claimable" });
      return;
    }

    const { error } = await admin
      .from("rivieracam_clip_jobs")
      .update({
        status: "claimed",
        connector_id: connector.id,
        claimed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        error_code: null,
        error_message: null,
      })
      .eq("id", jobId)
      .eq("club_id", connector.clubId);

    if (error) {
      safeLogError("connector/jobs-claim", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    json(res, 200, { ok: true, jobId });
  } catch (err) {
    safeLogError("connector/jobs-claim", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
