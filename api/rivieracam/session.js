/**
 * GET /api/rivieracam/session
 * Devuelve la sesión vigente (nombre) o indica que no hay sesión.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { loadRivieraCamHomeMemberPass } = require("./_lib/playerPass");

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
  } catch {
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 200, { ok: true, authenticated: false });
      return;
    }
    const { playerPass, communityPlayers } =
      await loadRivieraCamHomeMemberPass(admin, session.jugadorId, {
        displayNameHint: session.displayName,
      });
    json(res, 200, {
      ok: true,
      authenticated: true,
      displayName: session.displayName,
      expiresAt: session.expiresAt,
      playerPass,
      communityPlayers,
    });
  } catch {
    json(res, 200, { ok: true, authenticated: false });
  }
};
