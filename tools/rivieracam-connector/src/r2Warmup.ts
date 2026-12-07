/**
 * Pre-carga ("warm-up") de bloques de 15 min a Cloudflare R2.
 * Horario operativo 07:00–23:00 America/Mexico_City.
 * Máximo 1 subida simultánea; cola con reintentos; borra temp tras Put OK.
 */
import fs from "fs";
import path from "path";
import type { ConnectorConfig } from "./config";
import { extractClip } from "./reolinkExtract";
import { tempDir, ensureDirs, connectorHome } from "./paths";
import {
  buildWarmObjectKey,
  clubSlug,
  isR2Configured,
  r2ObjectExists,
  uploadFileToR2,
} from "./r2Client";
import { civilDateInTz, shiftCivilDate, DAY_START_MIN, DAY_END_MIN } from "./vodCoverage";

const SLOT_MIN = 15;
const TZ = "America/Mexico_City";
/** Catch-up: no más de 4 h de slots atrás al arrancar. */
const CATCHUP_SLOTS = 16;
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 30_000;

export type WarmSlot = {
  date: string;
  startMin: number;
  channel: number;
  attempts: number;
  nextAt: number;
};

/** startMin → slots subidos por fecha (persistidos vía heartbeat meta). */
const uploadedByDate = new Map<string, Set<number>>();
const queue: WarmSlot[] = [];
let inflight = false;
let lastEnqueueMs = 0;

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
  // reolink-cli espera civil local sin zona.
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

function enqueueClosedSlots(cfg: ConnectorConfig): void {
  if (!isR2Configured()) return;
  const now = Date.now();
  // Re-evaluar cola como mucho cada 20 s.
  if (now - lastEnqueueMs < 20_000) return;
  lastEnqueueMs = now;

  const { date, minute } = civilParts();
  if (minute < DAY_START_MIN || minute > DAY_END_MIN + SLOT_MIN) {
    // Fuera de operativa: no encolar nuevos (sí drenar cola existente).
    return;
  }

  // Último slot cerrado (el que terminó).
  const closedEnd = snap(minute);
  const closedStart = closedEnd - SLOT_MIN;
  if (closedStart < DAY_START_MIN) return;

  const channel = cfg.channelAllowlist[0] ?? 0;
  const candidates: Array<{ date: string; startMin: number }> = [];

  // Catch-up reciente del día
  for (let i = 0; i < CATCHUP_SLOTS; i++) {
    const startMin = closedStart - i * SLOT_MIN;
    if (startMin < DAY_START_MIN) break;
    candidates.push({ date, startMin });
  }

  // Si acabamos de pasar medianoche operativa, no mezclar ayer aquí
  // (retención R2 lifecycle 48h; el catch-up de hoy basta).

  for (const c of candidates) {
    const uploaded = uploadedByDate.get(c.date);
    if (uploaded && uploaded.has(c.startMin)) continue;
    const slot: WarmSlot = {
      date: c.date,
      startMin: c.startMin,
      channel,
      attempts: 0,
      nextAt: 0,
    };
    if (!alreadyQueued(slot)) queue.push(slot);
  }

  // Priorizar más recientes primero.
  queue.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return b.startMin - a.startMin;
  });
}

async function remuxCopy(
  cfg: ConnectorConfig,
  inputPath: string,
  outputPath: string
): Promise<boolean> {
  const { runCmd } = await import("./runCmd");
  const res = await runCmd(cfg.ffmpegPath, [
    "-y",
    "-i",
    inputPath,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
  return res.code === 0 && fs.existsSync(outputPath);
}

async function processOne(cfg: ConnectorConfig): Promise<void> {
  if (inflight || !isR2Configured()) return;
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
    if (await r2ObjectExists(objectKey)) {
      markUploaded(slot.date, slot.startMin);
      log({ status: "already_remote" });
      return;
    }

    const endMin = slot.startMin + SLOT_MIN;
    const { from, to } = localRangeIso(slot.date, slot.startMin, endMin);
    const fromUtcMs = Date.parse(civilLocalToUtcIso(slot.date, slot.startMin));
    const toUtcMs = Date.parse(civilLocalToUtcIso(slot.date, endMin));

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
      stream: "sub",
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

    let uploadPath = extracted.clipPath;
    // Remux -c copy a faststart si el extract no lo dejó listo.
    if (extracted.clipPath !== outPath) {
      const okCopy = await remuxCopy(cfg, extracted.clipPath, outPath);
      if (okCopy) uploadPath = outPath;
    }

    const up = await uploadFileToR2(objectKey, uploadPath);
    if (!up.ok) {
      slot.attempts += 1;
      slot.nextAt = Date.now() + RETRY_BASE_MS * Math.min(8, 2 ** slot.attempts);
      if (slot.attempts < MAX_ATTEMPTS) queue.push(slot);
      log({ status: "upload_failed", error: up.error, attempts: slot.attempts });
      return;
    }

    markUploaded(slot.date, slot.startMin);
    log({ status: "uploaded", byteSize: up.byteSize });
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

/** Civil YYYY-MM-DD + minutos → ISO UTC usando offset real de America/Mexico_City. */
function civilLocalToUtcIso(date: string, startMin: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  const hh = Math.floor(startMin / 60);
  const mm = startMin % 60;
  // Probar offsets comunes CDMX (−06 / −05) midiendo con Intl.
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
  // Fallback: asumir UTC-6
  return new Date(Date.UTC(y, mo - 1, d, hh + 6, mm, 0)).toISOString();
}

/**
 * Un ciclo: encolar slots cerrados + procesar como máximo 1 subida.
 * Debe llamarse desde processOnce del worker (comparte el loop de 5 s).
 */
export async function processR2WarmupCycle(
  cfg: ConnectorConfig
): Promise<{ uploadedMeta: Record<string, unknown> }> {
  if (!isR2Configured()) {
    return { uploadedMeta: { r2WarmEnabled: false } };
  }
  enqueueClosedSlots(cfg);
  await processOne(cfg);
  return { uploadedMeta: buildR2WarmMeta() };
}

/** Export util para tests. */
export const __test = {
  civilLocalToUtcIso,
  snap,
  label,
  civilParts,
  shiftCivilDate,
  civilDateInTz,
};
