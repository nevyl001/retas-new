const { createHmac } = require("node:crypto");
const { check, data, equal, hash } = require("./core");

// Supabase queues only a short-lived signature. The signing key stays in Vault.
async function authorizeWorker(db, authorization, now = Date.now()) {
  const secret = process.env.WALLET_WORKER_SECRET;
  check(secret?.length >= 32, 401, "unauthorized");
  if (equal(authorization, "Bearer " + secret)) return;
  const match = /^Wallet (\d{10})\.([a-f0-9]{64})$/.exec(authorization || "");
  check(
    match && Math.abs(now / 1000 - Number(match[1])) <= 45,
    401,
    "unauthorized",
  );
  const signature = createHmac("sha256", secret)
    .update("riviera:worker:v1:" + match[1])
    .digest("hex");
  check(equal(match[2], signature), 401, "unauthorized");
  const result = await data(
    db.rpc("check_rate_limit", {
      p_bucket_key: "wallet:worker:" + hash(signature),
      p_max_requests: 1,
      p_window_seconds: 120,
    }),
  );
  check(result?.allowed === true, 429, "rate_limit");
}
module.exports = { authorizeWorker };
