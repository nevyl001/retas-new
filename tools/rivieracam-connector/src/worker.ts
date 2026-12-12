import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  claimJob,
  completeJob,
  failJob,
  getUploadUrl,
  heartbeat,
  listJobs,
  recoverStaleJobs,
} from "./apiClient";
import type { ConnectorConfig } from "./config";
import { applyWatermarkToMp4, probeFile } from "./ffmpeg";
import { blocksCacheDir, ensureDirs, tempDir } from "./paths";
import {
  archiveCoversRange,
  extractClipFromArchive,
  getArchiveWindow,
  pinArchiveRange,
  unpinArchive,
} from "./hlsArchive";
import { buildHlsPublicOrigin, getOrCreateHlsOriginKey } from "./hlsServer";
import { getLiveState, persistLiveStateFile, resolveLivePresence } from "./livePush";
import { extractClip, type ExtractTimings, type VodStream } from "./reolinkExtract";
import { pruneBlockCache } from "./blockCache";
import {
  assertWatermarkLogoAvailable,
  isWatermarkedOrigin,
  maxDurationSecForOrigin,
  PIPELINE_VERSION,
  STALE_CLAIM_MINUTES,
  validateConnectorDuration,
  WATERMARK_VERSION,
} from "./clipPolicy";
import { noteJobProcessing } from "./jobLoopGuard";
import { runCmd } from "./runCmd";
import { processVodCoverageCycle } from "./vodCoverage";
import {
  buildR2WarmMeta,
  hydrateUploadedFromR2,
  pauseWarmupForDemand,
  processR2WarmupCycle,
  pruneR2OnConnectorStart,
} from "./r2Warmup";
import { isR2Configured } from "./r2Client";
import { startLocalRelayRecorder } from "./localRelayRecorder";
import {
  encodeWarmClipFromPrepare,
  extractClipFromWarmSlots,
} from "./clipFromWarmSlots";
import { resolveClipQuality } from "./ffmpeg";

/** Fechas pedidas por la API en el heartbeat anterior (on-demand). */
let pendingCoverageDates: string[] = [];

/** Intervalo del loop de heartbeat / presence (default 30 s). */
function heartbeatIntervalMs(): number {
  const raw = Number(process.env.RIVIERACAM_HEARTBEAT_INTERVAL_MS || 30_000);
  return Math.max(
    5_000,
    Math.min(120_000, Number.isFinite(raw) ? raw : 30_000)
  );
}

/** Forzar meta completo al menos cada 5 min aunque el hash no cambie. */
const FULL_META_MAX_AGE_MS = 300_000;

let lastMetaHash = "";
let lastFullMetaSentAt = 0;

/** Polling de cola de jobs independiente del heartbeat (15s → … → max). */
const JOBS_POLL_MIN_MS = 15_000;
/** Cap idle bajo (default 20s): evita esperas de 60s en cola sin subir a poll 5s. */
const JOBS_POLL_MAX_MS = (() => {
  const raw = Number(process.env.RIVIERACAM_JOBS_POLL_MAX_MS || 20_000);
  return Math.max(
    JOBS_POLL_MIN_MS,
    Math.min(60_000, Number.isFinite(raw) ? raw : 20_000)
  );
})();
/** Mientras meta.fastPollUntil esté activo (clip recién creado). */
const JOBS_FAST_POLL_MS = (() => {
  const raw = Number(process.env.RIVIERACAM_JOBS_FAST_POLL_MS || 1_000);
  return Math.max(500, Math.min(5_000, Number.isFinite(raw) ? raw : 1_000));
})();
let jobsPollIntervalMs = JOBS_POLL_MIN_MS;
let nextHeartbeatAt = 0;
let nextJobsAt = 0;
let lastHadDemandJobs = false;
/** ISO deadline from API; null = backoff normal. */
let fastPollUntilMs = 0;

function isClipFastPollEnabled(): boolean {
  const raw = String(process.env.RIVIERACAM_CLIP_FAST_POLL ?? "true")
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
}

function noteFastPollUntil(iso: string | null | undefined): void {
  if (!isClipFastPollEnabled() || !iso) return;
  const ms = Date.parse(String(iso));
  if (Number.isFinite(ms) && ms > fastPollUntilMs) {
    fastPollUntilMs = ms;
  }
}

function jobsPollDelayMs(now = Date.now()): number {
  if (isClipFastPollEnabled() && now < fastPollUntilMs) {
    return JOBS_FAST_POLL_MS;
  }
  return jobsPollIntervalMs;
}

