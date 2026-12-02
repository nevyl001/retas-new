const COOKIE_NAME = "rivieracam_session";

function parseCookies(req) {
  const header = String(req.headers.cookie || "");
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isLoopbackHost(hostHeader) {
  const host = String(hostHeader || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (!host) return false;
  const hostname = host.replace(/:\d+$/, "");
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * RIVIERACAM_COOKIE_INSECURE=1 solo surte efecto en loopback.
 * En preview/producción se ignora siempre → cookie siempre Secure.
 */
function allowInsecureCookie(req) {
  if (String(process.env.RIVIERACAM_COOKIE_INSECURE || "") !== "1") {
    return false;
  }
  const host = String(
    (req && (req.headers["x-forwarded-host"] || req.headers.host)) || ""
  );
  return isLoopbackHost(host);
}

function shouldSetSecure(req, { secure } = {}) {
  if (secure === true) return true;
  if (secure === false && allowInsecureCookie(req)) return false;
  // Preview / prod: siempre Secure. Local loopback puede omitirlo.
  if (allowInsecureCookie(req)) return false;
  return true;
}

function buildSessionCookie(token, expiresAt, opts = {}) {
  const { req = null, nowMs = Date.now() } = opts;
  const maxAge = Math.max(
    0,
    Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000)
  );
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  // Sin atributo Domain (host-only).
  if (shouldSetSecure(req, opts)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function buildClearSessionCookie(opts = {}) {
  const { req = null } = opts;
  const parts = [
    `${COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (shouldSetSecure(req, opts)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function readSessionToken(req) {
  const cookies = parseCookies(req);
  return cookies[COOKIE_NAME] || null;
}

module.exports = {
  COOKIE_NAME,
  parseCookies,
  isLoopbackHost,
  allowInsecureCookie,
  shouldSetSecure,
  buildSessionCookie,
  buildClearSessionCookie,
  readSessionToken,
};
