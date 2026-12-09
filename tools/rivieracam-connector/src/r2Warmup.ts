/**
 * Pre-carga ("warm-up") de bloques de 15 min a Cloudflare R2.
 * Newest-first; solo [07:00, 23:00) TZ del club; ventana móvil 40 h;
 * max 1 subida; pausa si hay jobs on-demand; poda circular post-upload.
 */
import fs from "fs";
import path from "path";
import type { ConnectorConfig } from "./config";
import { extractClip } from "./reolinkExtract";
import { persistWarmSlotLocally } from "./clipFromWarmSlots";
import { tempDir, ensureDirs, connectorHome } from "./paths";
import {
  buildWarmObjectKey,
  clubSlug,
  ensurePlayerCors,
  isR2Configured,
  listR2Keys,
  r2ObjectExists,
  uploadFileToR2,
} from "./r2Client";
import {
  civilDateInTz,
  shiftCivilDate,
  DAY_START_MIN,
  DAY_END_MIN,
} from "./vodCoverage";
import { makeWarmR2Mp4 } from "./ffmpeg";
import { logR2Prune, pruneRivieraCamR2 } from "./r2Prune";
import {
  DEFAULT_R2_RETENTION_HOURS,
  readR2RetentionConfig,
} from "./r2Retention";

const SLOT_MIN = 15;
/** Padelito Warehouse y default Riviera Cam. */
const TZ = "America/Mexico_City";
/** Subir de inmediato los N bloques más recientes (catch-up). */
const IMMEDIATE_SLOTS = 8;
/** Ventana móvil de replay / warm (hora de grabación). Env: RIVIERACAM_R2_RETENTION_HOURS. */
function replayRetentionHours(): number {
  return readR2RetentionConfig().retentionHours || DEFAULT_R2_RETENTION_HOURS;
}
function replayRetentionMs(): number {
  return replayRetentionHours() * 60 * 60 * 1000;
}
/** Días civiles a recorrer (≥ retención en horas). */
const LOOKBACK_DAYS = 2;
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 30_000;

export type WarmSlot = {
  date: string;
  startMin: number;
  channel: number;
  attempts: number;
  nextAt: number;
};

const uploadedByDate = new Map<string, Set<number>>();
const queue: WarmSlot[] = [];
let inflight = false;
let lastEnqueueMs = 0;
let corsEnsured = false;
/** Pausado mientras hay extracción on-demand del NVR. */
let pausedForDemandUntil = 0;

function snap(min: number): number {
  return Math.floor(min / SLOT_MIN) * SLOT_MIN;
}

function label(startMin: number): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function civilParts(at = new Date()): { date: string; minute: number } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(at).map((p) => [p.type, p.value])
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return { date, minute };
}

function localRangeIso(
  date: string,
  startMin: number,
  endMin: number
): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const sh = Math.floor(startMin / 60);
  const sm = startMin % 60;
  const eh = Math.floor(endMin / 60);
  const em = endMin % 60;
  return {
    from: `${date}T${pad(sh)}:${pad(sm)}:00`,
    to: `${date}T${pad(eh)}:${pad(em)}:00`,
  };
}

function queueKey(s: WarmSlot): string {
  return `${s.date}|${s.channel}|${s.startMin}`;
}

function alreadyQueued(s: WarmSlot): boolean {
  const k = queueKey(s);
  return queue.some((q) => queueKey(q) === k);
}

function markUploaded(date: string, startMin: number): void {
  let set = uploadedByDate.get(date);
  if (!set) {
    set = new Set();
    uploadedByDate.set(date, set);
  }
  set.add(startMin);
}

export function pauseWarmupForDemand(ms = 90_000): void {
  pausedForDemandUntil = Math.max(pausedForDemandUntil, Date.now() + ms);
}

export function hydrateUploadedFromMeta(meta: Record<string, unknown> | null): void {
  if (!meta || typeof meta !== "object") return;
  const byDate = meta.r2WarmByDate;
  if (!byDate || typeof byDate !== "object") return;
  for (const [date, day] of Object.entries(
    byDate as Record<string, { slots?: unknown[] }>
  )) {
    if (!day || typeof day !== "object") continue;
    const slots = Array.isArray(day.slots) ? day.slots : [];
    for (const item of slots) {
      if (typeof item === "number" && Number.isFinite(item)) {
        markUploaded(date, snap(item));
        continue;
      }
      const s = String(item || "");
      const m = /^(\d{1,2}):(\d{2})$/.exec(s) || /^(\d{1,2})-(\d{2})$/.exec(s);
      if (m) markUploaded(date, snap(Number(m[1]) * 60 + Number(m[2])));
    }
  }
}

