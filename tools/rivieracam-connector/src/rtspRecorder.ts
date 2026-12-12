/**
 * Grabación de bloques de 15 min desde RTSP remoto (TCP) → R2 warm.
 */
import fs from "fs";
import path from "path";
import type { CameraEndpoint } from "./cameraCatalog";
import type { HubConfig } from "./hubConfig";
import { makeWarmR2Mp4, makeSafariFaststartMp4 } from "./ffmpeg";
import { persistWarmSlotLocally } from "./clipFromWarmSlots";
import {
  buildWarmObjectKey,
  ensurePlayerCors,
  isR2Configured,
  r2ObjectExists,
  uploadFileToR2,
} from "./r2Client";
import { LOCAL_RELAY_RTSP } from "./localRelay";
import { ensureDirs, tempDir } from "./paths";
import { runCmd } from "./runCmd";
import { currentOpenSlot, slotLabel } from "./slotClock";

export type RtspRecordResult =
  | {
      ok: true;
      objectKey: string;
      byteSize: number;
      date: string;
      startMin: number;
      skipped?: boolean;
    }
  | { ok: false; error: string; stdout?: string; stderr?: string };

/**
 * Graba el slot civil abierto actual hasta su cierre (o durationSec).
 * Usa -rtsp_transport tcp -rw_timeout 15000000.
 */
export async function recordRtspSlot(input: {
  hub: HubConfig;
  endpoint: CameraEndpoint;
  /** Override del slot (tests / catch-up del abierto). */
  date?: string;
  startMin?: number;
  durationSec?: number;
}): Promise<RtspRecordResult> {
  const { hub, endpoint } = input;
  const rtspRaw = endpoint.rtspMainUrl;
  if (!rtspRaw) {
    return { ok: false, error: "missing_rtsp_main_url" };
  }
  // Una sola ingesta: el recorder lee el relay local, nunca el NVR.
  const rtsp = LOCAL_RELAY_RTSP;
  void rtspRaw;
  if (!isR2Configured()) {
    return { ok: false, error: "r2_not_configured" };
  }

  const open = currentOpenSlot(hub.slotTimeZone);
  const date = input.date || open.date;
  const startMin = input.startMin != null ? input.startMin : open.startMin;
  const durationSec = Math.max(
    5,
    Math.min(
      15 * 60,
      input.durationSec != null ? input.durationSec : open.remainingSec
    )
  );

  const objectKey = buildWarmObjectKey(
    endpoint.channel,
    date,
    startMin,
    endpoint.clubSlug
  );
  if (await r2ObjectExists(objectKey)) {
    return {
      ok: true,
      objectKey,
      byteSize: 0,
      date,
      startMin,
      skipped: true,
    };
  }

  ensureDirs();
  const work = path.join(
    tempDir(),
    `rtsp-${endpoint.clubSlug}-ch${endpoint.channel}-${date}-${slotLabel(startMin)}`
  );
  fs.mkdirSync(work, { recursive: true });
  const rawPath = path.join(work, "raw.mp4");
  const outPath = path.join(work, "warm.mp4");

  const args = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-rtsp_transport",
    "tcp",
    "-rw_timeout",
    "15000000",
    "-i",
    rtsp,
    "-t",
    String(durationSec),
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-y",
    rawPath,
  ];

  const res = await runCmd(hub.ffmpegPath, args, {
    timeoutMs: (durationSec + 120) * 1000,
  });
  if (res.code !== 0 || !fs.existsSync(rawPath) || fs.statSync(rawPath).size < 1000) {
    // Re-encode si copy falla (codecs raros).
    const args2 = [
      "-hide_banner",
      "-loglevel",
      "warning",
      "-rtsp_transport",
      "tcp",
      "-rw_timeout",
      "15000000",
      "-i",
      rtsp,
      "-t",
      String(durationSec),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-an",
      "-movflags",
      "+faststart",
      "-y",
      rawPath,
    ];
    const res2 = await runCmd(hub.ffmpegPath, args2, {
      timeoutMs: (durationSec + 180) * 1000,
    });
    if (
      res2.code !== 0 ||
      !fs.existsSync(rawPath) ||
      fs.statSync(rawPath).size < 1000
    ) {
      return {
        ok: false,
        error: "rtsp_ffmpeg_failed",
        stdout: (res.stdout || "") + "\n" + (res2.stdout || ""),
        stderr: (res.stderr || "") + "\n" + (res2.stderr || ""),
      };
    }
  }

  let packed = await makeWarmR2Mp4({
    ffmpegPath: hub.ffmpegPath,
    ffprobePath: hub.ffprobePath,
    inputPath: rawPath,
    outputPath: outPath,
  });
  if (!packed.ok) {
    packed = await makeSafariFaststartMp4({
      ffmpegPath: hub.ffmpegPath,
      ffprobePath: hub.ffprobePath,
      inputPath: rawPath,
      outputPath: outPath,
    });
  }
  const uploadPath =
    packed.ok && fs.existsSync(outPath) ? outPath : rawPath;
  if (!fs.existsSync(uploadPath) || fs.statSync(uploadPath).size < 1000) {
    return { ok: false, error: packed.error || "pack_failed" };
  }

  await ensurePlayerCors().catch(() => undefined);
  const up = await uploadFileToR2(objectKey, uploadPath);
  if (!up.ok) {
    return { ok: false, error: up.error || "r2_upload_failed" };
  }

  persistWarmSlotLocally(
    endpoint.channel,
    date,
    startMin,
    uploadPath,
    endpoint.clubSlug
  );

  const byteSize = fs.statSync(uploadPath).size;
  try {
    fs.rmSync(work, { recursive: true, force: true });
  } catch {
    /* ignore */
  }

  return { ok: true, objectKey, byteSize, date, startMin };
}
