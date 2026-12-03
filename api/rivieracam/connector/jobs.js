const { createAdminClient } = require("../_lib/supabaseAdmin");
const { json } = require("../_lib/http");
const {
  loadConnectorFromRequest,
  parseSourceRef,
  utcToDeviceLocal,
} = require("../_lib/connectorAuth");
const { safeLogError } = require("../_lib/safeLog");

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

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("connector/jobs", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const connector = await loadConnectorFromRequest(admin, req);
    if (!connector) {
      json(res, 401, { ok: false, error: "unauthorized" });
      return;
    }

    const { data: jobs, error } = await admin
      .from("rivieracam_clip_jobs")
      .select(
        "id, assignment_id, club_id, court_id, camera_id, start_at, end_at, status"
      )
      .eq("club_id", connector.clubId)
      .in("status", ["queued", "uploading"])
      .order("created_at", { ascending: true })
      .limit(10);

    if (error) {
      safeLogError("connector/jobs", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    const rows = Array.isArray(jobs) ? jobs : [];
    const out = [];
    for (const j of rows) {
      const { data: cam } = await admin
        .from("rivieracam_cameras")
        .select("source_ref, source_kind")
        .eq("id", j.camera_id)
        .maybeSingle();
      const { data: court } = await admin
        .from("rivieracam_courts")
        .select("time_zone")
        .eq("id", j.court_id)
        .maybeSingle();
      const parsed = parseSourceRef(cam?.source_ref);
      const tz = court?.time_zone || "America/Mexico_City";
      out.push({
        id: j.id,
        assignmentId: j.assignment_id,
        startAt: j.start_at,
        endAt: j.end_at,
        sourceRef: cam?.source_ref || null,
        localFrom: utcToDeviceLocal(j.start_at, tz),
        localTo: utcToDeviceLocal(j.end_at, tz),
        channel: parsed.channel,
        recorderAlias: parsed.alias,
      });
    }

    json(res, 200, { ok: true, jobs: out });
  } catch (err) {
    safeLogError("connector/jobs", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
