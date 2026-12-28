import { log as writeLog } from "node:console";
import { nextQueueDelay } from "./jobsBackoff";
/**
 * Clip jobs multi-club: un ConnectorConfig por club con token en endpoints.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { CameraEndpoint } from "./cameraCatalog";
import type { HubConfig } from "./hubConfig";
import type { ConnectorConfig } from "./config";
import {
  claimJob,
  completeJob,
  failJob,
  getUploadUrl,
  listJobs,
  recoverStaleJobs,
  type RemoteJob,
} from "./apiClient";
import {
  applyWatermarkToMp4,
} from "./ffmpeg";
import {
  encodeWarmClipFromPrepare,
  extractClipFromWarmSlots,
} from "./clipFromWarmSlots";
import { assertWatermarkLogoAvailable, PIPELINE_VERSION, WATERMARK_VERSION } from "./clipPolicy";
import { ensureDirs, tempDir } from "./paths";

function log(event: string, extra: Record<string, unknown>): void {
  writeLog(
    JSON.stringify({ event, ts: new Date().toISOString(), ...extra })
  );
}

function cfgForClub(
  hub: HubConfig,
  ep: CameraEndpoint
): ConnectorConfig | null {
  if (!ep.connectorToken || !ep.connectorId) return null;
  return {
    apiBase: hub.apiBase,
    clubId: ep.clubId,
    connectorId: ep.connectorId,
    token: ep.connectorToken,
    recorderAlias: `${ep.clubSlug}-hub`,
    reolinkCliPath: hub.reolinkCliPath,
    ffmpegPath: hub.ffmpegPath,
    ffprobePath: hub.ffprobePath,
    channelAllowlist: [ep.channel],
  };
}

/** Agrupa endpoints por club (un token por club). */
export function clubConfigsFromEndpoints(
  hub: HubConfig,
  endpoints: CameraEndpoint[]
): ConnectorConfig[] {
  const byClub = new Map<string, ConnectorConfig>();
  for (const ep of endpoints) {
    if (byClub.has(ep.clubId)) continue;
    const cfg = cfgForClub(hub, ep);
    if (cfg) byClub.set(ep.clubId, cfg);
  }
  return [...byClub.values()];
}

