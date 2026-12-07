/**
 * Señal de fast-poll para el conector.
 * Default: se DERIVA de los jobs ya leídos en op=jobs (sin escritura extra).
 * Legacy: RIVIERACAM_CLIP_FAST_POLL_META=true vuelve a armar meta en conectores.
 */
const FAST_POLL_WINDOW_MS = 120_000;

function isClipFastPollEnabled() {
  const raw = String(process.env.RIVIERACAM_CLIP_FAST_POLL ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
}

function isLegacyMetaArmEnabled() {
  const raw = String(process.env.RIVIERACAM_CLIP_FAST_POLL_META ?? "false")
    .trim()
    .toLowerCase();
  return raw === "true" || raw === "1";
}

function readFastPollUntilIso(meta) {
  if (!meta || typeof meta !== "object") return null;
  const raw = meta.fastPollUntil;
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  if (!Number.isFinite(ms) || ms <= Date.now()) return null;
  return new Date(ms).toISOString();
}

/**
 * A partir de filas de jobs ya cargadas (misma query de op=jobs):
 * si hay cola, fastPollUntil = now + window (o created_at + window, el mayor).
 */
function fastPollFromJobs(jobs, { windowMs = FAST_POLL_WINDOW_MS } = {}) {
  if (!isClipFastPollEnabled() || !Array.isArray(jobs) || jobs.length === 0) {
    return { fastPollUntil: null, hasPendingJobs: false };
  }
  const pending = jobs.filter((j) =>
    ["queued", "uploading", "claimed"].includes(String(j.status || ""))
  );
  if (!pending.length) {
    return { fastPollUntil: null, hasPendingJobs: false };
  }
  let untilMs = Date.now() + windowMs;
  for (const j of pending) {
    const created = Date.parse(String(j.created_at || ""));
    if (Number.isFinite(created)) {
      untilMs = Math.max(untilMs, created + windowMs);
    }
  }
  return {
    fastPollUntil: new Date(untilMs).toISOString(),
    hasPendingJobs: true,
  };
}

/**
 * Legacy: escribe meta.fastPollUntil en conectores (escrituras extra).
 * Default off — el flag vive en la existencia del job + respuesta de op=jobs.
 */
async function armFastPollUntil(admin, clubId, { windowMs = FAST_POLL_WINDOW_MS } = {}) {
  if (!isClipFastPollEnabled() || !isLegacyMetaArmEnabled() || !clubId) {
    return { armed: false, reason: "disabled_or_derive_only" };
  }
  const untilIso = new Date(Date.now() + windowMs).toISOString();
  const { data: rows, error } = await admin
    .from("rivieracam_connectors")
    .select("id, meta")
    .eq("club_id", clubId);
  if (error || !Array.isArray(rows) || rows.length === 0) {
    return { armed: false, reason: error ? "query_failed" : "no_connectors" };
  }
  let updated = 0;
  for (const row of rows) {
    const prev =
      row.meta && typeof row.meta === "object" ? { ...row.meta } : {};
    const prevMs = Date.parse(String(prev.fastPollUntil || ""));
    if (Number.isFinite(prevMs) && prevMs >= Date.parse(untilIso)) {
      continue;
    }
    prev.fastPollUntil = untilIso;
    const { error: upErr } = await admin
      .from("rivieracam_connectors")
      .update({ meta: prev, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (!upErr) updated += 1;
  }
  return { armed: updated > 0, untilIso, updated };
}

module.exports = {
  FAST_POLL_WINDOW_MS,
  isClipFastPollEnabled,
  isLegacyMetaArmEnabled,
  readFastPollUntilIso,
  fastPollFromJobs,
  armFastPollUntil,
};
