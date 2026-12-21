// Only report key names. Never serialize environment values or identify players.
function missingConfiguration(env) {
  const required = [
    "WALLET_MODE",
    "WALLET_ORIGIN",
    "WALLET_SECRET_BASE64",
    "RIVIERA_PILOT_MAIL_KEY",
    "REACT_APP_SUPABASE_URL",
    "REACT_APP_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "REACT_APP_RIVIERA_WALLET",
    "REACT_APP_RIVIERA_MEMBERSHIPS",
    "REACT_APP_RIVIERA_RESTRICTED",
    "RIVIERA_CARD_PUBLIC",
    "RIVIERA_MEMBERSHIPS",
    "RIVIERA_MASTER",
    "WALLET_OTP_EMAIL",
    "WALLET_NETWORK_ENABLED",
    "RIVIERA_PAYMENTS",
    "RIVIERA_NOTICES",
    "GEOCODER_USER_AGENT",
  ];
  if (env.RIVIERA_PAYMENTS === "true") required.push("RIVIERA_CLIP_VERIFIED");
  return required.filter((key) => !env[key]?.trim());
}
function checkConfiguration(env) {
  if (env.VERCEL_ENV !== "production") return;
  const missing = missingConfiguration(env);
  if (missing.length)
    console.warn(
      "Riviera Card · configuración de Production incompleta",
      missing.join(", "),
    );
  return missing;
}
module.exports = { checkConfiguration, missingConfiguration };
