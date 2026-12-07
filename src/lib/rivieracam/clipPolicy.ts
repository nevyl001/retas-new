/**
 * Política canónica de clips y reproducción histórica en UI.
 * Sincronizada con api/rivieracam/_lib/clipPolicy.js y tools/rivieracam-connector/src/clipPolicy.ts.
 */
export const MIN_CLIP_SEC = 2;
export const MAX_CLIP_SEC = 300;
export const PIPELINE_VERSION = "pv2";
export const WATERMARK_VERSION = "wm1";
export const MAX_INFLIGHT_CLIPS_PER_PLAYER = 3;
export const STALE_CLAIM_MINUTES = 10;
export const CLIP_RETENTION_DAYS = 2;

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
