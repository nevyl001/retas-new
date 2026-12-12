/**
 * POST /api/rivieracam/request
 * Acceso en un paso: Riviera ID + correo → sesión (sin OTP ni correo).
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const {
  json,
  readJsonBody,
  requireSameOrigin,
  clientIp,
  IDENTITY_MISMATCH_MESSAGE,
  RATE_LIMIT_MESSAGE,
  MIN_REJECT_MS,
  withMinDuration,
} = require("./_lib/http");
const { resolveOfficialIdentityMatch } = require("./_lib/identity");
const { checkRivieraCamRateLimit } = require("./_lib/rateLimit");
const {
  createLoginSession,
  buildSessionCookie,
} = require("./_lib/session");
const { loadRivieraCamHomeMemberPass } = require("./_lib/playerPass");
const {
  PUBLIC_UNAVAILABLE,
  logConfigCheck,
  logSafeReason,
  pepperMissingReason,
} = require("./_lib/safeLog");

const ROUTE = "request";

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

  const rivieraIdRaw = body.rivieraId ?? body.riviera_id ?? "";
  const emailRaw = body.email ?? "";
  const ip = clientIp(req);
  const started = Date.now();

  logConfigCheck(ROUTE);

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    logSafeReason(
      ROUTE,
      err && err.code === "CONFIG" ? pepperMissingReason(err) : "admin_client_error"
    );
    json(res, 503, { ok: false, error: PUBLIC_UNAVAILABLE });
    return;
  }

  let rate;
  try {
    rate = await checkRivieraCamRateLimit(admin, "issue", ip, rivieraIdRaw);
  } catch (err) {
    if (err && err.code === "CONFIG") {
      logSafeReason(ROUTE, pepperMissingReason(err));
      json(res, 503, { ok: false, error: PUBLIC_UNAVAILABLE });
      return;
    }
    logSafeReason(ROUTE, "rate_limit_rpc_error");
    json(res, 429, { ok: false, error: RATE_LIMIT_MESSAGE });
    return;
  }
  if (!rate.allowed) {
    json(res, 429, { ok: false, error: RATE_LIMIT_MESSAGE });
    return;
  }

  const result = await withMinDuration(started, MIN_REJECT_MS, async () => {
    const match = await resolveOfficialIdentityMatch(
      admin,
      rivieraIdRaw,
      emailRaw
    );

    if (!match.ok) {
      return {
        status: 400,
        body: { ok: false, error: IDENTITY_MISMATCH_MESSAGE },
      };
    }

    let session;
    try {
      session = await createLoginSession(admin, {
        jugadorId: match.jugadorId,
        displayName: match.displayName,
      });
    } catch (err) {
      if (err && err.code === "CONFIG") {
        logSafeReason(ROUTE, pepperMissingReason(err));
        return { status: 503, body: { ok: false, error: PUBLIC_UNAVAILABLE } };
      }
      throw err;
    }

    if (!session.ok) {
      logSafeReason(ROUTE, "rpc_error:create_login_session");
      return { status: 503, body: { ok: false, error: PUBLIC_UNAVAILABLE } };
    }

    const { playerPass, communityPlayers } =
      await loadRivieraCamHomeMemberPass(admin, match.jugadorId, {
        rivieraIdHint: match.rivieraId,
        displayNameHint: session.displayName,
      });

    return {
      status: 200,
      body: {
        ok: true,
        displayName: session.displayName,
        expiresAt: session.expiresAt,
        playerPass,
        communityPlayers,
      },
      session,
    };
  });

  if (result.session && result.session.ok) {
    const secure =
      String(req.headers["x-forwarded-proto"] || "").includes("https") ||
      process.env.NODE_ENV === "production";
    res.setHeader(
      "Set-Cookie",
      buildSessionCookie(result.session.token, result.session.expiresAt, {
        req,
        secure,
      })
    );
  }

  json(res, result.status, result.body);
};