/** Hidrata estado local listando R2 (fuente de verdad). */
export async function hydrateUploadedFromR2(channel = 0): Promise<number> {
  if (!isR2Configured()) return 0;
  const prefix = `${clubSlug()}/ch${Number(channel) || 0}/`;
  const keys = await listR2Keys(prefix, 500);
  let n = 0;
  for (const key of keys) {
    const m = /\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/.exec(key);
    if (!m) continue;
    const min = Number(m[2]) * 60 + Number(m[3]);
    if (!isAuthorizedSlotStartMin(min)) continue;
    markUploaded(m[1], min);
    n += 1;
  }
  return n;
}

export function buildR2WarmMeta(): Record<string, unknown> {
  const r2WarmByDate: Record<
    string,
    { channel: number; slots: string[]; updatedAt: string }
  > = {};
  for (const [date, set] of uploadedByDate.entries()) {
    const slots = Array.from(set)
      .sort((a, b) => a - b)
      .map(label);
    r2WarmByDate[date] = {
      channel: 0,
      slots,
      updatedAt: new Date().toISOString(),
    };
  }
  const meta = {
    clubSlug: clubSlug(),
    r2WarmEnabled: isR2Configured(),
    r2WarmByDate,
    r2WarmQueueDepth: queue.length,
  };
  try {
    const p = path.join(connectorHome(), "r2-warm-state.json");
    fs.writeFileSync(p, JSON.stringify(meta, null, 2), { mode: 0o600 });
  } catch {
    /* ignore */
  }
  return meta;
}

function isAuthorizedSlotStartMin(startMin: number): boolean {
  const m = snap(startMin);
  return m >= DAY_START_MIN && m + SLOT_MIN <= DAY_END_MIN && m % SLOT_MIN === 0;
}

/** Recorta extract a [07:00, 23:00); null si no queda tramo. */
function clampExtractRange(
  startMin: number,
  endMin: number
): { startMin: number; endMin: number } | null {
  const start = Math.max(startMin, DAY_START_MIN);
  const end = Math.min(endMin, DAY_END_MIN);
  if (!(end > start)) return null;
  return { startMin: start, endMin: end };
}

function slotStartUtcMs(date: string, startMin: number): number | null {
  const iso = civilLocalToUtcIso(date, startMin);
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function isWithinReplayRetention(
  date: string,
  startMin: number,
  nowMs = Date.now()
): boolean {
  if (!isAuthorizedSlotStartMin(startMin)) return false;
  const startMs = slotStartUtcMs(date, startMin);
  if (startMs == null) return false;
  return startMs >= nowMs - replayRetentionMs() && startMs <= nowMs + 60_000;
}

/**
 * Genera candidatos newest-first: [07:00, 23:00) y ≤ retención (default 40 h).
 * Descarta 06-45 / 23-00 antes de encolar. Si la conexión vuelve a las 23:10,
 * un bloque 22:45 aún dentro de la ventana sigue siendo candidato.
 */
function collectCandidateSlots(
  _channel: number,
  now = new Date()
): Array<{ date: string; startMin: number }> {
  const { date: today, minute } = civilParts(now);
  const nowMs = now.getTime();
  const candidates: Array<{ date: string; startMin: number }> = [];

  for (let dayOffset = 0; dayOffset <= LOOKBACK_DAYS; dayOffset++) {
    const date = shiftCivilDate(today, -dayOffset);
    let lastClosed: number;
    if (dayOffset === 0) {
      const closedEnd = snap(minute);
      lastClosed = closedEnd - SLOT_MIN;
      if (lastClosed < DAY_START_MIN) continue;
    } else {
      lastClosed = DAY_END_MIN - SLOT_MIN;
    }
    for (
      let startMin = lastClosed;
      startMin >= DAY_START_MIN;
      startMin -= SLOT_MIN
    ) {
      if (!isAuthorizedSlotStartMin(startMin)) continue;
      if (!isWithinReplayRetention(date, startMin, nowMs)) continue;
      candidates.push({ date, startMin });
    }
  }

  return candidates;
}

function enqueueClosedSlots(cfg: ConnectorConfig): void {
  if (!isR2Configured()) return;
  const now = Date.now();
  if (now - lastEnqueueMs < 15_000) return;
  lastEnqueueMs = now;

  const channel = cfg.channelAllowlist[0] ?? 0;
  const all = collectCandidateSlots(channel);
  // Prioridad: los IMMEDIATE_SLOTS más recientes no subidos.
  let added = 0;
  for (const c of all) {
    if (added >= IMMEDIATE_SLOTS && queue.length >= IMMEDIATE_SLOTS) break;
    const uploaded = uploadedByDate.get(c.date);
    if (uploaded && uploaded.has(c.startMin)) continue;
    const slot: WarmSlot = {
      date: c.date,
      startMin: c.startMin,
      channel,
      attempts: 0,
      nextAt: 0,
    };
    if (!alreadyQueued(slot)) {
      queue.push(slot);
      added += 1;
    }
  }

  queue.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return b.startMin - a.startMin;
  });
}

