/**
 * Ejecuta poda circular R2 (40 h / 160 objs / ~9 GB) + limpia tmp local.
 * Sin llamadas a Supabase: solo S3 API de Cloudflare R2.
 */
import {
  clubSlug,
  deleteR2Objects,
  isR2Configured,
  listR2Objects,
} from "./r2Client";
import {
  pruneLocalTempClips,
  pruneLocalWarmSlotCache,
  readR2RetentionConfig,
  selectExpiredClipTmpKeys,
  selectWarmBlocksToDelete,
  type R2RetentionConfig,
} from "./r2Retention";

export type ForgottenWarmSlot = { date: string; startMin: number };

export type R2PruneResult = {
  ok: boolean;
  deletedWarm: number;
  deletedClips: number;
  keptWarm: number;
  totalBytesBefore: number;
  totalBytesAfter: number;
  localWarmRemoved: number;
  localTmpRemoved: number;
  forgottenSlots: ForgottenWarmSlot[];
  errors: string[];
  retentionHours: number;
  maxBytes: number;
  maxObjects: number;
};

let lastPruneMs = 0;
const MIN_PRUNE_GAP_MS = 45_000;

export async function pruneRivieraCamR2(opts?: {
  channel?: number;
  force?: boolean;
  nowMs?: number;
  cfg?: R2RetentionConfig;
}): Promise<R2PruneResult> {
  const retention = opts?.cfg || readR2RetentionConfig();
  const empty: R2PruneResult = {
    ok: true,
    deletedWarm: 0,
    deletedClips: 0,
    keptWarm: 0,
    totalBytesBefore: 0,
    totalBytesAfter: 0,
    localWarmRemoved: 0,
    localTmpRemoved: 0,
    forgottenSlots: [],
    errors: [],
    retentionHours: retention.retentionHours,
    maxBytes: retention.maxBytes,
    maxObjects: retention.maxObjects,
  };

  const nowMs = opts?.nowMs ?? Date.now();
  if (!opts?.force && nowMs - lastPruneMs < MIN_PRUNE_GAP_MS) {
    return empty;
  }
  lastPruneMs = nowMs;

  const localWarm = pruneLocalWarmSlotCache(retention, nowMs);
  const localTmp = pruneLocalTempClips(retention.clipTmpMaxAgeMs, nowMs);
  empty.localWarmRemoved = localWarm.removedFiles;
  empty.localTmpRemoved = localTmp.removedFiles;

  if (!isR2Configured()) {
    return { ...empty, ok: true };
  }

  const channel = opts?.channel ?? 0;
  const warmPrefix = `${clubSlug()}/ch${Number(channel) || 0}/`;
  const clipPrefix = `${clubSlug()}/clips/`;
  const errors: string[] = [];

  const warmObjects = await listR2Objects(warmPrefix, { maxKeys: 5000 });
  const plan = selectWarmBlocksToDelete(warmObjects, retention, nowMs);

  let deletedWarm = 0;
  const forgottenSlots: ForgottenWarmSlot[] = [];
  if (plan.deleteKeys.length) {
    const del = await deleteR2Objects(plan.deleteKeys);
    deletedWarm = del.deleted;
    if (del.errors.length) errors.push(...del.errors.slice(0, 8));
    for (const k of plan.deleteKeys) {
      const m = /\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i.exec(k);
      if (!m) continue;
      forgottenSlots.push({
        date: m[1],
        startMin: Number(m[2]) * 60 + Number(m[3]),
      });
    }
  }

  const clipObjects = await listR2Objects(clipPrefix, { maxKeys: 2000 });
  // También limpia prefijo legacy "clips/" en la raíz del bucket.
  const rootClips = await listR2Objects("clips/", { maxKeys: 1000 });
  const clipKeys = selectExpiredClipTmpKeys(
    [...clipObjects, ...rootClips],
    retention.clipTmpMaxAgeMs,
    nowMs
  );
  let deletedClips = 0;
  if (clipKeys.length) {
    const del = await deleteR2Objects(clipKeys);
    deletedClips = del.deleted;
    if (del.errors.length) errors.push(...del.errors.slice(0, 8));
  }

  return {
    ok: errors.length === 0,
    deletedWarm,
    deletedClips,
    keptWarm: plan.keep.length,
    totalBytesBefore: plan.totalBytesBefore,
    totalBytesAfter: plan.totalBytesAfter,
    localWarmRemoved: localWarm.removedFiles,
    localTmpRemoved: localTmp.removedFiles,
    forgottenSlots,
    errors,
    retentionHours: retention.retentionHours,
    maxBytes: retention.maxBytes,
    maxObjects: retention.maxObjects,
  };
}

export function logR2Prune(result: R2PruneResult, reason: string): void {
  if (
    result.deletedWarm === 0 &&
    result.deletedClips === 0 &&
    result.localWarmRemoved === 0 &&
    result.localTmpRemoved === 0 &&
    result.errors.length === 0
  ) {
    return;
  }
  console.log(
    JSON.stringify({
      event: "r2_prune",
      reason,
      ts: new Date().toISOString(),
      ...result,
    })
  );
}