function isDemandJobOrigin(origin: string): boolean {
  return ["history_mark", "live_mark", "scrub_play", "dvr", "admin_test"].includes(
    origin
  );
}

/** Serialización estable (llaves ordenadas) para hash de meta. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

function hashMeta(meta: Record<string, unknown>): string {
  return crypto.createHash("sha256").update(stableStringify(meta)).digest("hex");
}

async function uploadPut(url: string, filePath: string): Promise<boolean> {
  // Buffer completo: Node fetch + Readable sin `duplex:'half'` lanza
  // worker_exception (visto en clips warm_slot_watermark_onepass).
  // Clips 1080p ~15–20 MB caben bien en memoria.
  const body = fs.readFileSync(filePath);
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(body.length),
    },
    body,
  });
  return res.ok;
}

function sha256File(filePath: string): string {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(filePath));
  return h.digest("hex");
}

export async function runDoctor(cfg: ConnectorConfig): Promise<number> {
  ensureDirs();
  const lines: string[] = [];
  lines.push(`apiBase=${cfg.apiBase}`);
  lines.push(`clubId=${cfg.clubId}`);
  lines.push(`connectorId=${cfg.connectorId}`);
  lines.push(`recorderAlias=${cfg.recorderAlias}`);

  const hb = await heartbeat(cfg, {
    doctor: true,
    recorderAlias: cfg.recorderAlias,
    channels: cfg.channelAllowlist.map((n) => ({
      index: n,
      name: `Canal ${n}`,
    })),
    aliases: [cfg.recorderAlias],
  });
  lines.push(`heartbeat=${hb.ok ? "ok" : "fail"}`);

  const ping = await runCmd(cfg.reolinkCliPath, [
    "-c",
    cfg.recorderAlias,
    "ping",
  ]);
  lines.push(`reolink_ping=${ping.code === 0 ? "ok" : "fail"}`);

  const ff = await runCmd(cfg.ffmpegPath, ["-version"]);
  lines.push(`ffmpeg=${ff.code === 0 ? "ok" : "fail"}`);
  const fp = await runCmd(cfg.ffprobePath, ["-version"]);
  lines.push(`ffprobe=${fp.code === 0 ? "ok" : "fail"}`);
  const logo = assertWatermarkLogoAvailable();
  lines.push(`watermark_logo=${logo.ok ? "ok" : "missing"}`);

  console.log(lines.join("\n"));
  return hb.ok && ping.code === 0 && ff.code === 0 && fp.code === 0 && logo.ok
    ? 0
    : 1;
}

let lastStaleSweepMs = 0;

function clipStreamChoice(opts?: { preferHd?: boolean }): VodStream {
  // Override explícito gana.
  const env = String(process.env.RIVIERACAM_CLIP_STREAM || "")
    .trim()
    .toLowerCase();
  if (env === "main" || env === "sub") return env;
  // Clips / marca de agua: siempre main (nunca sub 640×360 del preview en vivo).
  if (opts?.preferHd) return "main";
  // Scrub/preview sin HD: sub por defecto (rápido). Forzar main con
  // RIVIERACAM_CLIP_FAST_USE_SUB=false.
  const fastSub = String(process.env.RIVIERACAM_CLIP_FAST_USE_SUB ?? "true")
    .trim()
    .toLowerCase();
  if (
    resolveClipQuality() === "fast" &&
    fastSub !== "false" &&
    fastSub !== "0"
  ) {
    return "sub";
  }
  return "main";
}

/** Ancho objetivo ≈1080p (sin upscale si la fuente es menor). */
const CLIP_HD_MAX_WIDTH = 1920;

function staleClaimMinutes(): number {
  const raw = Number(
    process.env.RIVIERACAM_STALE_CLAIM_MIN || STALE_CLAIM_MINUTES
  );
  return Math.max(
    1,
    Math.min(120, Number.isFinite(raw) ? raw : STALE_CLAIM_MINUTES)
  );
}

function jobTimeoutMs(): number {
  const raw = Number(process.env.RIVIERACAM_JOB_TIMEOUT_MS || 480_000);
  return Math.max(
    30_000,
    Math.min(1_800_000, Number.isFinite(raw) ? raw : 480_000)
  );
}

function logJobMetric(payload: Record<string, unknown>): void {
  // Log estructurado de una línea (sin credenciales, tokens ni URLs firmadas).
  console.log(
    JSON.stringify({
      event: "clip_job",
      ts: new Date().toISOString(),
      ...payload,
    })
  );
}

function withJobTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error("job_timeout");
      (err as Error & { code?: string }).code = "job_timeout";
      reject(err);
    }, timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

export async function processOnce(cfg: ConnectorConfig): Promise<void> {
  ensureDirs();
  const now = Date.now();
  const doHeartbeat = now >= nextHeartbeatAt;
  const doJobs = now >= nextJobsAt;
  if (!doHeartbeat && !doJobs) return;

  // Una sola consulta de cola por ciclo de jobs (backoff 15→30→60s si vacía;
  // 2 s mientras fastPollUntil esté armado por un clip recién creado).
  let jobs: Awaited<ReturnType<typeof listJobs>>["jobs"] = [];
  if (doJobs) {
    const listed = await listJobs(cfg);
    jobs = listed.jobs;
    noteFastPollUntil(listed.fastPollUntil);
    // Si hay cola, forzar ventana fast aunque la API no mande ISO.
    if (listed.hasPendingJobs || jobs.length > 0) {
      noteFastPollUntil(new Date(Date.now() + 120_000).toISOString());
    }
    lastHadDemandJobs = jobs.some((j) =>
      isDemandJobOrigin(String(j.origin || "dvr"))
    );
    if (jobs.length === 0) {
      jobsPollIntervalMs = Math.min(
        JOBS_POLL_MAX_MS,
        Math.max(JOBS_POLL_MIN_MS, jobsPollIntervalMs * 2)
      );
    } else {
      jobsPollIntervalMs = JOBS_POLL_MIN_MS;
    }
    nextJobsAt = Date.now() + jobsPollDelayMs();
  }

  if (doHeartbeat) {
  const live = getLiveState();
  if (live.running) persistLiveStateFile();
  const presence = resolveLivePresence();
  const cfMode = presence.mode === "cf_stream";
  const rawPublic =
    presence.hlsPublicBase ||
    String(process.env.RIVIERACAM_HLS_PUBLIC_BASE || "").trim() ||
    null;
  // En modo CF no publicar base de túnel: el origen es Stream, no localhost.run.
  const hlsPublic =
    !cfMode && rawPublic
      ? buildHlsPublicOrigin(rawPublic, getOrCreateHlsOriginKey())
      : null;
  const requestedThisCycle = [...pendingCoverageDates];
  const coverageCycle = await processVodCoverageCycle(cfg, {
    timeZone: "America/Mexico_City",
    requestedDates: requestedThisCycle,
  });
  const vodCoverage = coverageCycle.today;
  const vodCoverageByDate: Record<string, unknown> = {};
  for (const [date, day] of Object.entries(coverageCycle.byDate)) {
    vodCoverageByDate[date] = {
      date: day.date,
      alias: day.alias,
      channel: day.channel,
      fetchedAt: new Date(day.fetchedAt).toISOString(),
      fileCount: day.fileCount,
      segments: day.segments,
      ...(day.error ? { error: day.error } : {}),
    };
  }

  const hasDemandJobs = lastHadDemandJobs;

  // Pre-carga R2 (máx. 1 subida/ciclo). Se pausa si hay petición manual/scrub.
  let r2WarmMeta: Record<string, unknown> = { r2WarmEnabled: false };
  try {
    const warm = await processR2WarmupCycle(cfg, { hasDemandJobs });
    r2WarmMeta = warm.uploadedMeta;
  } catch (e) {
    console.error("r2_warmup_error", e instanceof Error ? e.message : e);
    r2WarmMeta = buildR2WarmMeta();
  }

  // Meta base (siempre). Live presence: no marcar offline desde un worker de
  // jobs si el LaunchAgent aún emite — eso apagaba el directo en producción.
  const meta: Record<string, unknown> = {
    recorderAlias: cfg.recorderAlias,
    aliases: [cfg.recorderAlias],
    capabilities: [PIPELINE_VERSION, WATERMARK_VERSION],
    channels: cfg.channelAllowlist.map((n) => ({
      index: n,
      name: `Canal ${n}`,
    })),
    platform: process.platform,
    vodCoverage: vodCoverage
      ? {
          date: vodCoverage.date,
          alias: vodCoverage.alias,
          channel: vodCoverage.channel,
          fetchedAt: new Date(vodCoverage.fetchedAt).toISOString(),
          fileCount: vodCoverage.fileCount,
          segments: vodCoverage.segments,
        }
      : null,
    vodCoverageByDate,
    recordedDates: coverageCycle.recordedDates,
    // Fechas ya inventariadas — el merge del heartbeat las saca de la cola
    // sin borrar pedidos nuevos que lleguen en paralelo.
    vodCoverageAckDates: Array.from(
      new Set([
        ...requestedThisCycle,
        ...(vodCoverage ? [vodCoverage.date] : []),
      ])
    ),
    ...r2WarmMeta,
  };

  if (presence.running) {
    meta.liveState = "live";
    meta.streamProfile = presence.profile;
    meta.latencyEstimateMs = presence.latencyEstimateMs;
    meta.liveChannel = presence.channel;
    meta.liveInputId = cfg.cfStreamLiveInputId || "pilot_local_hls";
    meta.liveMode = presence.mode;
    meta.hlsPublicBase = hlsPublic;
    meta.liveError = presence.error;
    meta.hlsWindow = cfMode ? null : getArchiveWindow();
  } else if (!presence.deferOffline) {
    meta.liveState = "offline";
    meta.streamProfile = presence.profile;
    meta.latencyEstimateMs = presence.latencyEstimateMs;
    meta.liveChannel = presence.channel;
    meta.liveInputId = cfg.cfStreamLiveInputId || "pilot_local_hls";
    meta.liveMode = presence.mode;
    meta.hlsPublicBase = null;
    meta.liveError = presence.error;
    meta.hlsWindow = null;
  }

  const metaHash = hashMeta(meta);
  const needFullMeta =
    !lastMetaHash ||
    metaHash !== lastMetaHash ||
    Date.now() - lastFullMetaSentAt >= FULL_META_MAX_AGE_MS;
  const hb = needFullMeta
    ? await heartbeat(cfg, { meta })
    : await heartbeat(cfg, { presenceOnly: true });
  if (hb.ok && needFullMeta) {
    lastMetaHash = metaHash;
    lastFullMetaSentAt = Date.now();
  }
  pendingCoverageDates = Array.isArray(hb.vodCoverageRequests)
    ? hb.vodCoverageRequests.filter((d) => typeof d === "string")
    : [];
  noteFastPollUntil(hb.fastPollUntil);
  // Si la API armó fast-poll (clip nuevo), no esperar el backoff de jobs.
  if (isClipFastPollEnabled() && Date.now() < fastPollUntilMs) {
    nextJobsAt = Math.min(nextJobsAt || Date.now(), Date.now());
  }

  if (Date.now() - lastStaleSweepMs >= 5 * 60 * 1000) {
    lastStaleSweepMs = Date.now();
    try {
      const rec = await recoverStaleJobs(cfg, {
        onStartup: false,
        staleMinutes: staleClaimMinutes(),
      });
      if (rec.recoveredCount > 0) {
        logJobMetric({
          event: "stale_claims_recovered",
          recoveredCount: rec.recoveredCount,
          staleMinutes: staleClaimMinutes(),
        });
      }
    } catch {
      /* no interrumpir el ciclo */
    }
  }

  nextHeartbeatAt = Date.now() + heartbeatIntervalMs();
  } // end doHeartbeat

  // Concurrencia = 1 trabajo pesado a la vez en la Mac; la API ya entrega clips
  // de descarga priorizados por encima de scrub_play.
  for (const job of jobs) {
    pauseWarmupForDemand(90_000);
    if (!cfg.channelAllowlist.includes(job.channel)) {
      await failJob(cfg, job.id, "channel_not_allowed");
      continue;
    }
    if (job.recorderAlias && job.recorderAlias !== cfg.recorderAlias) {
      continue;
    }

    const loopGuard = noteJobProcessing(job.id);
    if (loopGuard.blocked) {
      if (loopGuard.shouldLog) {
        logJobMetric({
          event: "job_loop_guard",
          jobId: job.id,
          origin: String(job.origin || "dvr"),
          status: "ignored",
          count: loopGuard.count,
          message: "mismo jobId procesado demasiado seguido; se ignora",
        });
      }
      continue;
    }

    const claimed = await claimJob(cfg, job.id);
    if (!claimed) continue;

    const jobStartTs = Date.now();
    const tCreatedMs = job.createdAt ? Date.parse(job.createdAt) : NaN;
    const tPickedMs = jobStartTs;
    const origin = String(job.origin || "dvr");
    const requiresWatermark =
      typeof job.requiresWatermark === "boolean"
        ? job.requiresWatermark
        : isWatermarkedOrigin(origin);
    const rawPath = path.join(tempDir(), `${job.id}.raw.mp4`);
    const outPath = path.join(tempDir(), `${job.id}.mp4`);

    let timings: ExtractTimings | undefined;
    let watermarkMs = 0;
    let uploadMs = 0;
    let streamUsed: string | undefined;
    let modeUsed: string | undefined;
    let tSegmentsDoneMs = 0;
    let tFfmpegDoneMs = 0;
    let tUploadedMs = 0;

    try {
      const startMs = Date.parse(job.startAt);
      const endMs = Date.parse(job.endAt);
      const durCheck = validateConnectorDuration(
        startMs,
        endMs,
        maxDurationSecForOrigin(origin)
      );
      if (!durCheck.ok) {
        await failJob(cfg, job.id, durCheck.errorCode, durCheck.errorMessage);
        logJobMetric({
          jobId: job.id,
          origin,
          status: "failed",
          errorCode: durCheck.errorCode,
          totalMs: Date.now() - jobStartTs,
        });
        continue;
      }

      // Verificación temprana del logo: nunca extraer ni entregar un clip de descarga sin marca de agua.
      if (requiresWatermark) {
        const logoPre = assertWatermarkLogoAvailable();
        if (!logoPre.ok) {
          await failJob(cfg, job.id, logoPre.errorCode, logoPre.errorMessage);
          logJobMetric({
            jobId: job.id,
            origin,
            status: "failed",
            errorCode: logoPre.errorCode,
            totalMs: Date.now() - jobStartTs,
          });
          continue;
        }
      }

      const workResult = await withJobTimeout(
        (async () => {
          const baseTarget = requiresWatermark ? rawPath : outPath;
          let basePath: string | undefined;
          let probe: {
            durationSec?: number;
            audioCodec?: string | null;
            width?: number;
            height?: number;
          } | null | undefined;

          // Prefetch de URL de subida en paralelo con el encode (ahorra 0.5–2 s).
          const uploadUrlPromise = getUploadUrl(cfg, job.id);

          // HLS local es 360p sin audio (-an). No usarlo para descargas del jugador
          // (requieren AAC audible). Sí sirve para scrub interno reciente.
          const preferHdExport = requiresWatermark;
          if (!preferHdExport && archiveCoversRange(startMs, endMs)) {
            pinArchiveRange(job.id, startMs, endMs);
            const hls = await extractClipFromArchive({
              ffmpegPath: cfg.ffmpegPath,
              ffprobePath: cfg.ffprobePath,
              startMs,
              endMs,
              outPath: baseTarget,
              jobId: job.id,
            });
            if (hls.ok && hls.clipPath) {
              basePath = hls.clipPath;
              probe = hls.probe;
              modeUsed =
                hls.coverage === "partial" ? "hls_partial_gaps" : "hls_archive";
              streamUsed = "hls";
            } else if (hls.error && hls.error !== "outside_hls_window") {
              return {
                ok: false as const,
                errorCode: hls.error,
                errorMessage: hls.detail,
              };
            }
          }

          // Preferir slots warm 15 min (disco/R2) frente al bloque horario NVR.
          // Un solo slot + watermark → trim+sello en 1 encode (evita 15s más lento que 45s).
          let alreadyWatermarked = false;
          if (!basePath && preferHdExport) {
            const warmPrep = await extractClipFromWarmSlots({
              ffmpegPath: cfg.ffmpegPath,
              ffprobePath: cfg.ffprobePath,
              channel: job.channel,
              startUtcMs: startMs,
              endUtcMs: endMs,
              outPath: baseTarget,
              prepareOnly: true,
            });
            const prep = warmPrep.prepare;
            if (
              warmPrep.ok &&
              prep &&
              prep.slots.length === 1 &&
              requiresWatermark
            ) {
              const slot = prep.slots[0];
              const ssFirst = Math.max(
                0,
                (prep.startUtcMs - prep.firstSlotStartUtc) / 1000
              );
              const wmOne = await applyWatermarkToMp4({
                ffmpegPath: cfg.ffmpegPath,
                ffprobePath: cfg.ffprobePath,
                inputPath: slot.path,
                outputPath: outPath,
                startOffsetSec: ssFirst,
                durationSec: prep.durationSec,
              });
              watermarkMs = wmOne.watermarkMs || 0;
              if (!wmOne.ok) {
                return {
                  ok: false as const,
                  errorCode: wmOne.errorCode || "watermark_ffmpeg_failed",
                  errorMessage: wmOne.error,
                };
              }
              basePath = outPath;
              probe = wmOne.probe;
              alreadyWatermarked = true;
              modeUsed = "warm_slot_watermark_onepass";
              streamUsed = warmPrep.timings?.source || "warm";
              timings = {
                searchMs: 0,
                downloadMs: warmPrep.timings?.downloadMs || 0,
                demuxMs: 0,
                encodeMs: watermarkMs,
                cacheHits: warmPrep.timings?.slotsFromCache || 0,
                blocksDownloaded: warmPrep.timings?.slotsDownloaded || 0,
                blocksUsed: warmPrep.timings?.slotsRequested || 0,
              };
              (timings as ExtractTimings & Record<string, unknown>).slotsRequested =
                warmPrep.timings?.slotsRequested;
              (timings as ExtractTimings & Record<string, unknown>).bytesDownloaded =
                warmPrep.timings?.bytesDownloaded;
              (timings as ExtractTimings & Record<string, unknown>).concurrency =
                warmPrep.timings?.concurrency;
              (timings as ExtractTimings & Record<string, unknown>).effectiveMBps =
                warmPrep.timings?.effectiveMBps;
              (timings as ExtractTimings & Record<string, unknown>).downloadSource =
                warmPrep.timings?.source;
            } else if (warmPrep.ok && prep) {
              const warm = await encodeWarmClipFromPrepare({
                ffmpegPath: cfg.ffmpegPath,
                ffprobePath: cfg.ffprobePath,
                prepare: prep,
                outPath: baseTarget,
                skipDecodeSmoke: requiresWatermark,
                downloadMs: warmPrep.timings?.downloadMs,
                slotsFromCache: warmPrep.timings?.slotsFromCache,
                slotsDownloaded: warmPrep.timings?.slotsDownloaded,
                bytesDownloaded: warmPrep.timings?.bytesDownloaded,
                concurrency: warmPrep.timings?.concurrency,
                source: warmPrep.timings?.source,
              });
              if (warm.ok && warm.clipPath) {
                basePath = warm.clipPath;
                probe = warm.probe;
                modeUsed =
                  prep.slots.length > 1
                    ? "warm_slot_trim_multi"
                    : "warm_slot_trim";
                streamUsed = warm.timings?.source || "warm";
                timings = {
                  searchMs: 0,
                  downloadMs: warm.timings?.downloadMs || 0,
                  demuxMs: 0,
                  encodeMs: warm.timings?.encodeMs || 0,
                  cacheHits: warm.timings?.slotsFromCache || 0,
                  blocksDownloaded: warm.timings?.slotsDownloaded || 0,
                  blocksUsed: warm.timings?.slotsRequested || 0,
                };
                (timings as ExtractTimings & Record<string, unknown>).slotsRequested =
                  warm.timings?.slotsRequested;
                (timings as ExtractTimings & Record<string, unknown>).bytesDownloaded =
                  warm.timings?.bytesDownloaded;
                (timings as ExtractTimings & Record<string, unknown>).concurrency =
                  warm.timings?.concurrency;
                (timings as ExtractTimings & Record<string, unknown>).effectiveMBps =
                  warm.timings?.effectiveMBps;
                (timings as ExtractTimings & Record<string, unknown>).downloadSource =
                  warm.timings?.source;
              } else if (requiresWatermark) {
                // Cloud-only: no degradar a NVR si ya resolvimos slots R2.
                return {
                  ok: false as const,
                  errorCode: warm.error || "warm_encode_failed",
                  errorMessage:
                    warm.error ||
                    "No se pudo preparar el clip desde la nube. Reintenta.",
                };
              }
            }
          }

          if (!basePath) {
            return {
              ok: false as const,
              errorCode: "warm_slot_missing",
              errorMessage:
                "El clip se arma desde los bloques locales del relay. No hay bloque para ese tramo.",
            };
          }

          if (!basePath) {
            const scrub = origin === "scrub_play";
            const preferredStream: VodStream = scrub
              ? "sub"
              : clipStreamChoice({ preferHd: preferHdExport });
            const extracted = await extractClip({
              reolinkCli: cfg.reolinkCliPath,
              ffmpegPath: cfg.ffmpegPath,
              ffprobePath: cfg.ffprobePath,
              alias: cfg.recorderAlias,
              channel: job.channel,
              fromLocal: job.localFrom,
              toLocal: job.localTo,
              startUtcMs: startMs,
              endUtcMs: endMs,
              outPath: baseTarget,
              stream: preferredStream,
              // Clips HD: nunca degradar a sub (640×360). Scrub sí puede usar sub.
              allowStreamFallback:
                !scrub && !preferHdExport && preferredStream === "main",
              maxOutputWidth: preferHdExport ? CLIP_HD_MAX_WIDTH : undefined,
            });
            timings = extracted.timings;
            streamUsed = extracted.streamUsed || preferredStream;
            modeUsed = extracted.mode;

            if (!extracted.ok || !extracted.clipPath) {
              return {
                ok: false as const,
                errorCode:
                  extracted.error === "nvr_unreachable" ||
                  extracted.error === "no_recordings_in_window"
                    ? extracted.error
                    : extracted.manualReferenceRequired
                      ? "manual_reference_required"
                      : extracted.error || "extract_failed",
                errorMessage: extracted.detail || extracted.error,
              };
            }
            basePath = extracted.clipPath;
            probe = extracted.probe;
            tSegmentsDoneMs = Date.now();
            tFfmpegDoneMs = Date.now();
          } else if (basePath) {
            tSegmentsDoneMs = Date.now();
            tFfmpegDoneMs = Date.now();
          }

          if (
            preferHdExport &&
            probe &&
            !probe.audioCodec
          ) {
            return {
              ok: false as const,
              errorCode: "audio_missing",
              errorMessage:
                "El MP4 quedó sin audio. El NVR puede tener la pista en el bloque original (05wb); reintenta o regenera el tramo desde la cámara.",
            };
          }

          let finalPath = basePath;
          if (requiresWatermark && !alreadyWatermarked) {
            const wm = await applyWatermarkToMp4({
              ffmpegPath: cfg.ffmpegPath,
              ffprobePath: cfg.ffprobePath,
              inputPath: basePath,
              outputPath: outPath,
            });
            watermarkMs = wm.watermarkMs || 0;
            if (!wm.ok) {
              return {
                ok: false as const,
                errorCode: wm.errorCode || "watermark_ffmpeg_failed",
                errorMessage: wm.error,
              };
            }
            finalPath = outPath;
            probe = wm.probe;
            tFfmpegDoneMs = Date.now();
          } else if (alreadyWatermarked) {
            finalPath = outPath;
            tFfmpegDoneMs = Date.now();
          }

          // Subida inmediata al terminar FFmpeg (URL ya pedida en paralelo).
          const tUp = Date.now();
          const up = await uploadUrlPromise;
          if (!up) {
            return {
              ok: false as const,
              errorCode: "upload_url_failed",
              errorMessage: "No se pudo obtener URL firmada de subida",
            };
          }
          const putOk = await uploadPut(up.uploadUrl, finalPath);
          uploadMs = Date.now() - tUp;
          tUploadedMs = Date.now();
          if (!putOk) {
            return {
              ok: false as const,
              errorCode: "upload_put_failed",
              errorMessage: "Falló la subida del MP4 a Storage",
            };
          }

          const finalProbe =
            probe || (await probeFile(cfg.ffprobePath, finalPath));
          const byteSize = fs.statSync(finalPath).size;
          const queueWaitMs = Number.isFinite(tCreatedMs)
            ? Math.max(0, tPickedMs - tCreatedMs)
            : undefined;
          const fetchMs = timings?.downloadMs;
          const ffmpegSum =
            (Number(timings?.encodeMs) || 0) + (Number(watermarkMs) || 0);
          const ffmpegMs = ffmpegSum > 0 ? ffmpegSum : undefined;
          const totalMs = Date.now() - jobStartTs;
          const stageTimings = {
            t_created: Number.isFinite(tCreatedMs) ? tCreatedMs : undefined,
            t_picked: tPickedMs,
            t_segments_done: tSegmentsDoneMs || undefined,
            t_ffmpeg_done: tFfmpegDoneMs || undefined,
            t_uploaded: tUploadedMs || undefined,
            t_client_ready: Date.now(),
            pickLagMs: queueWaitMs,
            queueWaitMs,
            fetchMs,
            downloadMs: fetchMs,
            encodeMs: timings?.encodeMs,
            ffmpegMs,
            watermarkMs,
            uploadMs,
            totalMs,
          };
          console.log(
            JSON.stringify({
              event: "clip_timings",
              jobId: job.id,
              origin,
              ...stageTimings,
            })
          );
          const ok = await completeJob(cfg, {
            jobId: job.id,
            storagePath: up.storagePath,
            durationMs: finalProbe?.durationSec
              ? Math.round(finalProbe.durationSec * 1000)
              : undefined,
            byteSize,
            sha256: sha256File(finalPath),
            pipelineVersion: PIPELINE_VERSION,
            watermarkVersion: requiresWatermark ? WATERMARK_VERSION : undefined,
            timings: stageTimings,
          });
          if (!ok) {
            return {
              ok: false as const,
              errorCode: "complete_failed",
              errorMessage: "No se pudo confirmar el clip listo",
            };
          }

          return {
            ok: true as const,
            durationSec: finalProbe?.durationSec,
            byteSize,
            stageTimings,
          };
        })(),
        jobTimeoutMs()
      );

      unpinArchive(job.id);
      if (!workResult.ok) {
        await failJob(
          cfg,
          job.id,
          workResult.errorCode,
          workResult.errorMessage
        );
        logJobMetric({
          jobId: job.id,
          origin,
          status: "failed",
          mode: modeUsed,
          stream: streamUsed,
          requiresWatermark,
          errorCode: workResult.errorCode,
          ...(timings || {}),
          watermarkMs,
          uploadMs,
          totalMs: Date.now() - jobStartTs,
        });
      } else {
        logJobMetric({
          jobId: job.id,
          origin,
          status: "ready",
          mode: modeUsed,
          stream: streamUsed,
          requiresWatermark,
          ...(timings || {}),
          outDurationSec: workResult.durationSec,
          byteSize: workResult.byteSize,
          ...(workResult.stageTimings || {
            watermarkMs,
            uploadMs,
          }),
          totalMs: Date.now() - jobStartTs,
        });
      }
    } catch (e) {
      unpinArchive(job.id);
      const errMsg = e instanceof Error ? e.message : String(e);
      const errCode =
        e instanceof Error &&
        (e as Error & { code?: string }).code === "job_timeout"
          ? "job_timeout"
          : "worker_exception";
      console.error(
        JSON.stringify({
          event: "clip_job_exception",
          ts: new Date().toISOString(),
          jobId: job.id,
          origin,
          mode: modeUsed,
          errorCode: errCode,
          message: errMsg,
        })
      );
      await failJob(cfg, job.id, errCode, errMsg);
      logJobMetric({
        jobId: job.id,
        origin,
        status: "failed",
        mode: modeUsed,
        stream: streamUsed,
        requiresWatermark,
        errorCode: errCode,
        ...(timings || {}),
        watermarkMs,
        uploadMs,
        totalMs: Date.now() - jobStartTs,
      });
    } finally {
      for (const f of [rawPath, outPath]) {
        try {
          fs.rmSync(f, { force: true });
        } catch {
          /* ignore */
        }
      }
    }
  }
}

