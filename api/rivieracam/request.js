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
  } catch {
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  const rate = await checkRivieraCamRateLimit(admin, "issue", ip, rivieraIdRaw);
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

    // Reenvío: mínimo 60s desde el último envío activo del mismo Riviera ID.
    const { data: recent } = await admin
      .from("rivieracam_challenges")
      .select("id, last_sent_at, public_id")
      .eq("riviera_id", match.rivieraId)
      .is("invalidated_at", null)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (recent?.last_sent_at) {
      const elapsed = Date.now() - new Date(recent.last_sent_at).getTime();
      if (elapsed < RESEND_GAP_MS) {
        return {
          status: 429,
          body: { ok: false, error: RATE_LIMIT_MESSAGE },
        };
      }
    }

    // Invalidar desafíos previos activos.
    await admin
      .from("rivieracam_challenges")
      .update({ invalidated_at: new Date().toISOString() })
      .eq("riviera_id", match.rivieraId)
      .is("invalidated_at", null)
      .is("consumed_at", null);

    const publicId = randomOpaqueId(18);
    const code = generateSixDigitCode();
    const codeHmac = hashCodeForChallenge(publicId, code);
    const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();

    const { error: insertError } = await admin.from("rivieracam_challenges").insert({
      public_id: publicId,
      jugador_id: match.jugadorId,
      riviera_id: match.rivieraId,
      code_hmac: codeHmac,
      expires_at: expiresAt,
      last_sent_at: new Date().toISOString(),
    });

    if (insertError) {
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
        .update({ invalidated_at: new Date().toISOString() })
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
