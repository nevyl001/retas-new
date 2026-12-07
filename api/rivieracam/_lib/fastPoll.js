/**
 * Señala al conector que hay demanda de clip: meta.fastPollUntil = now + window.
 * Una escritura por conector del club al crear el job (no por tick).
 */
const FAST_POLL_WINDOW_MS = 120_000;

function isClipFastPollEnabled() {
  const raw = String(process.env.RIVIERACAM_CLIP_FAST_POLL ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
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
 * Extiende fastPollUntil en todos los conectores del club.
 * No-op si el flag está off.
 */
async function armFastPollUntil(admin, clubId, { windowMs = FAST_POLL_WINDOW_MS } = {}) {
  if (!isClipFastPollEnabled() || !clubId) {
    return { armed: false, reason: "disabled_or_no_club" };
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
    // No acortar una ventana ya más lejana.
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
  readFastPollUntilIso,
  armFastPollUntil,
};
