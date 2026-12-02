/**
 * Logs de diagnóstico Riviera Cam: solo motivos/códigos, nunca secretos ni OTP.
 */

const PUBLIC_UNAVAILABLE =
  "No pudimos procesar tu solicitud. Intenta de nuevo en unos minutos.";

/** Variables de servidor requeridas para login directo (nombres únicamente). */
const REQUIRED_SERVER_ENV = [
  "SUPABASE_URL_OR_REACT_APP_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RIVIERACAM_SESSION_PEPPER",
  "RIVIERACAM_RATE_PEPPER",
];

function hasNonEmpty(name) {
  return Boolean(String(process.env[name] || "").trim());
}

/**
 * Lista solo NOMBRES de variables requeridas que faltan.
 * SUPABASE_URL cuenta si está SUPABASE_URL o el fallback REACT_APP_SUPABASE_URL.
 * CODE_PEPPER / Resend ya no son necesarios (sin OTP).
 */
function listMissingRequiredEnvNames() {
  const missing = [];
  if (!hasNonEmpty("SUPABASE_URL") && !hasNonEmpty("REACT_APP_SUPABASE_URL")) {
    missing.push("SUPABASE_URL");
  }
  if (!hasNonEmpty("SUPABASE_SERVICE_ROLE_KEY")) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY");
  }
  if (!hasNonEmpty("RIVIERACAM_SESSION_PEPPER")) {
    missing.push("RIVIERACAM_SESSION_PEPPER");
  }
  if (!hasNonEmpty("RIVIERACAM_RATE_PEPPER")) {
    missing.push("RIVIERACAM_RATE_PEPPER");
  }
  return missing;
}

function logConfigCheck(route) {
  const missing = listMissingRequiredEnvNames();
  if (missing.length === 0) {
    console.info(`[rivieracam] ${route} config_ok required_env_present`);
    return missing;
  }
  console.error(
    `[rivieracam] ${route} missing_env names=${missing.join(",")}`
  );
  return missing;
}

/**
 * @param {string} route
 * @param {string} reason p.ej. missing_env:CODE_PEPPER | rpc_error | mail_provider_error
 */
function logSafeReason(route, reason) {
  const safe = String(reason || "unknown")
    .replace(/[^\w:.-]/g, "_")
    .slice(0, 120);
  console.error(`[rivieracam] ${route} reason=${safe}`);
}

function pepperMissingReason(err) {
  const msg = String((err && err.message) || "");
  if (msg.includes("RIVIERACAM_CODE_PEPPER")) return "missing_env:CODE_PEPPER";
  if (msg.includes("RIVIERACAM_SESSION_PEPPER"))
    return "missing_env:SESSION_PEPPER";
  if (msg.includes("RIVIERACAM_RATE_PEPPER")) return "missing_env:RATE_PEPPER";
  if (msg.includes("service_role_must_not_use_react_app_prefix")) {
    return "missing_env:SERVICE_ROLE_PREFIX";
  }
  if (msg.includes("supabase_admin_config_missing")) {
    const missing = listMissingRequiredEnvNames();
    if (missing.includes("SUPABASE_SERVICE_ROLE_KEY")) {
      return "missing_env:SERVICE_ROLE_KEY";
    }
    if (missing.includes("SUPABASE_URL")) return "missing_env:SUPABASE_URL";
    return "missing_env:ADMIN_CLIENT";
  }
  return "missing_env:CONFIG";
}

module.exports = {
  PUBLIC_UNAVAILABLE,
  REQUIRED_SERVER_ENV,
  listMissingRequiredEnvNames,
  logConfigCheck,
  logSafeReason,
  pepperMissingReason,
};
