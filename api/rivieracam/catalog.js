/**
 * GET /api/rivieracam/catalog
 * Catálogo publicado para jugador con sesión Riviera Cam válida.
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

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("catalog", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const { data, error } = await admin.rpc(
      "rivieracam_player_published_catalog"
    );
    if (error) {
      safeLogError("catalog", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    const clubs = Array.isArray(data) ? data : [];
    // La vista del jugador solo necesita el catálogo publicado.
    json(res, 200, { ok: true, clubs, associationGap: null });
  } catch (err) {
    safeLogError("catalog", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
