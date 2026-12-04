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
} from "./apiClient";
import type { ConnectorConfig } from "./config";
import { probeFile } from "./ffmpeg";
import { ensureDirs, tempDir } from "./paths";
import {
  archiveCoversRange,
  extractClipFromArchive,
  getArchiveWindow,
  pinArchiveRange,
  unpinArchive,
} from "./hlsArchive";
import { buildHlsPublicOrigin, getOrCreateHlsOriginKey } from "./hlsServer";
import { getLiveState, persistLiveStateFile, resolveLivePresence } from "./livePush";
import { extractClip } from "./reolinkExtract";
import { runCmd } from "./runCmd";
import { processVodCoverageCycle } from "./vodCoverage";

/** Fechas pedidas por la API en el heartbeat anterior (on-demand). */
let pendingCoverageDates: string[] = [];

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

  console.log(lines.join("\n"));
  return hb.ok && ping.code === 0 && ff.code === 0 && fp.code === 0 ? 0 : 1;
}

export async function processOnce(cfg: ConnectorConfig): Promise<void> {
  ensureDirs();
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

  // Meta base (siempre). Live presence: no marcar offline desde un worker de
  // jobs si el LaunchAgent aún emite — eso apagaba el directo en producción.
  const meta: Record<string, unknown> = {
    recorderAlias: cfg.recorderAlias,
    aliases: [cfg.recorderAlias],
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

  const hb = await heartbeat(cfg, meta);
  pendingCoverageDates = Array.isArray(hb.vodCoverageRequests)
    ? hb.vodCoverageRequests.filter((d) => typeof d === "string")
    : [];

  const jobs = await listJobs(cfg);
  for (const job of jobs) {
    if (!cfg.channelAllowlist.includes(job.channel)) {
      await failJob(cfg, job.id, "channel_not_allowed");
      continue;
    }
    if (job.recorderAlias && job.recorderAlias !== cfg.recorderAlias) {
      continue;
    }
    const claimed = await claimJob(cfg, job.id);
    if (!claimed) continue;

    const outPath = path.join(tempDir(), `${job.id}.mp4`);
    try {
      const startMs = Date.parse(job.startAt);
      const endMs = Date.parse(job.endAt);
      let clipPath: string | undefined;
      let probe: { durationSec?: number } | null | undefined;
      let extractDetail: string | undefined;

      // Recientes: MP4 desde segmentos HLS ya recibidos. VOD solo fuera de ventana.
      if (
        Number.isFinite(startMs) &&
        Number.isFinite(endMs) &&
        archiveCoversRange(startMs, endMs)
      ) {
        pinArchiveRange(job.id, startMs, endMs);
        const hls = await extractClipFromArchive({
          ffmpegPath: cfg.ffmpegPath,
          ffprobePath: cfg.ffprobePath,
          startMs,
          endMs,
          outPath,
          jobId: job.id,
        });
        if (hls.ok && hls.clipPath) {
          clipPath = hls.clipPath;
          probe = hls.probe;
          extractDetail =
            hls.coverage === "partial" ? "hls_partial_gaps" : "hls_archive";
        } else if (hls.error && hls.error !== "outside_hls_window") {
          unpinArchive(job.id);
          await failJob(cfg, job.id, hls.error, hls.detail);
          continue;
        }
      }

      if (!clipPath) {
        const origin = String(job.origin || "dvr");
        const scrub = origin === "scrub_play";
        const extracted = await extractClip({
          reolinkCli: cfg.reolinkCliPath,
          ffmpegPath: cfg.ffmpegPath,
          ffprobePath: cfg.ffprobePath,
          alias: cfg.recorderAlias,
          channel: job.channel,
          fromLocal: job.localFrom,
          toLocal: job.localTo,
          outPath,
          stream: scrub ? "sub" : "main",
          allowStreamFallback: !scrub,
        });
        if (!extracted.ok || !extracted.clipPath) {
          unpinArchive(job.id);
          await failJob(
            cfg,
            job.id,
            extracted.manualReferenceRequired
              ? "manual_reference_required"
              : extracted.error || "extract_failed",
            extracted.detail
          );
          continue;
        }
        clipPath = extracted.clipPath;
        probe = extracted.probe;
        extractDetail = extracted.mode;
      }

      const up = await getUploadUrl(cfg, job.id);
      if (!up) {
        unpinArchive(job.id);
        await failJob(cfg, job.id, "upload_url_failed");
        continue;
      }
      const putOk = await uploadPut(up.uploadUrl, clipPath);
      if (!putOk) {
        unpinArchive(job.id);
        await failJob(cfg, job.id, "upload_put_failed");
        continue;
      }
      const finalProbe =
        probe || (await probeFile(cfg.ffprobePath, clipPath));
      void extractDetail;
      const ok = await completeJob(cfg, {
        jobId: job.id,
        storagePath: up.storagePath,
        durationMs: finalProbe?.durationSec
          ? Math.round(finalProbe.durationSec * 1000)
          : undefined,
        byteSize: fs.statSync(clipPath).size,
        sha256: sha256File(clipPath),
      });
      unpinArchive(job.id);
      if (!ok) await failJob(cfg, job.id, "complete_failed");
    } catch (e) {
      unpinArchive(job.id);
      await failJob(
        cfg,
        job.id,
        "worker_exception",
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      try {
        fs.rmSync(outPath, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

export async function runLoop(cfg: ConnectorConfig): Promise<void> {
  console.log("rivieracam-connector started");
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await processOnce(cfg);
    } catch (e) {
      console.error("loop_error", e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}
