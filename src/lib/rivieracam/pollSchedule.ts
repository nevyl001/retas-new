/**
 * Intervalos de polling de RivieraCam (inventario de cobertura y nube en vivo).
 * Backoff acotado: menos requests/CPU cuando no hay cambios, sin perder frescura.
 */

/** Inventario «searching»: arranca en 2.5 s y crece ×1.5 hasta 8 s. */
export const COVERAGE_POLL_BASE_MS = 2_500;
export const COVERAGE_POLL_MAX_MS = 8_000;

/** Nube en vivo (GRABACIÓN de hoy): 15 s con cambios, hasta 60 s sin cambios. */
export const LIVE_CLOUD_POLL_BASE_MS = 15_000;
export const LIVE_CLOUD_POLL_MAX_MS = 60_000;

const BACKOFF_FACTOR = 1.5;

function backoff(baseMs: number, maxMs: number, step: number): number {
  const n = Number.isFinite(step) && step > 0 ? Math.floor(step) : 0;
  return Math.min(maxMs, Math.round(baseMs * BACKOFF_FACTOR ** n));
}

/** `attempt` = polls «searching» ya hechos (0 → primer reintento). */
export function nextCoveragePollDelayMs(attempt: number): number {
  return backoff(COVERAGE_POLL_BASE_MS, COVERAGE_POLL_MAX_MS, attempt);
}

/** `unchangedStreak` = refrescos seguidos sin cambios (0 tras un cambio). */
export function nextLiveCloudPollDelayMs(unchangedStreak: number): number {
  return backoff(LIVE_CLOUD_POLL_BASE_MS, LIVE_CLOUD_POLL_MAX_MS, unchangedStreak);
}

export function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}
