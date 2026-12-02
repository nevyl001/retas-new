const { hashRateBucket } = require("./crypto");
const { normalizeRivieraIdInput } = require("./identity");
const { nowIso } = require("./clock");

const WINDOW_SECONDS = 900;

const LIMITS = {
  issue: { ip: 10, id: 5 },
  verify: { ip: 30, id: 10 },
};

/**
 * @param {'issue'|'verify'} kind
 * @param {string} ip
 * @param {string} rivieraIdRaw
 * @param {{ nowIso?: string }} [opts]
 */
async function checkRivieraCamRateLimit(admin, kind, ip, rivieraIdRaw, opts = {}) {
  const limits = LIMITS[kind] || LIMITS.issue;
  const normalized =
    normalizeRivieraIdInput(rivieraIdRaw) ||
    `invalid:${String(rivieraIdRaw || "").trim().toUpperCase().slice(0, 32) || "empty"}`;

  const ipBucket = hashRateBucket(`${kind}:ip`, String(ip || "unknown"));
  const idBucket = hashRateBucket(`${kind}:id`, normalized);

  const { data, error } = await admin.rpc("rivieracam_check_sliding_rate_limit", {
    p_ip_bucket_hmac: ipBucket,
    p_id_bucket_hmac: idBucket,
    p_ip_max: limits.ip,
    p_id_max: limits.id,
    p_window_seconds: WINDOW_SECONDS,
    p_now: opts.nowIso || nowIso(),
  });

  if (error || !data) {
    return { allowed: false, failedClosed: true, error: error?.message || null };
  }

  return { allowed: data.allowed === true, failedClosed: false };
}

module.exports = {
  WINDOW_SECONDS,
  LIMITS,
  checkRivieraCamRateLimit,
};
