/** Polling de respaldo (Realtime es la vía principal). Antes 30 s. */
export const LIGA_PUBLIC_POLL_INTERVAL_MS = 60_000;

/**
 * Respaldo de la jornada Flex en juego. El poll general de 60 s llega tarde
 * para cambiar de ronda cuando el organizador captura resultados.
 */
export const LIGA_FLEX_PUBLIC_LIVE_POLL_INTERVAL_MS = 10_000;
