const {
  publicCard,
  pilotEnabled,
  pilotReady,
  productionPilot,
  liveReady,
  context,
} = require("./pilot");
const { createAdminClient } = require("../rivieracam/_lib/supabaseAdmin");
const { check, origin, data, mac, WalletError } = require("./core");

const publicSites = new Set([
  "https://www.rivieraopen.com",
  "https://rivieraopen.com",
]);
function publicStatus(req) {
  return (
    productionPilot() &&
    publicSites.has(req.headers.origin) &&
    !req.headers.cookie &&
    !req.headers.authorization &&
    req.method === "POST" &&
    req.body?.action === "status" &&
    typeof req.body.rivieraId === "string" &&
    /^RIV-\d{8}$/.test(req.body.rivieraId) &&
    Object.keys(req.body).length === 2
  );
}

function handler(run,passkit=false) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      check(
        ["on", "maintenance", "pilot"].includes(process.env.WALLET_MODE),
        404,
        "disabled",
      );
      if (productionPilot() || process.env.VERCEL_ENV === "production") {
        check(
          productionPilot() && liveReady(process.env),
          503,
          "pilot_configuration",
        );
        check(Number(req.headers["content-length"] || 0) <= (req.body?.admin === true && req.body.action === "privileges" && req.body.operation === "save" ? 140000 : 16384), 413);
        // La ficha nacional solo lee el indicador público de emisión, sin sesión ni credenciales.
        if (publicSites.has(req.headers.origin)) {
          const preflight =
            req.method === "OPTIONS" &&
            req.headers["access-control-request-method"] === "POST" &&
            req.headers["access-control-request-headers"]?.toLowerCase() ===
              "content-type";
          check(preflight || publicStatus(req), 403, "origin");
          res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
          res.setHeader("Vary", "Origin");
          if (preflight) {
            res.setHeader("Access-Control-Allow-Methods", "POST");
            res.setHeader("Access-Control-Allow-Headers", "Content-Type");
            return res.status(204).end();
          }
        }
        const worker=!passkit&&req.method==="POST"&&req.body?.action==="worker"
        if(!passkit&&!worker)browser(req);
        else check(!req.headers.origin,403,"origin");
        const db = createAdminClient();
        const state = await data(db.rpc("membership_pilot", { p_op: "read" }));
        const { action, operation, admin } = req.body || {};
        if(worker||passkit){
          check(publicCard()&&state?.enabled,404,"closed")
          return await context.run(state,()=>run(req,res,db))
        }
        // Antes de abrir el piloto comprobar el canal privado sin emitir OTP.
        if (
          !publicCard() &&
          !state?.enabled &&
          action === "status" &&
          req.body.checkTransport === true &&
          state?.ids?.includes(req.body.rivieraId)
        ) {
          await limit(db, req, "pilot_preflight", 3);
          await require("./otp").checkTransport();
        }
        const controls =
          admin === true &&
          [
            "pilot",
            "memberships",
            "list",
            "history",
            "lookup",
            "contacts",
          ].includes(action);
        const setup =
          action === "network" &&
          ["overview", "venue", "settings", "grant", "all"].includes(operation);
        check(
          state?.enabled || controls || setup || action === "logout",
          404,
          "closed",
        );
        return await context.run(state, () => run(req, res, db));
      }
      if (pilotEnabled())
        check(
          process.env.WALLET_MODE !== "on" && pilotReady(),
          503,
          "pilot_configuration",
        );
      check(Number(req.headers["content-length"] || 0) <= (req.body?.admin === true && req.body.action === "privileges" && req.body.operation === "save" ? 140000 : 16384), 413);
      return await run(req, res, createAdminClient());
    } catch (error) {
      const known = error instanceof WalletError;
      return res
        .status(known ? error.status : 503)
        .json({
          ...(known && error.message === "duplicate" ? error.retry : {}),
          error: known ? error.message : "unavailable",
          ...(known && error.message === "outside" && req.body?.action === "geo"
            ? { nearest: error.nearest } : {}),
        });
    }
  };
}
async function limit(db, req, scope, max) {
  const ip =
    req.headers["x-vercel-forwarded-for"] ||
    req.socket?.remoteAddress ||
    "unknown";
  const result = await data(
    db.rpc("check_rate_limit", {
      p_bucket_key: "wallet:" + mac(scope, String(ip)),
      p_max_requests: max,
      p_window_seconds: 60,
    }),
  );
  check(result?.allowed === true, 429, "rate_limit");
}
function browser(req) {
  check(req.method === "POST", 405);
  check(req.headers.origin === origin() || publicStatus(req), 403, "origin");
  check(req.headers["content-type"]?.split(";")[0] === "application/json", 415);
}
function sendPass(res, buffer) {
  res.setHeader("Content-Type", "application/vnd.apple.pkpass");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="RivieraID.pkpass"',
  );
  return res.status(200).end(buffer);
}
module.exports = { handler, limit, browser, sendPass };
