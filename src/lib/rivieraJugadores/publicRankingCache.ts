import type { RivieraJugadorGenero } from "./genero";
import type { RivieraJugadorWithStats } from "./types";

type CacheEntry = {
  rows: RivieraJugadorWithStats[];
  savedAt: number;
};

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

export function rankingCacheKey(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero
): string {
  return `${organizadorId.trim()}|${categoria}|${genero === "F" ? "F" : "M"}`;
}

export function readPublicRankingCache(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero
): RivieraJugadorWithStats[] | null {
  const key = rankingCacheKey(organizadorId, categoria, genero);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.savedAt > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.rows;
}

export function writePublicRankingCache(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero,
  rows: RivieraJugadorWithStats[]
): void {
  const key = rankingCacheKey(organizadorId, categoria, genero);
  cache.set(key, { rows, savedAt: Date.now() });
}

export function invalidatePublicRankingCache(
  organizadorId?: string | null
): void {
  const org = organizadorId?.trim();
  if (!org) {
    cache.clear();
    return;
  }
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(`${org}|`)) cache.delete(key);
  }
}
