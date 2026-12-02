const { createClient } = require("@supabase/supabase-js");
const {
  getSupabaseUrl,
  getServiceRoleKey,
  assertServerOnlySecrets,
} = require("./env");

function createAdminClient() {
  assertServerOnlySecrets();
  const url = getSupabaseUrl();
  const key = getServiceRoleKey();
  if (!url || !key) {
    const err = new Error("supabase_admin_config_missing");
    err.code = "CONFIG";
    throw err;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

module.exports = { createAdminClient };