async function uploadPut(url: string, filePath: string): Promise<boolean> {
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
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

async function processHubJob(
  hub: HubConfig,
  cfg: ConnectorConfig,
  job: RemoteJob,
  clubSlug: string
): Promise<void> {
  const origin = String(job.origin || "dvr");
  const requiresWatermark =
    typeof job.requiresWatermark === "boolean"
      ? job.requiresWatermark
      : origin !== "scrub_play";
  const startMs = Date.parse(job.startAt);
  const endMs = Date.parse(job.endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    await failJob(cfg, job.id, "bad_window", "Ventana de clip inválida");
    return;
  }

  if (requiresWatermark) {
    const logo = assertWatermarkLogoAvailable();
    if (!logo.ok) {
      await failJob(cfg, job.id, logo.errorCode, logo.errorMessage);
      return;
    }
  }

  const claimed = await claimJob(cfg, job.id);
  if (!claimed) return;

  ensureDirs();
  const work = path.join(tempDir(), `hub-job-${job.id}`);
  fs.mkdirSync(work, { recursive: true });
  const outPath = path.join(work, "clip.mp4");
  const rawPath = path.join(work, "raw.mp4");

  try {
    const uploadUrlPromise = getUploadUrl(cfg, job.id);
    let outFile: string | null = null;
    let durationMs = Math.round(endMs - startMs);

    if (requiresWatermark) {
      const warmPrep = await extractClipFromWarmSlots({
        ffmpegPath: hub.ffmpegPath,
        ffprobePath: hub.ffprobePath,
        channel: job.channel,
        startUtcMs: startMs,
        endUtcMs: endMs,
        outPath: rawPath,
        prepareOnly: true,
        clubSlug,
        timeZone: hub.slotTimeZone,
      });
      const prep = warmPrep.prepare;
      if (warmPrep.ok && prep && prep.slots.length === 1) {
        const slot = prep.slots[0];
        const ssFirst = Math.max(
          0,
          (prep.startUtcMs - prep.firstSlotStartUtc) / 1000
        );
        const wm = await applyWatermarkToMp4({
          ffmpegPath: hub.ffmpegPath,
          ffprobePath: hub.ffprobePath,
          inputPath: slot.path,
          outputPath: outPath,
          startOffsetSec: ssFirst,
          durationSec: prep.durationSec,
        });
        if (!wm.ok) {
          await failJob(
            cfg,
            job.id,
            wm.errorCode || "watermark_ffmpeg_failed",
            wm.error
          );
          return;
        }
        outFile = outPath;
        if (wm.probe?.durationSec) {
          durationMs = Math.round(wm.probe.durationSec * 1000);
        }
      } else if (warmPrep.ok && prep) {
        const warm = await encodeWarmClipFromPrepare({
          ffmpegPath: hub.ffmpegPath,
          ffprobePath: hub.ffprobePath,
          prepare: prep,
          outPath: rawPath,
          skipDecodeSmoke: true,
        });
        if (!warm.ok || !warm.clipPath) {
          await failJob(
            cfg,
            job.id,
            warm.error || "warm_encode_failed",
            "No se pudo preparar el clip desde R2"
          );
          return;
        }
        const wm = await applyWatermarkToMp4({
          ffmpegPath: hub.ffmpegPath,
          ffprobePath: hub.ffprobePath,
          inputPath: warm.clipPath,
          outputPath: outPath,
        });
        if (!wm.ok) {
          await failJob(
            cfg,
            job.id,
            wm.errorCode || "watermark_ffmpeg_failed",
            wm.error
          );
          return;
        }
        outFile = outPath;
      } else {
        await failJob(
          cfg,
          job.id,
          warmPrep.error || "warm_slots_missing",
          "Slot warm no disponible en R2"
        );
        return;
      }
    } else {
      const warm = await extractClipFromWarmSlots({
        ffmpegPath: hub.ffmpegPath,
        ffprobePath: hub.ffprobePath,
        channel: job.channel,
        startUtcMs: startMs,
        endUtcMs: endMs,
        outPath,
        clubSlug,
        timeZone: hub.slotTimeZone,
      });
      if (!warm.ok || !warm.clipPath) {
        await failJob(
          cfg,
          job.id,
          warm.error || "warm_slots_missing",
          "Slot warm no disponible"
        );
        return;
      }
      outFile = warm.clipPath;
    }

    const upload = await uploadUrlPromise;
    if (!upload || !outFile) {
      await failJob(cfg, job.id, "upload_url_failed", "Sin URL firmada");
      return;
    }
    const okUp = await uploadPut(upload.uploadUrl, outFile);
    if (!okUp) {
      await failJob(cfg, job.id, "upload_failed", "Falló PUT a Storage");
      return;
    }
    const byteSize = fs.statSync(outFile).size;
    await completeJob(cfg, {
      jobId: job.id,
      storagePath: upload.storagePath,
      durationMs,
      byteSize,
      sha256: sha256File(outFile),
      pipelineVersion: PIPELINE_VERSION,
      watermarkVersion: requiresWatermark ? WATERMARK_VERSION : undefined,
    });
    log("hub_clip_complete", {
      jobId: job.id,
      clubId: cfg.clubId,
      clubSlug,
      byteSize,
      origin,
    });
  } catch (e) {
    await failJob(
      cfg,
      job.id,
      "hub_clip_exception",
      e instanceof Error ? e.message : String(e)
    );
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

export type HubClipLoopHandle = { stop: () => void };

export function startHubClipLoop(input: {
  hub: HubConfig;
  getEndpoints: () => CameraEndpoint[];
}): HubClipLoopHandle {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const recovered = new Set<string>();
  const polls = new Map<string, { delay: number; due: number }>();

  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void tick();
    }, ms);
  };

  const tick = async () => {
    if (stopped) return;
    try {
      const endpoints = input.getEndpoints();
      const configs = clubConfigsFromEndpoints(input.hub, endpoints);
      const slugByClub = new Map(
        endpoints.map((e) => [e.clubId, e.clubSlug] as const)
      );

      for (const id of polls.keys()) {
        if (!slugByClub.has(id)) polls.delete(id);
      }
      for (const cfg of configs) {
        const previous = polls.get(cfg.clubId);
        if (previous && previous.due > Date.now()) continue;
        const base = input.hub.clipPollMs;
        // Back off per club even on network failures. A busy club cannot
        // force empty queue reads for all the other clubs on this hub.
        const delay = nextQueueDelay(previous?.delay ?? base, false, base, 60_000);
        polls.set(cfg.clubId, { delay, due: Date.now() + delay });
        if (!recovered.has(cfg.clubId)) {
          const r = await recoverStaleJobs(cfg, { onStartup: true });
          recovered.add(cfg.clubId);
          if (r.recoveredCount > 0) {
            log("hub_stale_recovered", {
              clubId: cfg.clubId,
              count: r.recoveredCount,
            });
          }
        }
        const listed = await listJobs(cfg);
        if (listed.hasPendingJobs || listed.jobs.length || Date.parse(listed.fastPollUntil ?? "") > Date.now()) {
          polls.set(cfg.clubId, { delay: base, due: Date.now() + base });
        }
        const slug = slugByClub.get(cfg.clubId) || "padelito";
        for (const job of listed.jobs) {
          // Filtrar a canales que este hub conoce para el club.
          const knownChannels = new Set(
            endpoints
              .filter((e) => e.clubId === cfg.clubId)
              .map((e) => e.channel)
          );
          if (knownChannels.size && !knownChannels.has(job.channel)) continue;
          await processHubJob(input.hub, cfg, job, slug);
        }
      }
    } catch (e) {
      log("hub_clip_loop_error", {
        error: e instanceof Error ? e.message : String(e),
      });
    }
    schedule(input.hub.clipPollMs);
  };

  schedule(1_000);
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