async function remuxWarmCompact(
  cfg: ConnectorConfig,
  inputPath: string,
  outputPath: string
): Promise<boolean> {
  const out = await makeWarmR2Mp4({
    ffmpegPath: cfg.ffmpegPath,
    ffprobePath: cfg.ffprobePath,
    inputPath,
    outputPath,
  });
  return out.ok;
}

async function runWarmPrune(
  reason: string,
  channel = 0
): Promise<void> {
  try {
    const result = await pruneRivieraCamR2({ channel, force: reason === "startup" });
    if (result.forgottenSlots.length) {
      forgetUploadedSlots(result.forgottenSlots);
    }
    logR2Prune(result, reason);
  } catch (e) {
    console.error(
      "r2_prune_error",
      reason,
      e instanceof Error ? e.message : e
    );
  }
}

/** Poda al arrancar el conector (también limpia tmp local). */
export async function pruneR2OnConnectorStart(channel = 0): Promise<void> {
  await runWarmPrune("startup", channel);
}

/** Quita slots del estado local para forzar re-subida (p. ej. +faststart). */
export function forgetUploadedSlots(
  entries: Array<{ date: string; startMin: number }>
): void {
  for (const e of entries) {
    const set = uploadedByDate.get(e.date);
    if (!set) continue;
    set.delete(snap(e.startMin));
    if (set.size === 0) uploadedByDate.delete(e.date);
  }
  // Quitar de cola pendientes iguales
  for (let i = queue.length - 1; i >= 0; i--) {
    const q = queue[i];
    if (
      entries.some(
        (e) => e.date === q.date && snap(e.startMin) === q.startMin
      )
    ) {
      queue.splice(i, 1);
    }
  }
}

function civilLocalToUtcIso(date: string, startMin: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  const hh = Math.floor(startMin / 60);
  const mm = startMin % 60;
  for (const offsetH of [-6, -5, -7]) {
    const guess = new Date(Date.UTC(y, mo - 1, d, hh - offsetH, mm, 0));
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const parts = Object.fromEntries(
      fmt.formatToParts(guess).map((p) => [p.type, p.value])
    );
    const gotDate = `${parts.year}-${parts.month}-${parts.day}`;
    const gotMin = Number(parts.hour) * 60 + Number(parts.minute);
    if (gotDate === date && gotMin === startMin) {
      return guess.toISOString();
    }
  }
  return new Date(Date.UTC(y, mo - 1, d, hh + 6, mm, 0)).toISOString();
}

