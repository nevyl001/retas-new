/**
 * Política y utilidades compartidas para clips y scrub de Riviera Cam (API).
 * Constantes canónicas sincronizadas con conector y UI (validadas por test).
 */
const { rangeWithinAuthorizedHours } = require("./scheduleWindow");
const { validateCoverageDate, LOOKBACK_DAYS } = require("./civilDate");

const MIN_CLIP_SEC = 2;
const MAX_CLIP_SEC = 300;
/** Ventana scrub_play alineada a slots de 15 min (seek libre en el MP4). */
const MAX_SCRUB_WINDOW_SEC = 15 * 60;
const PIPELINE_VERSION = "pv2";
/** wm2: logo centrado + tagline (alineado con conector). */
const WATERMARK_VERSION = "wm2";
const MAX_INFLIGHT_CLIPS_PER_PLAYER = 3;
const STALE_CLAIM_MINUTES = 10;
/** Misma ventana civil que replay (40 h ≈ 2 días civiles). No borra clips ya guardados. */
const CLIP_RETENTION_DAYS = LOOKBACK_DAYS;
const SIGNED_URL_TTL_SEC = 300;
const PLAYER_CLIP_ORIGINS = ["history_mark", "live_mark", "dvr", "admin_test"];
const ALL_CLIP_ORIGINS = [...PLAYER_CLIP_ORIGINS, "scrub_play"];

function isWatermarkedOrigin(origin) {
  return String(origin || "").trim() !== "scrub_play";
}

function normalizeIsoTimestamp(raw) {
  const ms = Date.parse(String(raw || "").trim());
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * dedupe_key versionado:
 * - scrub_play:       assignment|startISO|endISO|pv2
 * - clips descarga:   assignment|startISO|endISO|pv2|wm2
 */
function buildClipDedupeKey(assignmentId, startAt, endAt, origin = "history_mark") {
  const asg = String(assignmentId || "").trim();
  const s = normalizeIsoTimestamp(startAt) || String(startAt || "").trim();
  const e = normalizeIsoTimestamp(endAt) || String(endAt || "").trim();
  if (isWatermarkedOrigin(origin)) {
    return `${asg}|${s}|${e}|${PIPELINE_VERSION}|${WATERMARK_VERSION}`;
  }
  return `${asg}|${s}|${e}|${PIPELINE_VERSION}`;
}

function hasCurrentPipelineVersion(dedupeKey, origin) {
  const key = String(dedupeKey || "");
  if (isWatermarkedOrigin(origin)) {
    return key.endsWith(`|${PIPELINE_VERSION}|${WATERMARK_VERSION}`);
  }
  return key.endsWith(`|${PIPELINE_VERSION}`);
}

function clampMaxClipSec(rawMax) {
  const n = Number(rawMax);
  if (!Number.isFinite(n) || n <= 0) return MAX_CLIP_SEC;
  return Math.max(MIN_CLIP_SEC, Math.min(MAX_CLIP_SEC, Math.floor(n)));
}

/**
 * Valida rango completo: timestamps finitos, fin > inicio, min 2 s, máx 300 s,
 * fecha real dentro de retención (40 h / 2 días civiles), no futuro y dentro de [07:00, 23:00).
 */
function validateClipRange({
  startAt,
  endAt,
  timeZone = "America/Mexico_City",
  maxClipSec = MAX_CLIP_SEC,
  now = new Date(),
}) {
  const startIso = normalizeIsoTimestamp(startAt);
  const endIso = normalizeIsoTimestamp(endAt);
  if (!startIso || !endIso) {
    return {
      ok: false,
      error: "invalid_range",
      message: "Fecha u hora de inicio/fin inválida",
    };
  }
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (endMs <= startMs) {
    return {
      ok: false,
      error: "invalid_range",
      message: "El fin debe ser posterior al inicio",
    };
  }
  const durSec = (endMs - startMs) / 1000;
  if (durSec < MIN_CLIP_SEC) {
    return {
      ok: false,
      error: "clip_too_short",
      message: `La jugada debe durar al menos ${MIN_CLIP_SEC} s`,
    };
  }
  const effectiveMax = clampMaxClipSec(maxClipSec);
  if (durSec > effectiveMax) {
    return {
      ok: false,
      error: "clip_too_long",
      maxClipSec: effectiveMax,
      message: `El clip no puede superar ${effectiveMax} s`,
    };
  }

  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  // Margen breve (15 s) por desfase de reloj entre cliente y servidor.
  if (Number.isFinite(nowMs) && endMs > nowMs + 15_000) {
    return {
      ok: false,
      error: "date_in_future",
      message: "No se pueden exportar instantes futuros",
    };
  }

  const tz = timeZone || "America/Mexico_City";
  const fmtDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const startCivilDate = fmtDate.format(new Date(startMs));
  const dateCheck = validateCoverageDate(startCivilDate, tz, {
    now: new Date(nowMs),
    lookbackDays: CLIP_RETENTION_DAYS,
  });
  if (!dateCheck.ok) {
    return {
      ok: false,
      error: dateCheck.error,
      message:
        dateCheck.error === "date_too_old"
          ? `Solo se pueden exportar jugadas de los últimos ${CLIP_RETENTION_DAYS} días`
          : "Fecha fuera del rango permitido",
    };
  }

  if (!rangeWithinAuthorizedHours(startIso, endIso, tz)) {
    return {
      ok: false,
      error: "outside_authorized_hours",
      message: "El intervalo debe estar dentro de 07:00–23:00 del mismo día",
    };
  }

  return {
    ok: true,
    startIso,
    endIso,
    durationSec: durSec,
    maxClipSec: effectiveMax,
  };
}

function sanitizeFileSegment(raw, fallback = "cancha") {
  const cleaned = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 40);
  return cleaned || fallback;
}

