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

function buildSessionCookie(token, expiresAt, { secure } = {}) {
  const maxAge = Math.max(
    0,
    Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
  );
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  // Sin atributo Domain (host-only).
  if (secure !== false) {
    // En local http se puede omitir Secure para poder probar.
    const forceInsecure = String(process.env.RIVIERACAM_COOKIE_INSECURE || "") === "1";
    if (!forceInsecure) parts.push("Secure");
  }
  return parts.join("; ");
}

function buildClearSessionCookie({ secure } = {}) {
  const parts = [
    `${COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  const forceInsecure = String(process.env.RIVIERACAM_COOKIE_INSECURE || "") === "1";
  if (secure !== false && !forceInsecure) parts.push("Secure");
  return parts.join("; ");
}

function readSessionToken(req) {
  const cookies = parseCookies(req);
  return cookies[COOKIE_NAME] || null;
}

module.exports = {
  COOKIE_NAME,
  parseCookies,
  buildSessionCookie,
  buildClearSessionCookie,
  readSessionToken,
};