async function processOne(cfg: ConnectorConfig): Promise<void> {
  if (inflight || !isR2Configured()) return;
  if (Date.now() < pausedForDemandUntil) return;
  const now = Date.now();
  const idx = queue.findIndex((s) => s.nextAt <= now);
  if (idx < 0) return;
  const slot = queue.splice(idx, 1)[0];
  inflight = true;
  ensureDirs();
  const objectKey = buildWarmObjectKey(slot.channel, slot.date, slot.startMin);
  const rawPath = path.join(
    tempDir(),
    `warm-${slot.date}-${slot.startMin}-raw.mp4`
  );
  const outPath = path.join(
    tempDir(),
    `warm-${slot.date}-${slot.startMin}.mp4`
  );

  const log = (payload: Record<string, unknown>) => {
    console.log(
      JSON.stringify({
        event: "r2_warmup",
        ts: new Date().toISOString(),
        objectKey,
        date: slot.date,
        startMin: slot.startMin,
        ...payload,
      })
    );
  };

  try {
    // Reintentos / recuperación: no descargar fuera de horario o de retención.
    if (!isAuthorizedSlotStartMin(slot.startMin)) {
      log({ status: "skipped_outside_hours" });
      return;
    }
    if (!isWithinReplayRetention(slot.date, slot.startMin)) {
      log({ status: "skipped_expired_retention" });
      return;
    }

    if (await r2ObjectExists(objectKey)) {
      markUploaded(slot.date, slot.startMin);
      log({ status: "already_remote" });
      return;
    }

    const rawEnd = slot.startMin + SLOT_MIN;
    const clamped = clampExtractRange(slot.startMin, rawEnd);
    if (!clamped) {
      log({ status: "skipped_empty_after_clamp" });
      return;
    }
    const { from, to } = localRangeIso(
      slot.date,
      clamped.startMin,
      clamped.endMin
    );
    const fromUtcMs = Date.parse(
      civilLocalToUtcIso(slot.date, clamped.startMin)
    );
    const toUtcMs = Date.parse(civilLocalToUtcIso(slot.date, clamped.endMin));

    const extracted = await extractClip({
      reolinkCli: cfg.reolinkCliPath,
      ffmpegPath: cfg.ffmpegPath,
      ffprobePath: cfg.ffprobePath,
      alias: cfg.recorderAlias,
      channel: slot.channel,
      fromLocal: from,
      toLocal: to,
      startUtcMs: Number.isFinite(fromUtcMs) ? fromUtcMs : undefined,
      endUtcMs: Number.isFinite(toUtcMs) ? toUtcMs : undefined,
      outPath: rawPath,
      // Replay / clips: siempre main HD; sub (640×360) solo es preview en vivo.
      stream: "main",
      allowStreamFallback: false,
      maxOutputWidth: 1920,
    });

    if (!extracted.ok || !extracted.clipPath) {
      slot.attempts += 1;
      slot.nextAt = Date.now() + RETRY_BASE_MS * Math.min(8, 2 ** slot.attempts);
      if (slot.attempts < MAX_ATTEMPTS) queue.push(slot);
      log({
        status: "extract_failed",
        error: extracted.error || extracted.detail || "extract_failed",
        attempts: slot.attempts,
        localFrom: from,
        localTo: to,
      });
      return;
    }

    // Encode compacto + faststart (~50–55 MB / 15 min) antes de R2.
    const packed = await remuxWarmCompact(cfg, extracted.clipPath, outPath);
    if (!packed) {
      slot.attempts += 1;
      slot.nextAt = Date.now() + RETRY_BASE_MS * Math.min(8, 2 ** slot.attempts);
      if (slot.attempts < MAX_ATTEMPTS) queue.push(slot);
      log({
        status: "warm_encode_failed",
        attempts: slot.attempts,
      });
      return;
    }
    const uploadPath = outPath;

    const up = await uploadFileToR2(objectKey, uploadPath);
    if (!up.ok) {
      slot.attempts += 1;
      slot.nextAt = Date.now() + RETRY_BASE_MS * Math.min(8, 2 ** slot.attempts);
      if (slot.attempts < MAX_ATTEMPTS) queue.push(slot);
      log({ status: "upload_failed", error: up.error, attempts: slot.attempts });
      return;
    }

    markUploaded(slot.date, slot.startMin);
    // Conservar MP4 local para clips del jugador (evita re-bajar del NVR/R2).
    persistWarmSlotLocally(slot.channel, slot.date, slot.startMin, uploadPath);
    log({ status: "uploaded", byteSize: up.byteSize });
    await runWarmPrune("after_upload", slot.channel);
  } catch (e) {
    slot.attempts += 1;
    slot.nextAt = Date.now() + RETRY_BASE_MS * Math.min(8, 2 ** slot.attempts);
    if (slot.attempts < MAX_ATTEMPTS) queue.push(slot);
    log({
      status: "exception",
      error: e instanceof Error ? e.message : String(e),
      attempts: slot.attempts,
    });
  } finally {
    for (const f of [rawPath, outPath]) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        /* ignore */
      }
    }
    inflight = false;
  }
}

export async function processR2WarmupCycle(
  cfg: ConnectorConfig,
  opts?: { hasDemandJobs?: boolean }
): Promise<{ uploadedMeta: Record<string, unknown> }> {
  if (!isR2Configured()) {
    return { uploadedMeta: { r2WarmEnabled: false } };
  }
  if (opts?.hasDemandJobs) {
    pauseWarmupForDemand(90_000);
  }
  if (!corsEnsured) {
    corsEnsured = true;
    const cors = await ensurePlayerCors();
    console.log(
      JSON.stringify({
        event: "r2_cors",
        ts: new Date().toISOString(),
        ok: cors.ok,
        error: cors.error || null,
      })
    );
  }
  enqueueClosedSlots(cfg);
  await processOne(cfg);
  return { uploadedMeta: buildR2WarmMeta() };
}

export const __test = {
  civilLocalToUtcIso,
  snap,
  label,
  civilParts,
  shiftCivilDate,
  civilDateInTz,
  collectCandidateSlots,
  isAuthorizedSlotStartMin,
  clampExtractRange,
  isWithinReplayRetention,
  DAY_START_MIN,
  DAY_END_MIN,
  SLOT_MIN,
  replayRetentionHours,
  TZ,
};
