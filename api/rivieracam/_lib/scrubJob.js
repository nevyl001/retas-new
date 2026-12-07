/**
 * Encolado y reintentos de jobs scrub_play.
 * Evita re-upsert de fallos permanentes (clip_too_long, rango inválido, etc.).
 *
 * Flags:
 * - RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT (default true)
 * - RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES (default 2)
 */
const { buildClipDedupeKey } = require("./clipPolicy");
const { safeLogError } = require("./safeLog");

const PERMANENT_CLIP_ERROR_CODES = new Set([
  "clip_too_long",
  "clip_too_short",
  "invalid_range",
  "no_recordings_in_window",
  "segment_missing",
  "no_segment",
  "outside_authorized_hours",
  "date_in_future",
  "channel_not_allowed",
]);

const TRANSIENT_CLIP_ERROR_CODES = new Set([
  "nvr_unreachable",
  "job_timeout",
  "extract_failed",
  "upload_url_failed",
  "upload_put_failed",
  "complete_failed",
  "block_download_failed",
  "vod_search_failed",
  "range_download_failed",
]);

function envFlagTrue(name, defaultTrue = true) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return defaultTrue;
  const v = String(raw).trim().toLowerCase();
  return v !== "false" && v !== "0" && v !== "off";
}

function maxTransientRetries() {
  const raw = Number(process.env.RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES || 2);
  if (!Number.isFinite(raw) || raw < 0) return 2;
  return Math.min(5, Math.floor(raw));
}

function isPermanentClipJobError(code) {
  const c = String(code || "").trim();
  if (!c) return false;
  return PERMANENT_CLIP_ERROR_CODES.has(c);
}

function isTransientClipJobError(code) {
  const c = String(code || "").trim();
  if (!c) return true; // desconocido → permitir reintento acotado
  if (PERMANENT_CLIP_ERROR_CODES.has(c)) return false;
  if (TRANSIENT_CLIP_ERROR_CODES.has(c)) return true;
  return true;
}

function permanentFailureMessage(code) {
  switch (String(code || "")) {
    case "clip_too_long":
      return "Ese tramo supera el máximo permitido. Acorta el rango e inténtalo de nuevo.";
    case "clip_too_short":
      return "El tramo es demasiado corto.";
    case "invalid_range":
      return "Rango de inicio/fin inválido.";
    case "no_recordings_in_window":
    case "segment_missing":
    case "no_segment":
      return "No hay grabación en ese horario.";
    case "outside_authorized_hours":
      return "Fuera del horario autorizado de grabación.";
    case "date_in_future":
      return "No se pueden pedir tramos futuros.";
    case "channel_not_allowed":
      return "Canal no disponible en este conector.";
    default:
      return "No se pudo preparar el tramo (error permanente).";
  }
}

/**
 * @param {object} admin supabase admin client
 * @param {object} row { assignmentId, clubId, courtId, cameraId }
 * @param {string} startAt ISO
 * @param {string} endAt ISO
 */
async function enqueueScrubJob(admin, row, startAt, endAt) {
  const dedupeKey = buildClipDedupeKey(
    row.assignmentId,
    startAt,
    endAt,
    "scrub_play"
  );
  const { data: existing } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, status, start_at, end_at, error_code, error_message, retry_count")
    .eq("dedupe_key", dedupeKey)
    .maybeSingle();

  if (
    existing &&
    ["ready", "queued", "claimed", "uploading"].includes(existing.status)
  ) {
    return existing;
  }

  const noRequeuePermanent = envFlagTrue(
    "RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT",
    true
  );
  if (
    existing &&
    existing.status === "failed" &&
    noRequeuePermanent &&
    isPermanentClipJobError(existing.error_code)
  ) {
    return existing;
  }

  const retries = maxTransientRetries();
  const prevRetries = Number(existing?.retry_count || 0);
  if (
    existing &&
    existing.status === "failed" &&
    isTransientClipJobError(existing.error_code)
  ) {
    if (prevRetries >= retries) {
      // Agotó reintentos transitorios: no re-encolar.
      return existing;
    }
  }

  // Cancelar solo scrubs queued que NO se solapan con la nueva ventana.
  try {
    const { data: queued } = await admin
      .from("rivieracam_clip_jobs")
      .select("id, dedupe_key, start_at, end_at")
      .eq("assignment_id", row.assignmentId)
      .eq("origin", "scrub_play")
      .eq("status", "queued")
      .neq("dedupe_key", dedupeKey)
      .limit(20);
    const startMs = Date.parse(startAt);
    const endMs = Date.parse(endAt);
    const toExpire = (queued || [])
      .filter((j) => {
        const js = Date.parse(j.start_at);
        const je = Date.parse(j.end_at);
        if (!Number.isFinite(js) || !Number.isFinite(je)) return true;
        const overlaps = js < endMs && je > startMs;
        return !overlaps;
      })
      .map((j) => j.id);
    if (toExpire.length) {
      await admin
        .from("rivieracam_clip_jobs")
        .update({
          status: "expired",
          error_code: "superseded_scrub",
          error_message: "Reemplazado por otra búsqueda más reciente",
          updated_at: new Date().toISOString(),
        })
        .in("id", toExpire);
    }
  } catch (err) {
    safeLogError("playback_supersede", err);
  }

  const nextRetry =
    existing && existing.status === "failed"
      ? prevRetries + 1
      : existing
        ? Number(existing.retry_count || 0)
        : 0;

  const { data, error } = await admin
    .from("rivieracam_clip_jobs")
    .upsert(
      {
        dedupe_key: dedupeKey,
        assignment_id: row.assignmentId,
        club_id: row.clubId,
        court_id: row.courtId,
        camera_id: row.cameraId,
        start_at: startAt,
        end_at: endAt,
        status: "queued",
        origin: "scrub_play",
        connector_id: null,
        claimed_at: null,
        ready_at: null,
        expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        updated_at: new Date().toISOString(),
        error_code: null,
        error_message: null,
        retry_count: nextRetry,
      },
      { onConflict: "dedupe_key" }
    )
    .select(
      "id, status, start_at, end_at, error_code, error_message, retry_count"
    )
    .maybeSingle();
  if (error) throw error;
  return data;
}

module.exports = {
  PERMANENT_CLIP_ERROR_CODES,
  TRANSIENT_CLIP_ERROR_CODES,
  isPermanentClipJobError,
  isTransientClipJobError,
  permanentFailureMessage,
  maxTransientRetries,
  enqueueScrubJob,
  envFlagTrue,
};
