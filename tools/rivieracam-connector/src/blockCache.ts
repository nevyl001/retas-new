import fs from "fs";
import path from "path";

const DEFAULT_MAX_CACHE_MB = 2048;
const DEFAULT_MAX_CACHE_TTL_HOURS = 24;
const STALE_PART_AGE_MS = 30 * 60 * 1000;

export function blockCacheMaxBytes(): number {
  const mb = Number(process.env.RIVIERACAM_BLOCK_CACHE_MAX_MB || DEFAULT_MAX_CACHE_MB);
  const clamped = Math.max(256, Math.min(32768, Number.isFinite(mb) ? mb : DEFAULT_MAX_CACHE_MB));
  return clamped * 1024 * 1024;
}

export function blockCacheTtlMs(): number {
  const h = Number(
    process.env.RIVIERACAM_BLOCK_CACHE_TTL_HOURS || DEFAULT_MAX_CACHE_TTL_HOURS
  );
  const clamped = Math.max(1, Math.min(168, Number.isFinite(h) ? h : DEFAULT_MAX_CACHE_TTL_HOURS));
  return clamped * 60 * 60 * 1000;
}

/**
 * Verifica si un bloque en caché es válido (no vacío y, si conocemos el tamaño esperado
 * de vod search, al menos 95% de ese tamaño para descartar descargas truncadas).
 */
export function isValidCachedBlock(
  filePath: string,
  expectedBytes?: number
): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 1024) return false;
    if (
      typeof expectedBytes === "number" &&
      Number.isFinite(expectedBytes) &&
      expectedBytes > 10_000
    ) {
      if (st.size < Math.floor(expectedBytes * 0.95)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Actualiza mtime en cache hit para evicción LRU real. */
export function touchCachedBlock(filePath: string): void {
  try {
    const now = new Date();
    fs.utimesSync(filePath, now, now);
  } catch {
    /* ignore */
  }
}

/**
 * Construye ruta temporal única para descarga atómica (.part) en el mismo directorio
 * (mismo filesystem => renameSync atómico).
 */
export function makePartPath(targetPath: string): string {
  return `${targetPath}.part.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/**
 * Limpieza de caché de bloques:
 * 1. Elimina temporales .part huérfanos (>30 min).
 * 2. Elimina bloques más viejos que maxAgeMs (TTL).
 * 3. Evicta bloques más antiguos por mtime (LRU) hasta cumplir maxBytes.
 * Nunca borra protectPaths en uso por el job actual.
 */
export function pruneBlockCache(
  dir: string,
  opts: {
    maxBytes?: number;
    maxAgeMs?: number;
    nowMs?: number;
    protectPaths?: string[];
  } = {}
): { removedFiles: number; freedBytes: number; remainingBytes: number } {
  if (!fs.existsSync(dir)) {
    return { removedFiles: 0, freedBytes: 0, remainingBytes: 0 };
  }
  const maxBytes = opts.maxBytes ?? blockCacheMaxBytes();
  const maxAgeMs = opts.maxAgeMs ?? blockCacheTtlMs();
  const nowMs = opts.nowMs ?? Date.now();
  const protectedSet = new Set(
    (opts.protectPaths || []).map((p) => path.resolve(p))
  );

  let removedFiles = 0;
  let freedBytes = 0;

  type Entry = { fullPath: string; size: number; mtimeMs: number };
  const entries: Entry[] = [];

  for (const name of fs.readdirSync(dir)) {
    const fullPath = path.resolve(dir, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;

    if (name.includes(".part.")) {
      if (nowMs - st.mtimeMs > STALE_PART_AGE_MS && !protectedSet.has(fullPath)) {
        try {
          fs.rmSync(fullPath, { force: true });
          removedFiles += 1;
          freedBytes += st.size;
        } catch {
          /* ignore */
        }
      }
      continue;
    }

    if (nowMs - st.mtimeMs > maxAgeMs && !protectedSet.has(fullPath)) {
      try {
        fs.rmSync(fullPath, { force: true });
        removedFiles += 1;
        freedBytes += st.size;
      } catch {
        /* ignore */
      }
      continue;
    }

    entries.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs });
  }

  let totalBytes = entries.reduce((acc, e) => acc + e.size, 0);
  if (totalBytes > maxBytes) {
    // Más viejos primero (LRU).
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const e of entries) {
      if (totalBytes <= maxBytes) break;
      if (protectedSet.has(e.fullPath)) continue;
      try {
        fs.rmSync(e.fullPath, { force: true });
        totalBytes -= e.size;
        removedFiles += 1;
        freedBytes += e.size;
      } catch {
        /* ignore */
      }
    }
  }

  return { removedFiles, freedBytes, remainingBytes: totalBytes };
}
