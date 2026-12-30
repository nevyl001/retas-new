const ALLOWED_ORIGINS = [
  "https://appriviera.rivieraopen.com",
  "https://www.rivieraopen.com",
  "https://rivieraopen.com",
  "https://retas-new.vercel.app",
];

const VERCEL_PREVIEW =
  /^https:\/\/(retas-new|riviera-padel)-[a-z0-9-]+\.vercel\.app$/i;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (VERCEL_PREVIEW.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

function json(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(payload);
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function requireSameOrigin(req, res) {
  const origin = req.headers.origin || "";
  if (origin) {
    if (isAllowedOrigin(origin)) return true;
    json(res, 403, { ok: false, error: "origin_rejected" });
    return false;
  }

  // Sin Origin: solo Referer permitido (misma allowlist). No confiar en Host solo
  // para mutaciones, salvo loopback local sin Referer (vercel dev / pruebas).
  const referer = req.headers.referer || "";
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (isAllowedOrigin(refOrigin)) return true;
    } catch {
      /* ignore */
    }
    json(res, 403, { ok: false, error: "origin_rejected" });
    return false;
  }

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const hostname = host.replace(/:\d+$/, "");
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return true;
  }

  json(res, 403, { ok: false, error: "origin_rejected" });
  return false;
}

/**
 * IP confiable:
 * - En Vercel: solo `x-vercel-forwarded-for` (la plataforma lo fija).
 * - `x-forwarded-for` / `x-real-ip` del cliente NO sustituyen esa IP.
 * - Local / tests: socket, o `x-vercel-forwarded-for` para simular Vercel.
 */
function clientIp(req) {
  const vercelFwd = String(req.headers["x-vercel-forwarded-for"] || "")
    .split(",")[0]
    .trim();

  const onVercel =
    String(process.env.VERCEL || "") === "1" ||
    Boolean(process.env.VERCEL_ENV);

  if (onVercel) {
    return vercelFwd || "unknown";
  }

  // Fuera de Vercel: aceptar x-vercel-forwarded-for solo como inyección de prueba
  // (no x-forwarded-for / x-real-ip, que el cliente puede falsificar).
  if (vercelFwd) return vercelFwd;

  return String(req.socket?.remoteAddress || "unknown");
}

const IDENTITY_MISMATCH_MESSAGE =
  "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro";

const RATE_LIMIT_MESSAGE =
  "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";

const MIN_REJECT_MS = 450;

async function withMinDuration(startedAt, minMs, fn) {
  try {
    return await fn();
  } finally {
    const elapsed = Date.now() - startedAt;
    if (elapsed < minMs) {
      await new Promise((r) => setTimeout(r, minMs - elapsed));
    }
  }
}

module.exports = {
  json,
  readJsonBody,
  requireSameOrigin,
  clientIp,
  IDENTITY_MISMATCH_MESSAGE,
  RATE_LIMIT_MESSAGE,
  MIN_REJECT_MS,
  withMinDuration,
  isAllowedOrigin,
};