export async function runLoop(cfg: ConnectorConfig): Promise<void> {
  console.log(
    JSON.stringify({
      event: "connector_started",
      ts: new Date().toISOString(),
      r2Configured: isR2Configured(),
    })
  );
  ensureDirs();
  startLocalRelayRecorder(cfg);
  // Limpieza inicial de caché y recuperación de jobs colgados por reinicio previo.
  try {
    const pruned = pruneBlockCache(blocksCacheDir());
    if (pruned.removedFiles > 0) {
      logJobMetric({ event: "cache_pruned_startup", ...pruned });
    }
  } catch {
    /* ignore */
  }
  // Poda circular R2 (40 h / ~9 GB) al arrancar — sin tocar Supabase.
  try {
    await pruneR2OnConnectorStart(cfg.channelAllowlist[0] ?? 0);
  } catch (e) {
    console.error("r2_prune_startup_error", e instanceof Error ? e.message : e);
  }
  try {
    const rec = await recoverStaleJobs(cfg, {
      onStartup: true,
      staleMinutes: staleClaimMinutes(),
    });
    lastStaleSweepMs = Date.now();
    logJobMetric({
      event: "stale_claims_startup",
      recoveredCount: rec.recoveredCount,
      staleMinutes: staleClaimMinutes(),
    });
  } catch (e) {
    console.error("stale_recover_error", e instanceof Error ? e.message : e);
  }
  nextHeartbeatAt = 0;
  nextJobsAt = 0;
  jobsPollIntervalMs = JOBS_POLL_MIN_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await processOnce(cfg);
    } catch (e) {
      console.error("loop_error", e instanceof Error ? e.message : e);
    }
    const wakeAt = Math.min(
      nextHeartbeatAt || Date.now() + heartbeatIntervalMs(),
      nextJobsAt || Date.now() + jobsPollDelayMs()
    );
    const waitMs = Math.max(500, wakeAt - Date.now());
    await new Promise((r) => setTimeout(r, waitMs));
  }
}
