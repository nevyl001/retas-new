/**
 * POST /api/rivieracam/verify
 * OTP retirado del flujo Riviera Cam (etapa 1 simplificada).
 */
const { json, requireSameOrigin } = require("./_lib/http");
const { PUBLIC_UNAVAILABLE, logSafeReason } = require("./_lib/safeLog");

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (!requireSameOrigin(req, res)) return;
  logSafeReason("verify", "otp_flow_removed");
  json(res, 410, { ok: false, error: PUBLIC_UNAVAILABLE });
};
