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
    safeLogError("connector/heartbeat", err);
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
    if (body.clubId && String(body.clubId) !== String(connector.clubId)) {
      json(res, 403, { ok: false, error: "club_mismatch" });
      return;
    }
    const meta =
      body.meta && typeof body.meta === "object" ? body.meta : {};

    const { error } = await admin
      .from("rivieracam_connectors")
      .update({
        last_seen_at: new Date().toISOString(),
        meta,
        updated_at: new Date().toISOString(),
      })
      .eq("id", connector.id);

    if (error) {
      safeLogError("connector/heartbeat", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    json(res, 200, {
      ok: true,
      connectorId: connector.id,
      clubId: connector.clubId,
    });
  } catch (err) {
    safeLogError("connector/heartbeat", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
