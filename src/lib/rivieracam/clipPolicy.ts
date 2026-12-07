/**
 * Política canónica de clips y reproducción histórica en UI.
 * Sincronizada con api/rivieracam/_lib/clipPolicy.js y tools/rivieracam-connector/src/clipPolicy.ts.
 */
export const MIN_CLIP_SEC = 2;
export const MAX_CLIP_SEC = 300;
/** scrub_play: slot 15 min (alineado con API/conector). */
export const MAX_SCRUB_WINDOW_SEC = 15 * 60;
export const PIPELINE_VERSION = "pv2";
/** wm2: logo centrado + tagline (alineado con conector/API). */
export const WATERMARK_VERSION = "wm2";
export const WATERMARK_TAGLINE =
  "Vive los mejores puntos en Riviera Open";
export const MAX_INFLIGHT_CLIPS_PER_PLAYER = 3;
export const STALE_CLAIM_MINUTES = 10;
export const CLIP_RETENTION_DAYS = 2;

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

export function isPermanentClipJobError(code?: string | null): boolean {
  const c = String(code || "").trim();
  return Boolean(c) && PERMANENT_CLIP_ERROR_CODES.has(c);
}

export const HISTORICAL_PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;
export type HistoricalPlaybackRate = (typeof HISTORICAL_PLAYBACK_RATES)[number];

/** Legacy fixed interval; prefer nextClipPollIntervalMs. */
export const CLIP_POLL_INTERVAL_MS = 2500;
/** Timeout terminal del poll de exportación (10 minutos). */
export const CLIP_POLL_TIMEOUT_MS = 10 * 60 * 1000;
/** Fallos de red consecutivos antes de salir de «Preparando». */
export const CLIP_POLL_MAX_TRANSIENT_ERRORS = 4;

/**
 * REACT_APP_RIVIERACAM_CLIP_FAST_POLL (default on).
 * "false"/"0" → intervalo fijo CLIP_POLL_INTERVAL_MS.
 */
export function isClipClientFastPollEnabled(): boolean {
  const raw = String(
    process.env.REACT_APP_RIVIERACAM_CLIP_FAST_POLL ?? "true"
  )
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
}

/** 1.5 s los primeros 20 s, luego 3 s, luego 5 s. */
export function nextClipPollIntervalMs(elapsedMs: number): number {
  if (!isClipClientFastPollEnabled()) return CLIP_POLL_INTERVAL_MS;
  if (elapsedMs < 20_000) return 1_500;
  if (elapsedMs < 60_000) return 3_000;
  return 5_000;
}

export function clampUiMaxClipSec(rawMax?: number | null): number {
  const n = Number(rawMax);
  if (!Number.isFinite(n) || n <= 0) return MAX_CLIP_SEC;
  return Math.max(MIN_CLIP_SEC, Math.min(MAX_CLIP_SEC, Math.floor(n)));
}

export function validateUiClipMarks(
  startUtcMs: number | null,
  endUtcMs: number | null,
  maxClipSec: number = MAX_CLIP_SEC
): { ok: true; durationSec: number } | { ok: false; message: string } {
  if (startUtcMs == null) {
    return { ok: false, message: "Marca primero el inicio" };
  }
  if (endUtcMs == null || !Number.isFinite(endUtcMs) || !Number.isFinite(startUtcMs)) {
    return { ok: false, message: "Marca el fin de la jugada" };
  }
  if (endUtcMs <= startUtcMs) {
    return { ok: false, message: "El fin debe ser posterior al inicio" };
  }
  const durSec = (endUtcMs - startUtcMs) / 1000;
  if (durSec < MIN_CLIP_SEC) {
    return {
      ok: false,
      message: `El fin debe ser al menos ${MIN_CLIP_SEC} s después del inicio`,
    };
  }
  const ceiling = clampUiMaxClipSec(maxClipSec);
  if (durSec > ceiling) {
    return {
      ok: false,
      message: `Máximo ${ceiling} s (${Math.floor(ceiling / 60)} min) por jugada`,
    };
  }
  return { ok: true, durationSec: durSec };
}

/**
 * Recorta end al máximo permitido (conserva start).
 * Usar antes de encolar exportación / scrub cuando el rango excede el tope.
 */
export function clampUiClipRange(
  startUtcMs: number,
  endUtcMs: number,
  maxClipSec: number = MAX_CLIP_SEC
): {
  startMs: number;
  endMs: number;
  durationSec: number;
  clamped: boolean;
  message?: string;
} {
  const ceiling = clampUiMaxClipSec(maxClipSec);
  const maxMs = ceiling * 1000;
  if (!Number.isFinite(startUtcMs) || !Number.isFinite(endUtcMs) || endUtcMs <= startUtcMs) {
    return {
      startMs: startUtcMs,
      endMs: endUtcMs,
      durationSec: 0,
      clamped: false,
      message: "Rango de inicio/fin inválido",
    };
  }
  const durMs = endUtcMs - startUtcMs;
  if (durMs <= maxMs) {
    return {
      startMs: startUtcMs,
      endMs: endUtcMs,
      durationSec: durMs / 1000,
      clamped: false,
    };
  }
  const endMs = startUtcMs + maxMs;
  return {
    startMs: startUtcMs,
    endMs,
    durationSec: ceiling,
    clamped: true,
    message: `Recortamos a ${ceiling} s (máximo permitido)`,
  };
}

export function formatClipStageMessage(jobStatus?: string | null): string {
  switch (String(jobStatus || "").trim()) {
    case "queued":
      return "En cola";
    case "claimed":
      return "Cortando";
    case "uploading":
      return "Subiendo";
    case "ready":
      return "Listo";
    default:
      return "En cola";
  }
}

/** Cronómetro tabular `00:12s`. */
export function formatClipElapsedLabel(elapsedSec: number): string {
  const s = Math.max(0, Math.floor(elapsedSec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}s`;
}

/**
 * Mensajes progresivos premium según segundos reales y etapa del job.
 * No inventa etapas: combina jobStatus + elapsed.
 */
export function formatClipProgressMessage(
  elapsedSec: number,
  jobStatus?: string | null
): string {
  const clock = formatClipElapsedLabel(elapsedSec);
  const st = String(jobStatus || "").trim();
  if (st === "uploading") {
    return `Ya casi está listo, optimizando video HD... ${clock}`;
  }
  if (st === "claimed") {
    if (elapsedSec < 10) {
      return `Estamos procesando tu clip, danos unos segundos... ${clock}`;
    }
    if (elapsedSec < 20) {
      return `Aplicando sello Riviera Open y preparando descarga... ${clock}`;
    }
    return `Ya casi está listo, optimizando video HD... ${clock}`;
  }
  // queued / unknown
  if (elapsedSec < 3) {
    return `Conectando con la cámara... ${clock}`;
  }
  if (elapsedSec < 10) {
    return `Estamos procesando tu clip, danos unos segundos... ${clock}`;
  }
  if (elapsedSec < 20) {
    return `Aplicando sello Riviera Open y preparando descarga... ${clock}`;
  }
  return `Ya casi está listo, optimizando video HD... ${clock}`;
}

/** Progreso visual 8–92% según elapsed (fluido, sin fingir 100% hasta ready). */
export function clipProgressPercent(
  elapsedSec: number,
  jobStatus?: string | null
): number {
  const st = String(jobStatus || "").trim();
  if (st === "uploading") return Math.min(92, 70 + elapsedSec);
  if (st === "claimed") return Math.min(85, 35 + elapsedSec * 2);
  return Math.min(55, 8 + elapsedSec * 4);
}
