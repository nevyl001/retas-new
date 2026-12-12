/**
 * Graba bloques de 15 min leyendo solo el relay local de go2rtc.
 * No abre RTSP ni Baichuan contra el NVR.
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";
import type { ConnectorConfig } from "./config";
import { persistWarmSlotLocally } from "./clipFromWarmSlots";
import {
  LOCAL_RELAY_RTSP,
  relaySlotPartPath,
  relaySlotPath,
  relaySlotsDir,
} from "./localRelay";
import { ensureDirs } from "./paths";
import { currentOpenSlot } from "./slotClock";

const TZ = "America/Mexico_City";
const RETRY_COOLDOWN_MS = 15_000;

let recorderProc: ChildProcess | null = null;
let loopStarted = false;

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({
      event,
      ts: new Date().toISOString(),
      ...extra,
    })
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function runFfmpeg(
  ffmpegPath: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    if (recorderProc && !recorderProc.killed) {
      resolve({ code: 1, stderr: "relay_recorder_busy" });
      return;
    }
    const child = spawn(ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    recorderProc = child;
    let stderr = "";
    child.stderr?.on("data", (buf: Buffer) => {
      stderr += buf.toString("utf8");
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }, timeoutMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (recorderProc === child) recorderProc = null;
      resolve({ code, stderr });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      if (recorderProc === child) recorderProc = null;
      resolve({ code: 1, stderr: err.message });
    });
  });
}

async function recordOpenSlot(cfg: ConnectorConfig): Promise<boolean> {
  const open = currentOpenSlot(TZ);
  const dest = relaySlotPath(open.date, open.startMin);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) {
    await sleep(Math.min(15_000, Math.max(1000, open.remainingSec * 1000)));
    return true;
  }

  ensureDirs();
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = relaySlotPartPath(open.date, open.startMin);
  try {
    fs.rmSync(part, { force: true });
  } catch {
    /* ignore */
  }

  const durationSec = Math.max(5, open.remainingSec);
  log("relay_record_start", {
    source: LOCAL_RELAY_RTSP,
    date: open.date,
    startMin: open.startMin,
    durationSec,
  });

  const res = await runFfmpeg(
    cfg.ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "warning",
      "-rtsp_transport",
      "tcp",
      "-rw_timeout",
      "15000000",
      "-i",
      LOCAL_RELAY_RTSP,
      "-t",
      String(durationSec),
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      "-y",
      part,
    ],
    (durationSec + 45) * 1000
  );

  const size = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (res.code === 0 && size > 1000) {
    fs.renameSync(part, dest);
    persistWarmSlotLocally(0, open.date, open.startMin, dest);
    log("relay_record_ok", {
      date: open.date,
      startMin: open.startMin,
      byteSize: size,
      source: LOCAL_RELAY_RTSP,
    });
    return true;
  }

  log("relay_record_wait", {
    date: open.date,
    startMin: open.startMin,
    code: res.code,
    byteSize: size,
    cooldownMs: RETRY_COOLDOWN_MS,
    stderrTail: res.stderr.slice(-240),
  });
  try {
    fs.rmSync(part, { force: true });
  } catch {
    /* ignore */
  }
  await sleep(RETRY_COOLDOWN_MS);
  return false;
}

async function recorderLoop(cfg: ConnectorConfig): Promise<void> {
  fs.mkdirSync(relaySlotsDir(), { recursive: true });
  for (;;) {
    try {
      await recordOpenSlot(cfg);
    } catch (e) {
      log("relay_record_error", {
        error: e instanceof Error ? e.message : String(e),
        cooldownMs: RETRY_COOLDOWN_MS,
      });
      await sleep(RETRY_COOLDOWN_MS);
    }
  }
}

export function startLocalRelayRecorder(cfg: ConnectorConfig): void {
  if (loopStarted) return;
  loopStarted = true;
  log("relay_recorder_started", { source: LOCAL_RELAY_RTSP });
  void recorderLoop(cfg);
}
