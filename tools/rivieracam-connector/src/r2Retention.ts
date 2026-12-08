/**
 * Política circular de retención R2 para warm-slots Riviera Cam.
 * Ventana estricta ~40 h / máx. 160 bloques / tope ~9 GB.
 */
import fs from "fs";
import path from "path";
import { tempDir, warmSlotsCacheDir } from "./paths";

export const DEFAULT_R2_RETENTION_HOURS = 40;
export const DEFAULT_R2_MAX_BYTES = 9_000_000_000;
export const SLOT_MINUTES = 15;
/** 40 h × 4 slots/h = 160. */
export const DEFAULT_R2_MAX_OBJECTS =
  (DEFAULT_R2_RETENTION_HOURS * 60) / SLOT_MINUTES;

export type R2RetentionConfig = {
  retentionHours: number;
  maxBytes: number;
  maxObjects: number;
  clipTmpMaxAgeMs: number;
};

export type R2ListedObject = {
  key: string;
  size: number;
  lastModifiedMs?: number | null;
};

export type WarmBlockRef = {
  key: string;
  size: number;
  date: string;
  startMin: number;
  slotMs: number;
};

const WARM_KEY_RE =
  /(?:^|\/)ch\d+\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i;

export function readR2RetentionConfig(
  env: NodeJS.ProcessEnv = process.env
): R2RetentionConfig {
  const retentionHours = clampPositiveInt(
    env.RIVIERACAM_R2_RETENTION_HOURS,
    DEFAULT_R2_RETENTION_HOURS,
    1,
    168
  );
  const maxBytes = clampPositiveInt(
    env.RIVIERACAM_R2_MAX_BYTES,
    DEFAULT_R2_MAX_BYTES,
    100_000_000,
    50_000_000_000
  );
  const maxObjects = Math.max(
    16,
    Math.floor((retentionHours * 60) / SLOT_MINUTES)
  );
  return {
    retentionHours,
    maxBytes,
    maxObjects,
    clipTmpMaxAgeMs: 24 * 60 * 60 * 1000,
  };
}

function clampPositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * Parsea clave warm `…/ch0/YYYY-MM-DD/HH-MM.mp4` → instante local club (UTC-6 approx).
 * Usamos epoch civil en America/Mexico_City vía offset fijo -6/-5 con heurística simple:
 * el orden lexicográfico date+HHMM ya es cronológico; slotMs se deriva con Date.UTC(+6h CST).
 */
export function parseWarmBlockKey(key: string): WarmBlockRef | null {
  const m = WARM_KEY_RE.exec(String(key || ""));
  if (!m) return null;
  const date = m[1];
  const startMin = Number(m[2]) * 60 + Number(m[3]);
  if (!Number.isFinite(startMin)) return null;
  const [y, mo, d] = date.split("-").map(Number);
  const hh = Math.floor(startMin / 60);
  const mm = startMin % 60;
  // CST típico (UTC-6): suficiente para ordenar/retener; no se usa para billing.
  const slotMs = Date.UTC(y, mo - 1, d, hh + 6, mm, 0);
  return {
    key: String(key),
    size: 0,
    date,
    startMin,
    slotMs,
  };
}

