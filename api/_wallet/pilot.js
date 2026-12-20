const { isProductionSupabaseRef } = require("../rivieracam/_lib/env");

function pilotReady(env = process.env) {
  const ref = env.WALLET_PILOT_PROJECT_REF || "";
  return (
    env.VERCEL_ENV !== "production" &&
    env.REACT_APP_RIVIERA_WALLET !== "true" &&
    /^[a-z0-9]{20}$/.test(ref) &&
    !isProductionSupabaseRef(ref) &&
    env.SUPABASE_URL === "https://" + ref + ".supabase.co" &&
    env.REACT_APP_SUPABASE_URL === env.SUPABASE_URL &&
    !!env.SUPABASE_SERVICE_ROLE_KEY
  );
}

function pilotEnabled() {
  return (
    process.env.WALLET_MODE === "pilot" ||
    !!process.env.WALLET_PILOT_PROJECT_REF ||
    !!process.env.WALLET_PILOT_IDS ||
    process.env.REACT_APP_RIVIERA_WALLET_PILOT === "true"
  );
}

function participants(env = process.env) {
  const ids = (env.WALLET_PILOT_IDS || "").split(",").map((v) => v.trim());
  return ids.every((v) => /^RIV-[0-9]{8}$/.test(v)) ? ids : [];
}
function admitted(id) {
  if (publicCard())
    return context.getStore()?.enabled === true && /^RIV-\d{8}$/.test(id);
  if (productionPilot()) return context.getStore()?.ids.includes(id) === true;
  return !pilotEnabled() || participants().includes(id);
}

function portraitAllowed(provider) {
  return (
    provider !== "google" ||
    !pilotEnabled() ||
    process.env.WALLET_PILOT_GOOGLE_PHOTOS === "true"
  );
}

module.exports = {
  participants,
  pilotEnabled,
  pilotReady,
  admitted,
  portraitAllowed,
};

// La lista de producción vive solo durante la solicitud. Nunca se reutiliza entre usuarios.
const { AsyncLocalStorage } = require("node:async_hooks");
const context = new AsyncLocalStorage();
const publicCard = (env = process.env) => env.RIVIERA_CARD_PUBLIC === "true";
const productionPilot = () =>
  process.env.RIVIERA_PRODUCTION_PILOT === "true" || publicCard();
module.exports.publicCard = publicCard;
function liveReady(env) {
  const url = "https://giswxhmjgjepoobdoljb.supabase.co";
  return (
    env.VERCEL_ENV === "production" &&
    (publicCard(env)
      ? env.WALLET_MODE === "on" &&
        env.REACT_APP_RIVIERA_WALLET === "true" &&
        env.REACT_APP_RIVIERA_WALLET_PILOT !== "true" &&
        env.RIVIERA_PRODUCTION_PILOT !== "true" &&
        env.RIVIERA_MASTER === "true" &&
        env.WALLET_OTP_EMAIL === "true" &&
        env.RIVIERA_PILOT_MAIL_KEY?.length === 64 &&
        env.SUPABASE_SERVICE_ROLE_KEY?.startsWith("sb_secret_") &&
        (env.RIVIERA_PAYMENTS !== "true" ||
          env.RIVIERA_CLIP_VERIFIED === "true")
      : env.WALLET_MODE === "pilot" &&
        env.REACT_APP_RIVIERA_WALLET !== "true" &&
        env.REACT_APP_RIVIERA_WALLET_PILOT === "true" &&
        env.RIVIERA_PAYMENTS !== "true") &&
    env.RIVIERA_MEMBERSHIPS === "true" &&
    env.WALLET_ORIGIN === "https://appriviera.rivieraopen.com" &&
    env.REACT_APP_SUPABASE_URL === url &&
    (!env.SUPABASE_URL || env.SUPABASE_URL === url) &&
    !!env.SUPABASE_SERVICE_ROLE_KEY &&
    !env.WALLET_PILOT_IDS &&
    !env.WALLET_PILOT_PROJECT_REF &&
    env.WALLET_LEGACY_PROVIDERS !== "true"
  );
}
module.exports.productionPilot = productionPilot;
module.exports.liveReady = liveReady;
module.exports.context = context;
