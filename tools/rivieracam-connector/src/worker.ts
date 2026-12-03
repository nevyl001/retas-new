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
import { buildHlsPublicOrigin, getOrCreateHlsOriginKey } from "./hlsServer";
import { getLiveState } from "./livePush";
import { extractClip } from "./reolinkExtract";
import { runCmd } from "./runCmd";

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
  lines.push(`heartbeat=${hb ? "ok" : "fail"}`);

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
  return hb && ping.code === 0 && ff.code === 0 && fp.code === 0 ? 0 : 1;
}

export async function processOnce(cfg: ConnectorConfig): Promise<void> {
  ensureDirs();
  const live = getLiveState();
  const rawPublic =
    live.hlsPublicBase ||
    String(process.env.RIVIERACAM_HLS_PUBLIC_BASE || "").trim() ||
    null;
  const hlsPublic = rawPublic
    ? buildHlsPublicOrigin(rawPublic, getOrCreateHlsOriginKey())
    : null;
  await heartbeat(cfg, {
    recorderAlias: cfg.recorderAlias,
    aliases: [cfg.recorderAlias],
    channels: cfg.channelAllowlist.map((n) => ({
      index: n,
      name: `Canal ${n}`,
    })),
    platform: process.platform,
    liveState: live.running ? "live" : "offline",
    streamProfile: live.profile,
    latencyEstimateMs: live.latencyEstimateMs,
    liveChannel: live.channel,
    liveInputId: cfg.cfStreamLiveInputId || "pilot_local_hls",
    liveMode: live.mode,
    hlsPublicBase: hlsPublic,
    liveError: live.error,
  });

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
      const extracted = await extractClip({
        reolinkCli: cfg.reolinkCliPath,
        ffmpegPath: cfg.ffmpegPath,
        ffprobePath: cfg.ffprobePath,
        alias: cfg.recorderAlias,
        channel: job.channel,
        fromLocal: job.localFrom,
        toLocal: job.localTo,
        outPath,
      });
      if (!extracted.ok || !extracted.clipPath) {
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

      const up = await getUploadUrl(cfg, job.id);
      if (!up) {
        await failJob(cfg, job.id, "upload_url_failed");
        continue;
      }
      const putOk = await uploadPut(up.uploadUrl, extracted.clipPath);
      if (!putOk) {
        await failJob(cfg, job.id, "upload_put_failed");
        continue;
      }
      const probe = extracted.probe || (await probeFile(cfg.ffprobePath, extracted.clipPath));
      const ok = await completeJob(cfg, {
        jobId: job.id,
        storagePath: up.storagePath,
        durationMs: probe?.durationSec
          ? Math.round(probe.durationSec * 1000)
          : undefined,
        byteSize: fs.statSync(extracted.clipPath).size,
        sha256: sha256File(extracted.clipPath),
      });
      if (!ok) await failJob(cfg, job.id, "complete_failed");
    } catch (e) {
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
