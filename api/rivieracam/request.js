/**
 * POST /api/rivieracam/request
 * Solicita o reenvía un código de acceso Riviera Cam.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { getMailMode } = require("./_lib/env");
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
  randomOpaqueId,
  generateSixDigitCode,
  hashCodeForChallenge,
} = require("./_lib/crypto");
const { sendRivieraCamAccessCode } = require("./_lib/mail");
const { nowMs, nowIso } = require("./_lib/clock");

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_GAP_MS = 60 * 1000;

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

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    if (err && err.code === "CONFIG") {
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  let rate;
  try {
    rate = await checkRivieraCamRateLimit(admin, "issue", ip, rivieraIdRaw);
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

    const publicId = randomOpaqueId(18);
    let code;
    let codeHmac;
    try {
      code = generateSixDigitCode();
      codeHmac = hashCodeForChallenge(publicId, code);
    } catch (err) {
      if (err && err.code === "CONFIG") {
        return { status: 503, body: { ok: false, error: "service_unavailable" } };
      }
      throw err;
    }
    const expiresAt = new Date(nowMs() + CODE_TTL_MS).toISOString();
    const sentAt = nowIso();

    // Emisión atómica bajo advisory lock (invalidar previos + insertar).
    const { data: issued, error: issueError } = await admin.rpc(
      "rivieracam_issue_challenge",
      {
        p_public_id: publicId,
        p_jugador_id: match.jugadorId,
        p_riviera_id: match.rivieraId,
        p_code_hmac: codeHmac,
        p_expires_at: expiresAt,
        p_last_sent_at: sentAt,
        p_resend_gap_seconds: Math.floor(RESEND_GAP_MS / 1000),
        p_now: sentAt,
      }
    );

    if (issueError) {
      return { status: 503, body: { ok: false, error: "service_unavailable" } };
    }
    if (!issued || issued.ok !== true) {
      if (issued && issued.error === "resend_gap") {
        return {
          status: 429,
          body: { ok: false, error: RATE_LIMIT_MESSAGE },
        };
      }
      return { status: 503, body: { ok: false, error: "service_unavailable" } };
    }

    const mailMode = getMailMode();
    const sendResult = await sendRivieraCamAccessCode({
      mode: mailMode,
      to: match.email,
      displayName: match.displayName,
      code,
      testTransport: req.__rivieracamTestTransport || undefined,
    });

    // El código en claro deja de existir tras el envío (no se loguea).
    if (!sendResult.ok) {
      await admin
        .from("rivieracam_challenges")
        .update({ invalidated_at: nowIso() })
        .eq("public_id", publicId);
      return {
        status: 503,
        body: { ok: false, error: "No pudimos enviar el código. Inténtalo más tarde." },
      };
    }

    const response = {
      ok: true,
      challengeId: publicId,
      expiresAt,
    };
    if (mailMode === "simulated") {
      response.mailMode = "simulated";
      response.mailLabel = "Envío simulado de prueba";
    } else {
      response.mailMode = "real";
    }

    return { status: 200, body: response };
  });

  json(res, result.status, result.body);
};
