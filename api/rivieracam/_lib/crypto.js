const crypto = require("crypto");

function requirePepper(name) {
  const value = String(process.env[name] || "").trim();
  if (!value || value.length < 16) {
    const err = new Error(`${name}_missing`);
    err.code = "CONFIG";
    throw err;
  }
  return value;
}

function hmacHex(pepper, ...parts) {
  const h = crypto.createHmac("sha256", pepper);
  for (const part of parts) {
    h.update(String(part));
    h.update("|");
  }
  return h.digest("hex");
}

function timingSafeEqualHex(a, b) {
  const aa = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function randomOpaqueId(bytes = 24) {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** Código de exactamente 6 dígitos, incluidos ceros iniciales. */
function generateSixDigitCode() {
  // 000000–999999 uniforme
  const n = crypto.randomInt(0, 1000000);
  return String(n).padStart(6, "0");
}

function hashCodeForChallenge(challengePublicId, code) {
  const pepper = requirePepper("RIVIERACAM_CODE_PEPPER");
  return hmacHex(pepper, challengePublicId, code);
}

function hashSessionToken(token) {
  const pepper = requirePepper("RIVIERACAM_SESSION_PEPPER");
  return hmacHex(pepper, token);
}

function hashRateBucket(kind, value) {
  const pepper = requirePepper("RIVIERACAM_RATE_PEPPER");
  return hmacHex(pepper, kind, value);
}

module.exports = {
  requirePepper,
  hmacHex,
  timingSafeEqualHex,
  randomOpaqueId,
  generateSixDigitCode,
  hashCodeForChallenge,
  hashSessionToken,
  hashRateBucket,
};
