/**
 * Tokens firmados para Cloudflare Stream (requireSignedURLs=true).
 * URL: https://customer-<CODE>.cloudflarestream.com/<TOKEN>/manifest/video.m3u8
 *
 * Preferido (sin rate limit): CF_STREAM_SIGNING_KEY_ID + CF_STREAM_SIGNING_KEY_JWK
 *   (JWK JSON del dashboard / POST /stream/keys — campo "jwk").
 * Alternativa baja volumetría: CF_STREAM_ACCOUNT_ID + CF_STREAM_API_TOKEN
 *   → POST /accounts/.../stream/{uid}/token
 */
const crypto = require("crypto");

const DEFAULT_TTL_SEC = Number(process.env.CF_STREAM_TOKEN_TTL_SEC || 3600);

function getCustomerCode() {
  return String(process.env.CF_STREAM_CUSTOMER_CODE || "").trim();
}

function isCfLiveUid(id) {
  const s = String(id || "").trim();
  if (!s) return false;
  if (/^https?:\/\//i.test(s)) return false;
  if (s === "pilot_local_hls") return false;
  // UIDs Stream: hex/uuid-like, sin barras.
  return /^[a-zA-Z0-9_-]{16,128}$/.test(s);
}

function b64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function parseJwk() {
  const raw = String(process.env.CF_STREAM_SIGNING_KEY_JWK || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Firma RS256 local (recomendado para live).
 * @returns {string|null} token JWT
 */
function mintTokenWithSigningKey(videoUid, ttlSec = DEFAULT_TTL_SEC) {
  const kid = String(process.env.CF_STREAM_SIGNING_KEY_ID || "").trim();
  const jwk = parseJwk();
  if (!kid || !jwk) return null;

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid };
  const payload = {
    sub: String(videoUid),
    kid,
    exp: now + Math.max(60, Math.min(86400, ttlSec)),
    nbf: now - 10,
  };

  const encHeader = b64url(JSON.stringify(header));
  const encPayload = b64url(JSON.stringify(payload));
  const data = `${encHeader}.${encPayload}`;

  const keyObject = crypto.createPrivateKey({ key: jwk, format: "jwk" });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(data), keyObject);
  return `${data}.${b64url(sig)}`;
}

/**
 * Fallback: API /token de Cloudflare (rate-limited).
 */
async function mintTokenViaApi(videoUid, ttlSec = DEFAULT_TTL_SEC) {
  const accountId = String(process.env.CF_STREAM_ACCOUNT_ID || "").trim();
  const apiToken = String(process.env.CF_STREAM_API_TOKEN || "").trim();
  if (!accountId || !apiToken) return null;

  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(86400, ttlSec));
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/${encodeURIComponent(
      videoUid
    )}/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ exp }),
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!res.ok) return null;
  const body = await res.json();
  const token = body?.result?.token;
  return typeof token === "string" && token ? token : null;
}

async function mintStreamPlaybackToken(videoUid) {
  const local = mintTokenWithSigningKey(videoUid);
  if (local) return { token: local, via: "signing_key" };
  const api = await mintTokenViaApi(videoUid);
  if (api) return { token: api, via: "api_token" };
  return null;
}

/**
 * @returns {{ hlsUrl: string, unsignedHlsUrl: string, via: string } | null}
 */
async function buildSignedCloudflareHlsUrl(videoUid) {
  const code = getCustomerCode();
  if (!code || !isCfLiveUid(videoUid)) return null;

  const unsignedHlsUrl = `https://customer-${code}.cloudflarestream.com/${videoUid}/manifest/video.m3u8`;
  const minted = await mintStreamPlaybackToken(videoUid);
  if (!minted) {
    // Sin firma: devolver null para no filtrar URL pública cuando requireSignedURLs=true.
    // (Si el Live Input aún es público, el admin debe activar requireSignedURLs.)
    return null;
  }
  return {
    hlsUrl: `https://customer-${code}.cloudflarestream.com/${minted.token}/manifest/video.m3u8`,
    unsignedHlsUrl,
    via: minted.via,
  };
}

module.exports = {
  isCfLiveUid,
  getCustomerCode,
  mintTokenWithSigningKey,
  mintStreamPlaybackToken,
  buildSignedCloudflareHlsUrl,
  // test helpers
  b64url,
};