/**
 * Nombre legible y estrictamente sanitizado ([a-z0-9_.-]):
 * riviera-open_cancha-1_2026-12-03_0945-0950.mp4
 */
function buildClipDownloadFilename({
  courtName,
  startAt,
  endAt,
  timeZone = "America/Mexico_City",
}) {
  const courtSlug = sanitizeFileSegment(courtName, "cancha");
  const tz = timeZone || "America/Mexico_City";
  const s = new Date(startAt);
  const e = new Date(endAt);
  if (!Number.isFinite(s.getTime()) || !Number.isFinite(e.getTime())) {
    return `riviera-open_${courtSlug}_jugada.mp4`;
  }
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const sp = Object.fromEntries(fmt.formatToParts(s).map((p) => [p.type, p.value]));
  const ep = Object.fromEntries(fmt.formatToParts(e).map((p) => [p.type, p.value]));
  const datePart = `${sp.year}-${sp.month}-${sp.day}`;
  const startHm = `${sp.hour}${sp.minute}`;
  const endHm = `${ep.hour}${ep.minute}`;
  const rawName = `riviera-open_${courtSlug}_${datePart}_${startHm}-${endHm}.mp4`;
  return rawName.replace(/[^a-z0-9_.-]/g, "");
}

/**
 * Prioriza clips de descarga (history_mark, live_mark, dvr, admin_test) sobre scrub_play,
 * y descarta scrubs obsoletos en estado queued cuando hay otro más reciente en la misma asignación.
 */
function prioritizeConnectorJobs(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const downloads = [];
  const scrubs = [];

  for (const row of list) {
    const origin = String(row?.origin || "dvr");
    if (origin === "scrub_play") {
      scrubs.push(row);
    } else {
      downloads.push(row);
    }
  }

  const byCreatedAsc = (a, b) =>
    (Date.parse(a?.created_at || "") || 0) -
    (Date.parse(b?.created_at || "") || 0);
  downloads.sort(byCreatedAsc);

  // Para scrub_play en queued, conservar solo el más reciente por assignment_id.
  const latestQueuedScrubByAsg = new Map();
  const supersededScrubIds = [];
  const activeScrubs = [];

  for (const s of scrubs) {
    if (s.status !== "queued") {
      activeScrubs.push(s);
      continue;
    }
    const key = String(s.assignment_id || "");
    const prev = latestQueuedScrubByAsg.get(key);
    const sTs = Date.parse(s.created_at || "") || 0;
    const pTs = prev ? Date.parse(prev.created_at || "") || 0 : -1;
    if (!prev || sTs >= pTs) {
      if (prev?.id) supersededScrubIds.push(prev.id);
      latestQueuedScrubByAsg.set(key, s);
    } else if (s.id) {
      supersededScrubIds.push(s.id);
    }
  }

  for (const s of latestQueuedScrubByAsg.values()) {
    activeScrubs.push(s);
  }
  activeScrubs.sort(byCreatedAsc);

  return {
    ordered: [...downloads, ...activeScrubs],
    supersededScrubIds,
  };
}

