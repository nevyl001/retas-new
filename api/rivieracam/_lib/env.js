function getSupabaseUrl() {
  return String(
    process.env.SUPABASE_URL ||
      process.env.REACT_APP_SUPABASE_URL ||
      ""
  )
    .trim()
    .replace(/\/$/, "");
}

function getServiceRoleKey() {
  return String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
}

function assertServerOnlySecrets() {
  if (process.env.REACT_APP_SUPABASE_SERVICE_ROLE_KEY) {
    const err = new Error("service_role_must_not_use_react_app_prefix");
    err.code = "CONFIG";
    throw err;
  }
}

function isLocalSupabaseUrl(url) {
  try {
    const u = new URL(url);
    return (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname.endsWith(".supabase.internal")
    );
  } catch {
    return false;
  }
}

function isProductionSupabaseRef(url) {
  return String(url || "").includes("giswxhmjgjepoobdoljb");
}

function getMailMode() {
  const mode = String(process.env.RIVIERACAM_MAIL_MODE || "real")
    .trim()
    .toLowerCase();
  return mode === "simulated" ? "simulated" : "real";
}

function getPublicAppOrigin(req) {
  const envOrigin = String(process.env.PUBLIC_APP_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  if (envOrigin) return envOrigin;
  const proto = String(req.headers["x-forwarded-proto"] || "http")
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();
  if (host) return `${proto}://${host}`;
  return "http://localhost:3000";
}

module.exports = {
  getSupabaseUrl,
  getServiceRoleKey,
  assertServerOnlySecrets,
  isLocalSupabaseUrl,
  isProductionSupabaseRef,
  getMailMode,
  getPublicAppOrigin,
};
