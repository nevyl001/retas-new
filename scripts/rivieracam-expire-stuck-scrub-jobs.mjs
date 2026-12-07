#!/usr/bin/env node
/**
 * Expira scrub_play failed permanentes atascados (p.ej. clip_too_long en bucle).
 *
 * Uso (dry-run por defecto):
 *   node scripts/rivieracam-expire-stuck-scrub-jobs.mjs
 * Ejecutar de verdad:
 *   node scripts/rivieracam-expire-stuck-scrub-jobs.mjs --confirm
 *
 * Requiere SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (o variables del proyecto).
 */
import { createClient } from "@supabase/supabase-js";

const CONFIRM = process.argv.includes("--confirm");
const PERMANENT = [
  "clip_too_long",
  "clip_too_short",
  "invalid_range",
  "no_recordings_in_window",
  "segment_missing",
  "no_segment",
  "outside_authorized_hours",
  "date_in_future",
  "channel_not_allowed",
];

const url = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "";

if (!url || !key) {
  console.error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY");
  process.exit(2);
}

const admin = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: rows, error } = await admin
  .from("rivieracam_clip_jobs")
  .select("id, status, error_code, origin, updated_at, dedupe_key")
  .eq("origin", "scrub_play")
  .eq("status", "failed")
  .in("error_code", PERMANENT)
  .order("updated_at", { ascending: false })
  .limit(500);

if (error) {
  console.error("Query failed:", error.message || error);
  process.exit(1);
}

const list = rows || [];
console.log(`Candidatos a expirar: ${list.length}`);
for (const r of list.slice(0, 20)) {
  console.log(
    `  ${r.id}  ${r.error_code}  updated=${r.updated_at}  key=${r.dedupe_key}`
  );
}
if (list.length > 20) console.log(`  … y ${list.length - 20} más`);

if (!CONFIRM) {
  console.log("\nDry-run. Para aplicar: --confirm");
  process.exit(0);
}

if (!list.length) {
  console.log("Nada que actualizar.");
  process.exit(0);
}

const ids = list.map((r) => r.id);
const { error: updErr } = await admin
  .from("rivieracam_clip_jobs")
  .update({
    status: "expired",
    error_code: "cleanup_stuck_scrub",
    error_message: "Expirado por limpieza de scrub permanente atascado",
    updated_at: new Date().toISOString(),
  })
  .in("id", ids);

if (updErr) {
  console.error("Update failed:", updErr.message || updErr);
  process.exit(1);
}
console.log(`Expirados: ${ids.length}`);
