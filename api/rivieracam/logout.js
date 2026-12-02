/**
 * POST /api/rivieracam/logout
 * Revoca la sesión en servidor y elimina la cookie.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json, requireSameOrigin } = require("./_lib/http");
const { revokeSession, buildClearSessionCookie } = require("./_lib/session");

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
  if (!requireSameOrigin(req, res)) return;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    // Aun sin admin, limpiar cookie localmente.
    res.setHeader("Set-Cookie", buildClearSessionCookie({ secure: false }));
    json(res, 200, { ok: true });
    return;
  }

  try {
    await revokeSession(admin, req);
  } catch {
    /* ignore */
  }

  const secure =
    String(req.headers["x-forwarded-proto"] || "").includes("https") ||
    process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", buildClearSessionCookie({ secure }));
  json(res, 200, { ok: true });
};
