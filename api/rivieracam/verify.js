/**
 * POST /api/rivieracam/verify
 * Verifica el código y crea la sesión de jugador (cookie HttpOnly).
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const {
  json,
  readJsonBody,
  requireSameOrigin,
  clientIp,
  RATE_LIMIT_MESSAGE,
} = require("./_lib/http");
const { checkRivieraCamRateLimit } = require("./_lib/rateLimit");
const { hashCodeForChallenge } = require("./_lib/crypto");
const {
  createSessionForChallenge,
  buildSessionCookie,
} = require("./_lib/session");

const CODE_RE = /^[0-9]{6}$/;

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

  const body = await readJsonBody(req);
  if (!body) {
    json(res, 400, { ok: false, error: "invalid_json" });
    return;
  }

  const challengeId = String(body.challengeId || body.challenge_id || "").trim();
  const code = String(body.code || "").trim();
  const rivieraIdHint = String(body.rivieraId || body.riviera_id || "").trim();
  const ip = clientIp(req);

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  let rate;
  try {
    rate = await checkRivieraCamRateLimit(
      admin,
      "verify",
      ip,
      rivieraIdHint || challengeId
    );
  } catch (err) {
    if (err && err.code === "CONFIG") {
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
    json(res, 429, { ok: false, error: RATE_LIMIT_MESSAGE });
    return;
  }
  if (!rate.allowed) {
    json(res, 429, { ok: false, error: RATE_LIMIT_MESSAGE });
    return;
  }

  if (!challengeId || !CODE_RE.test(code)) {
    json(res, 400, {
      ok: false,
      error: "Código incorrecto o vencido. Solicita uno nuevo si es necesario.",
    });
    return;
  }

  let codeHmac;
  try {
    codeHmac = hashCodeForChallenge(challengeId, code);
  } catch (err) {
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  const { data: attempt, error: attemptError } = await admin.rpc(
    "rivieracam_attempt_challenge",
    {
      p_public_id: challengeId,
      p_code_hmac: codeHmac,
    }
  );

  if (attemptError || !attempt || attempt.ok !== true) {
    json(res, 400, {
      ok: false,
      error: "Código incorrecto o vencido. Solicita uno nuevo si es necesario.",
    });
    return;
  }

  const { data: player } = await admin
    .from("riviera_jugadores")
    .select("nombre")
    .eq("id", attempt.jugador_id)
    .maybeSingle();

  const displayName = String(player?.nombre || "").trim() || "Jugador";

  let session;
  try {
    session = await createSessionForChallenge(admin, {
      challengeId: attempt.challenge_id,
      displayName,
    });
  } catch (err) {
    if (err && err.code === "CONFIG") {
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
    throw err;
  }

  if (!session.ok) {
    json(res, 409, {
      ok: false,
      error: "Código incorrecto o vencido. Solicita uno nuevo si es necesario.",
    });
    return;
  }

  const secure =
    String(req.headers["x-forwarded-proto"] || "").includes("https") ||
    process.env.NODE_ENV === "production";

  res.setHeader(
    "Set-Cookie",
    buildSessionCookie(session.token, session.expiresAt, {
      req,
      secure,
    })
  );
  json(res, 200, {
    ok: true,
    displayName: session.displayName,
    expiresAt: session.expiresAt,
  });
};