export function selectWarmBlocksToDelete(
  objects: R2ListedObject[],
  cfg: R2RetentionConfig,
  nowMs = Date.now()
): {
  keep: WarmBlockRef[];
  deleteKeys: string[];
  newestSlotMs: number | null;
  totalBytesBefore: number;
  totalBytesAfter: number;
} {
  const blocks: WarmBlockRef[] = [];
  let totalBytesBefore = 0;
  for (const o of objects) {
    const parsed = parseWarmBlockKey(o.key);
    if (!parsed) continue;
    const size = Math.max(0, Number(o.size) || 0);
    totalBytesBefore += size;
    blocks.push({ ...parsed, size });
  }
  blocks.sort((a, b) => b.slotMs - a.slotMs);

  if (!blocks.length) {
    return {
      keep: [],
      deleteKeys: [],
      newestSlotMs: null,
      totalBytesBefore,
      totalBytesAfter: 0,
    };
  }

  const newestSlotMs = blocks[0].slotMs;
  const cutoffMs = Math.min(
    newestSlotMs - cfg.retentionHours * 3600_000,
    nowMs - cfg.retentionHours * 3600_000
  );

  const keep: WarmBlockRef[] = [];
  const deleteKeys: string[] = [];
  let keptBytes = 0;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const tooOld = b.slotMs < cutoffMs;
    const overCount = i >= cfg.maxObjects;
    const overBytes = keptBytes + b.size > cfg.maxBytes && keep.length > 0;
    if (tooOld || overCount || overBytes) {
      deleteKeys.push(b.key);
      continue;
    }
    keep.push(b);
    keptBytes += b.size;
  }

  return {
    keep,
    deleteKeys,
    newestSlotMs,
    totalBytesBefore,
    totalBytesAfter: keptBytes,
  };
}

/** Objetos bajo …/clips/ más viejos que clipTmpMaxAgeMs. */
export function selectExpiredClipTmpKeys(
  objects: R2ListedObject[],
  maxAgeMs: number,
  nowMs = Date.now()
): string[] {
  const out: string[] = [];
  for (const o of objects) {
    const key = String(o.key || "");
    if (!/\/clips\//i.test(key) && !/^clips\//i.test(key)) continue;
    const age =
      o.lastModifiedMs != null && Number.isFinite(o.lastModifiedMs)
        ? nowMs - Number(o.lastModifiedMs)
        : Number.POSITIVE_INFINITY;
    if (age > maxAgeMs) out.push(key);
  }
  return out;
}

/** Borra warm-slots locales cuyo nombre YYYY-MM-DD/HH-MM.mp4 supera retención. */
export function pruneLocalWarmSlotCache(
  cfg: R2RetentionConfig,
  nowMs = Date.now()
): { removedFiles: number; freedBytes: number } {
  const root = warmSlotsCacheDir();
  if (!fs.existsSync(root)) return { removedFiles: 0, freedBytes: 0 };
  const cutoff = nowMs - cfg.retentionHours * 3600_000;
  let removedFiles = 0;
  let freedBytes = 0;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
        continue;
      }
      if (!ent.isFile() || !ent.name.endsWith(".mp4")) continue;
      const rel = full.slice(root.length).replace(/\\/g, "/");
      const m = /\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i.exec(rel);
      if (!m) continue;
      const [y, mo, d] = m[1].split("-").map(Number);
      const startMin = Number(m[2]) * 60 + Number(m[3]);
      const slotMs = Date.UTC(
        y,
        mo - 1,
        d,
        Math.floor(startMin / 60) + 6,
        startMin % 60,
        0
      );
      if (slotMs >= cutoff) continue;
      try {
        const st = fs.statSync(full);
        fs.rmSync(full, { force: true });
        removedFiles += 1;
        freedBytes += st.size;
      } catch {
        /* ignore */
      }
    }
  };
  walk(root);
  return { removedFiles, freedBytes };
}

/** Limpia tmp del conector (clips locales) > 24 h. */
export function pruneLocalTempClips(
  maxAgeMs = 24 * 3600_000,
  nowMs = Date.now()
): { removedFiles: number; freedBytes: number } {
  const root = tempDir();
  if (!fs.existsSync(root)) return { removedFiles: 0, freedBytes: 0 };
  let removedFiles = 0;
  let freedBytes = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { removedFiles: 0, freedBytes: 0 };
  }
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    if (!/\.(mp4|part|h264|bin)$/i.test(ent.name)) continue;
    const full = path.join(root, ent.name);
    try {
      const st = fs.statSync(full);
      if (nowMs - st.mtimeMs <= maxAgeMs) continue;
      fs.rmSync(full, { force: true });
      removedFiles += 1;
      freedBytes += st.size;
    } catch {
      /* ignore */
    }
  }
  return { removedFiles, freedBytes };
}
