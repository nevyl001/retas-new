/** Docs: max 100 valores en `in`; UUIDs prácticos ~69. Chunks de 50. */
export const GAMES_FILTER_CHUNK_SIZE = 50;

/**
 * Deduplica, ordena y une IDs para una clave estable de suscripción.
 */
export function normalizeMatchIdsKey(ids: string[] | undefined): string {
  if (!ids?.length) return "";
  return Array.from(
    new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))
  )
    .sort()
    .join(",");
}

export function chunkIds(ids: string[], size: number = GAMES_FILTER_CHUNK_SIZE): string[][] {
  const out: string[][] = [];
  const safe = Math.max(1, size);
  for (let i = 0; i < ids.length; i += safe) {
    out.push(ids.slice(i, i + safe));
  }
  return out;
}

export function buildGamesInFilter(ids: string[]): string {
  return `match_id=in.(${ids.join(",")})`;
}

/** IDs normalizados listos para filtrar (vacío → no suscribir games). */
export function prepareMatchIdChunks(
  ids: string[] | undefined,
  chunkSize: number = GAMES_FILTER_CHUNK_SIZE
): string[][] {
  const key = normalizeMatchIdsKey(ids);
  if (!key) return [];
  return chunkIds(key.split(","), chunkSize);
}
