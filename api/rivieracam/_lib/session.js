const { hashSessionToken, randomOpaqueId } = require("./crypto");
const {
  buildSessionCookie,
  buildClearSessionCookie,
  readSessionToken,
} = require("./cookies");
const { nowMs } = require("./clock");

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

async function loadValidSession(admin, req) {
  const token = readSessionToken(req);
  if (!token) return null;
  const tokenHmac = hashSessionToken(token);
  const { data, error } = await admin
    .from("rivieracam_sessions")
    .select("id, jugador_id, display_name, expires_at, revoked_at")
    .eq("token_hmac", tokenHmac)
    .maybeSingle();

  if (error || !data) return null;
  if (data.revoked_at) return null;
  if (new Date(data.expires_at).getTime() <= nowMs()) return null;

  return {
    sessionId: data.id,
    jugadorId: data.jugador_id,
    displayName: data.display_name,
    expiresAt: data.expires_at,
    token,
  };
}

function hashTokenOrThrow(token) {
  try {
    return hashSessionToken(token);
  } catch (err) {
    if (err && err.code === "CONFIG") throw err;
    const wrapped = new Error("session_hash_failed");
    wrapped.code = "CONFIG";
    throw wrapped;
  }
}

/** Sesión tras match Riviera ID + correo (sin OTP / sin challenge). */
async function createLoginSession(admin, {
  jugadorId,
  displayName,
  now = nowMs(),
}) {
  const token = randomOpaqueId(32);
  const tokenHmac = hashTokenOrThrow(token);
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();

  const { data, error } = await admin.rpc("rivieracam_create_login_session", {
    p_jugador_id: jugadorId,
    p_token_hmac: tokenHmac,
    p_display_name: displayName,
    p_expires_at: expiresAt,
  });

  if (error || !data || data.ok !== true) {
    return { ok: false, reason: data?.error || data?.reason || "create_failed" };
  }

  return {
    ok: true,
    token,
    expiresAt: data.expires_at || expiresAt,
    displayName: data.display_name || displayName,
    jugadorId: data.jugador_id || jugadorId,
  };
}

/** @deprecated OTP retirado; se conserva por compatibilidad de migraciones antiguas. */
async function createSessionForChallenge(admin, {
  challengeId,
  displayName,
  now = nowMs(),
}) {
  const token = randomOpaqueId(32);
  const tokenHmac = hashTokenOrThrow(token);
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();

  const { data, error } = await admin.rpc("rivieracam_create_session", {
    p_challenge_id: challengeId,
    p_token_hmac: tokenHmac,
    p_display_name: displayName,
    p_expires_at: expiresAt,
  });

  if (error || !data || data.ok !== true) {
    return { ok: false, reason: data?.reason || "create_failed" };
  }

  return {
    ok: true,
    token,
    expiresAt: data.expires_at || expiresAt,
    displayName: data.display_name || displayName,
    jugadorId: data.jugador_id,
    reused: data.reused === true,
  };
}

async function revokeSession(admin, req) {
  const token = readSessionToken(req);
  if (!token) return { revoked: false };
  const tokenHmac = hashSessionToken(token);
  await admin
    .from("rivieracam_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hmac", tokenHmac)
    .is("revoked_at", null);
  return { revoked: true };
}

module.exports = {
  SESSION_TTL_MS,
  loadValidSession,
  createLoginSession,
  createSessionForChallenge,
  revokeSession,
  buildSessionCookie,
  buildClearSessionCookie,
};