/**
 * Identifica jobs en claimed/uploading colgados tras reinicio o timeout.
 */
function findStaleClaimJobIds(rows, { connectorId, onStartup = false, staleMinutes = STALE_CLAIM_MINUTES, nowMs = Date.now() }) {
  const list = Array.isArray(rows) ? rows : [];
  const minClamped = Math.max(1, Math.min(120, Number(staleMinutes) || STALE_CLAIM_MINUTES));
  const cutoffMs = nowMs - minClamped * 60 * 1000;
  const staleIds = [];

  for (const row of list) {
    if (!row?.id) continue;
    if (row.status !== "claimed" && row.status !== "uploading") continue;
    const sameConnectorStartup =
      Boolean(onStartup) &&
      Boolean(connectorId) &&
      String(row.connector_id || "") === String(connectorId);
    const refTs = Date.parse(row.claimed_at || row.updated_at || row.created_at || "");
    const isTooOld = Number.isFinite(refTs) ? refTs < cutoffMs : true;
    if (sameConnectorStartup || isTooOld) {
      staleIds.push(row.id);
    }
  }
  return staleIds;
}

/**
 * Parsea capacidades declaradas por el conector vía header X-RivieraCam-Capabilities
 * o meta.capabilities del último heartbeat.
 */
function parseConnectorCapabilities(headerVal, meta) {
  const caps = new Set();
  if (typeof headerVal === "string" && headerVal.trim()) {
    for (const part of headerVal.split(",")) {
      const c = part.trim().toLowerCase();
      if (c) caps.add(c);
    }
  }
  const metaCaps = Array.isArray(meta?.capabilities) ? meta.capabilities : [];
  for (const part of metaCaps) {
    const c = String(part || "").trim().toLowerCase();
    if (c) caps.add(c);
  }
  return caps;
}

/**
 * Impide entregar jobs pv2/wm2 a un conector antiguo que no declare soporte.
 */
function connectorCanProcessJob(job, capsSet) {
  const origin = String(job?.origin || "dvr");
  const dk = String(job?.dedupe_key || "");
  if (dk.includes(`|${PIPELINE_VERSION}`) && !capsSet.has(PIPELINE_VERSION)) {
    return false;
  }
  if (
    (isWatermarkedOrigin(origin) || dk.includes(`|${WATERMARK_VERSION}`)) &&
    !capsSet.has(WATERMARK_VERSION)
  ) {
    return false;
  }
  return true;
}

/**
 * Impide cerrar como ready un clip de descarga sin confirmación explícita de marca de agua wm2.
 */
function validateCompleteWatermark(job, body) {
  const origin = String(job?.origin || "dvr");
  const dk = String(job?.dedupe_key || "");
  const needsWm = isWatermarkedOrigin(origin) || dk.includes(`|${WATERMARK_VERSION}`);
  if (!needsWm) return { ok: true };
  const got = String(body?.watermarkVersion || "").trim();
  if (got !== WATERMARK_VERSION) {
    return {
      ok: false,
      error: "watermark_required",
      message: `Se requiere confirmación de marca de agua ${WATERMARK_VERSION}`,
    };
  }
  return { ok: true };
}

module.exports = {
  MIN_CLIP_SEC,
  MAX_CLIP_SEC,
  MAX_SCRUB_WINDOW_SEC,
  PIPELINE_VERSION,
  WATERMARK_VERSION,
  MAX_INFLIGHT_CLIPS_PER_PLAYER,
  STALE_CLAIM_MINUTES,
  CLIP_RETENTION_DAYS,
  SIGNED_URL_TTL_SEC,
  PLAYER_CLIP_ORIGINS,
  ALL_CLIP_ORIGINS,
  isWatermarkedOrigin,
  normalizeIsoTimestamp,
  buildClipDedupeKey,
  hasCurrentPipelineVersion,
  clampMaxClipSec,
  validateClipRange,
  sanitizeFileSegment,
  buildClipDownloadFilename,
  prioritizeConnectorJobs,
  findStaleClaimJobIds,
  parseConnectorCapabilities,
  connectorCanProcessJob,
  validateCompleteWatermark,
};
