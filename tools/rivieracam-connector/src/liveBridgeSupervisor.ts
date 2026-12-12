/**
 * Supervisor live-bridge: go2rtc + cloudflared + sync Supabase + watchdog 15s.
 *
 * Uso: node dist/liveBridgeSupervisor.js
 * Env: .secrets/env / .env (NVR_*, SUPABASE_*, CLOUDFLARE_TUNNEL_TOKEN, LIVE_PUBLIC_BASE)
 */
import { spawn, execFileSync, execSync, type ChildProcess } from "child_process";
import fs from "fs";
import http from "http";
import net from "net";
import path from "path";
import {
  buildHlsUrl,
  renderGo2rtcYaml,
  resolveLiveBridgeEnv,
  type LiveBridgeEnv,
} from "./liveBridgeEnv";
import { probeLocalStream, syncLiveStreamUrl } from "./liveBridgeSync";
import {
  hlsRingPlaylistPath,
  startHlsRingFfmpeg,
  startHlsRingServer,
} from "./liveHlsRing";

function findBin(name: string, fallbacks: string[]): string | null {
  for (const c of fallbacks) {
    try {
      if (fs.existsSync(c)) {
        fs.accessSync(c, fs.constants.X_OK);
        return c;
      }
    } catch {
      /* continue */
    }
  }
  try {
    const out = execFileSync("bash", ["-lc", `command -v ${name}`], {
      encoding: "utf8",
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function tcpReachable(
  host: string,
  port: number,
  timeoutMs = 2000
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

function appendLog(file: string, chunk: Buffer | string): void {
  try {
    fs.appendFileSync(file, chunk);
  } catch {
    /* ignore */
  }
}

const TRYCLOUDFLARE_RE =
  /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

class LiveBridgeSupervisor {
  private cfg: LiveBridgeEnv;
  private go2rtcBin: string;
  private cloudflaredBin: string;
  private ffmpegBin: string;
  private goProc: ChildProcess | null = null;
  private cfProc: ChildProcess | null = null;
  private ringProc: ChildProcess | null = null;
  private ringServer: http.Server | null = null;
  private lastRingStartAt = 0;
  private ringLog: string;
  private nvrWasDown = false;
  private lastPublicBase: string | null = null;
  private lastSyncedUrl: string | null = null;
  private ephemeralMode = false;
  private stopping = false;
  private emptyPlaylistStreak = 0;
  private lastGo2rtcRestartAt = 0;
  private lastGo2rtcStartAt = 0;
  private lastFailedProbeAt = 0;
  private probeInFlight = false;
  private lastNvrCheckAt = 0;
  private lastNvrUp = false;
  private readonly retryCooldownMs = 15_000;

  private async nvrTcpUp(): Promise<boolean> {
    if (Date.now() - this.lastNvrCheckAt < this.retryCooldownMs) {
      return this.lastNvrUp;
    }
    this.lastNvrCheckAt = Date.now();
    this.lastNvrUp = await tcpReachable(
      this.cfg.nvrHost,
      this.cfg.nvrRtspPort,
      3000
    );
    return this.lastNvrUp;
  }
  private goLog: string;
  private cfLog: string;

  constructor(
    cfg: LiveBridgeEnv,
    go2rtcBin: string,
    cloudflaredBin: string,
    ffmpegBin: string
  ) {
    this.cfg = cfg;
    this.go2rtcBin = go2rtcBin;
    this.cloudflaredBin = cloudflaredBin;
    this.ffmpegBin = ffmpegBin;
    this.goLog = path.join(cfg.logDir, "go2rtc.log");
    this.cfLog = path.join(cfg.logDir, "cloudflared-live.log");
    this.ringLog = path.join(cfg.logDir, "hls-ring.log");
    this.ephemeralMode = !(cfg.cloudflareTunnelToken && cfg.livePublicUrl);
    if (!this.ephemeralMode && cfg.livePublicUrl) {
      this.lastPublicBase = cfg.livePublicUrl;
    }
  }

  private writeGo2rtcConfig(): void {
    fs.mkdirSync(this.cfg.secretsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      this.cfg.go2rtcConfigPath,
      renderGo2rtcYaml(this.cfg),
      { mode: 0o600 }
    );
  }

  private killProc(proc: ChildProcess | null): void {
    if (!proc || proc.killed) return;
    try {
      proc.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }

  /** Cierra ffmpeg de go2rtc (sesión RTSP local) sin tumbar cloudflared ni la grabación. */
  private releaseHungRtspClients(): void {
    const pid = this.goProc?.pid;
    if (pid) {
      try {
        const kids = execSync(`pgrep -P ${pid} || true`, { encoding: "utf8" })
          .split(/\s+/)
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0);
        for (const kid of kids) {
          try {
            process.kill(kid, "SIGTERM");
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
    }
    try {
      const rows = execSync("ps -axo pid=,ppid=,command=", { encoding: "utf8" })
        .split("\n");
      for (const row of rows) {
        const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row);
        if (!m) continue;
        const procPid = Number(m[1]);
        const ppid = Number(m[2]);
        const cmd = m[3] || "";
        if (ppid !== 1) continue;
        if (!/ffmpeg/i.test(cmd) || !/h264Preview_01_sub/.test(cmd)) continue;
        try {
          process.kill(procPid, "SIGTERM");
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  private lockPath(): string {
    return path.join(this.cfg.logDir, "go2rtc-nvr.lock");
  }

  /** Un solo supervisor dueño de la sesión RTSP hacia el NVR. */
  private acquireSingletonLock(): boolean {
    fs.mkdirSync(this.cfg.logDir, { recursive: true });
    const file = this.lockPath();
    try {
      if (fs.existsSync(file)) {
        const prev = Number(fs.readFileSync(file, "utf8").trim());
        if (Number.isFinite(prev) && prev > 0 && prev !== process.pid) {
          try {
            process.kill(prev, 0);
            console.log(
              JSON.stringify({
                event: "go2rtc_singleton_busy",
                ownerPid: prev,
              })
            );
            return false;
          } catch {
            /* dueño anterior ya no existe */
          }
        }
      }
      fs.writeFileSync(file, String(process.pid), { mode: 0o600 });
      return true;
    } catch {
      return true;
    }
  }

  private listProcesses(): Array<{ pid: number; ppid: number; command: string }> {
    try {
      return execSync("ps -axo pid=,ppid=,command=", { encoding: "utf8" })
        .split("\n")
        .map((row) => {
          const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row);
          if (!m) return null;
          return {
            pid: Number(m[1]),
            ppid: Number(m[2]),
            command: m[3] || "",
          };
        })
        .filter((row): row is { pid: number; ppid: number; command: string } =>
          Boolean(row)
        );
    } catch {
      return [];
    }
  }

  /** Nunca dejar dos ffmpeg abriendo RTSP contra el NVR. */
  private enforceSingleNvrFfmpeg(): void {
    const host = this.cfg.nvrHost;
    const port = String(this.cfg.nvrRtspPort);
    const owner = this.goProc?.pid ?? 0;
    const matches = this.listProcesses().filter((p) => {
      if (!/ffmpeg/i.test(p.command)) return false;
      return (
        p.command.includes(host) &&
        (p.command.includes(`:${port}`) || p.command.includes("h264Preview"))
      );
    });
    const preferred =
      matches.find((p) => p.ppid === owner) || matches[0] || null;
    let kept = 0;
    for (const proc of matches) {
      if (preferred && proc.pid === preferred.pid && kept === 0) {
        kept = 1;
        continue;
      }
      try {
        process.kill(proc.pid, "SIGTERM");
        console.log(
          JSON.stringify({
            event: "nvr_ffmpeg_duplicate_stopped",
            pid: proc.pid,
          })
        );
      } catch {
        /* ignore */
      }
    }
  }

  private stopForeignGo2rtc(): void {
    const mine = this.goProc?.pid ?? 0;
    for (const proc of this.listProcesses()) {
      if (proc.pid === mine) continue;
      if (!/go2rtc/.test(proc.command)) continue;
      if (!proc.command.includes("go2rtc.yaml")) continue;
      try {
        process.kill(proc.pid, "SIGTERM");
        console.log(
          JSON.stringify({ event: "foreign_go2rtc_stopped", pid: proc.pid })
        );
      } catch {
        /* ignore */
      }
    }
  }

  private inCooldown(): boolean {
    return Date.now() - this.lastFailedProbeAt < this.retryCooldownMs;
  }

  private stopRingFfmpeg(): void {
    this.killProc(this.ringProc);
    this.ringProc = null;
    const marker = `rtsp://127.0.0.1:8554/${this.cfg.streamName}`;
    for (const proc of this.listProcesses()) {
      if (!/ffmpeg/i.test(proc.command)) continue;
      if (!proc.command.includes(marker)) continue;
      if (!proc.command.includes("rivieracam-hls")) continue;
      try {
        process.kill(proc.pid, "SIGTERM");
      } catch {
        /* ignore */
      }
    }
  }

  private startRingServer(): void {
    if (this.ringServer) return;
    const server = startHlsRingServer(this.cfg.streamName);
    server.on("error", (err) => {
      console.log(
        JSON.stringify({
          event: "hls_ring_server_error",
          message: err instanceof Error ? err.message : String(err),
        })
      );
      if (this.ringServer === server) this.ringServer = null;
      try {
        server.close();
      } catch {
        /* ignore */
      }
    });
    server.on("listening", () => {
      console.log(
        JSON.stringify({
          event: "hls_ring_server_listening",
          port: 1984,
        })
      );
    });
    this.ringServer = server;
  }

  private startRingFfmpeg(force = false): void {
    if (!force && this.alive(this.ringProc)) return;
    if (
      !force &&
      this.lastRingStartAt > 0 &&
      Date.now() - this.lastRingStartAt < 4000
    ) {
      return;
    }
    this.stopRingFfmpeg();
    this.lastRingStartAt = Date.now();
    const child = startHlsRingFfmpeg(
      this.ffmpegBin,
      this.cfg.streamName,
      this.ringLog
    );
    child.on("exit", (code) => {
      try {
        fs.appendFileSync(this.ringLog, `\n[exit ${code}]\n`);
      } catch {
        /* ignore */
      }
      if (this.ringProc === child) this.ringProc = null;
    });
    this.ringProc = child;
    console.log(
      JSON.stringify({
        event: "hls_ring_ffmpeg_started",
        pid: child.pid,
        stream: this.cfg.streamName,
      })
    );
  }

  private ringPlaylistStale(maxAgeMs = 12_000): boolean {
    try {
      const st = fs.statSync(hlsRingPlaylistPath(this.cfg.streamName));
      return Date.now() - st.mtimeMs > maxAgeMs;
    } catch {
      return (
        this.lastRingStartAt > 0 && Date.now() - this.lastRingStartAt > maxAgeMs
      );
    }
  }

  private watchRingPlaylist(): void {
    if (this.stopping) return;
    this.startRingServer();
    if (!this.alive(this.ringProc) || this.ringPlaylistStale(6000)) {
      console.log(
        JSON.stringify({
          event: "hls_ring_watchdog_restart",
          stale: this.ringPlaylistStale(6000),
        })
      );
      this.lastRingStartAt = 0;
      this.stopRingFfmpeg();
      this.startRingFfmpeg(true);
    }
  }

  startGo2rtc(): void {
    if (!this.acquireSingletonLock()) return;
    if (
      this.lastGo2rtcStartAt > 0 &&
      Date.now() - this.lastGo2rtcStartAt < this.retryCooldownMs
    ) {
      console.log(
        JSON.stringify({
          event: "go2rtc_start_cooldown",
          waitMs: this.retryCooldownMs - (Date.now() - this.lastGo2rtcStartAt),
        })
      );
      return;
    }
    this.stopForeignGo2rtc();
    this.enforceSingleNvrFfmpeg();
    this.releaseHungRtspClients();
    this.killProc(this.goProc);
    this.goProc = null;
    this.lastGo2rtcStartAt = Date.now();
    this.writeGo2rtcConfig();
    const child = spawn(
      this.go2rtcBin,
      ["-config", this.cfg.go2rtcConfigPath],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    child.stdout.on("data", (d) => appendLog(this.goLog, d));
    child.stderr.on("data", (d) => appendLog(this.goLog, d));
    child.on("exit", (code) => {
      appendLog(this.goLog, `\n[exit ${code}]\n`);
      if (this.goProc === child) this.goProc = null;
    });
    this.goProc = child;
    console.log(
      JSON.stringify({
        event: "go2rtc_started",
        pid: child.pid,
        stream: this.cfg.streamName,
        nvr: `${this.cfg.nvrHost}:${this.cfg.nvrRtspPort}`,
      })
    );
    setTimeout(() => {
      if (this.stopping) return;
      this.lastRingStartAt = 0;
      this.stopRingFfmpeg();
      this.startRingFfmpeg();
    }, 1500);
  }

  startCloudflared(): void {
    this.killProc(this.cfProc);
    this.cfProc = null;

    const args =
      !this.ephemeralMode && this.cfg.cloudflareTunnelToken
        ? ["tunnel", "run", "--token", this.cfg.cloudflareTunnelToken]
        : ["tunnel", "--url", "http://127.0.0.1:1984"];

    const child = spawn(this.cloudflaredBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onChunk = (d: Buffer) => {
      appendLog(this.cfLog, d);
      if (!this.ephemeralMode) return;
      const m = TRYCLOUDFLARE_RE.exec(d.toString("utf8"));
      if (!m) return;
      const base = m[0].replace(/\/$/, "");
      if (base === this.lastPublicBase) return;
      this.lastPublicBase = base;
      console.log(JSON.stringify({ event: "tunnel_url", publicBase: base }));
      void this.maybeSync("tunnel_url_changed");
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("exit", (code) => {
      appendLog(this.cfLog, `\n[exit ${code}]\n`);
      if (this.cfProc === child) this.cfProc = null;
    });
    this.cfProc = child;
    console.log(
      JSON.stringify({
        event: "cloudflared_started",
        pid: child.pid,
        mode: this.ephemeralMode ? "trycloudflare" : "named_token",
        ephemeral: this.ephemeralMode,
        publicBase: this.lastPublicBase,
      })
    );
  }

  private alive(proc: ChildProcess | null): boolean {
    return Boolean(proc && proc.pid && !proc.killed);
  }

  async maybeSync(reason: string): Promise<void> {
    if (!this.lastPublicBase) return;
    if (this.probeInFlight || this.inCooldown()) {
      const liveUrl = buildHlsUrl(this.lastPublicBase, this.cfg.streamName);
      if (liveUrl === this.lastSyncedUrl) return;
    }
    const local = await probeLocalStream(this.cfg.streamName);
    if (!local.ok) {
      this.lastFailedProbeAt = Date.now();
      if (this.ephemeralMode) {
        console.log(
          JSON.stringify({
            event: "sync_skip",
            reason,
            localStatus: local.status,
            bytes: local.bytes ?? 0,
          })
        );
        return;
      }
      console.log(
        JSON.stringify({
          event: "sync_local_unhealthy_publish_fixed",
          reason,
          localStatus: local.status,
          bytes: local.bytes ?? 0,
          publicBase: this.lastPublicBase,
        })
      );
    }
    const liveUrl = buildHlsUrl(this.lastPublicBase, this.cfg.streamName);
    if (liveUrl === this.lastSyncedUrl) return;
    const res = await syncLiveStreamUrl(this.cfg, liveUrl);
    console.log(
      JSON.stringify({
        event: res.ok ? "supabase_sync" : "supabase_sync_error",
        reason,
        ...res,
      })
    );
    if (res.ok) this.lastSyncedUrl = liveUrl;
  }

  async warmupHls(reason: string, attempts = 8): Promise<boolean> {
    for (let i = 0; i < attempts; i += 1) {
      if (this.inCooldown()) {
        await new Promise((r) => setTimeout(r, this.retryCooldownMs));
      }
      this.enforceSingleNvrFfmpeg();
      this.probeInFlight = true;
      const probe = await probeLocalStream(this.cfg.streamName, 8000);
      this.probeInFlight = false;
      if (probe.ok) {
        this.emptyPlaylistStreak = 0;
        console.log(
          JSON.stringify({
            event: "hls_warmup_ok",
            reason,
            attempt: i + 1,
            bytes: probe.bytes ?? 0,
          })
        );
        return true;
      }
      const empty = (probe.bytes ?? 0) === 0;
      if (empty) {
        this.emptyPlaylistStreak += 1;
        this.lastFailedProbeAt = Date.now();
      }
      console.log(
        JSON.stringify({
          event: "hls_warmup_wait",
          reason,
          attempt: i + 1,
          status: probe.status,
          bytes: probe.bytes ?? 0,
          streak: this.emptyPlaylistStreak,
        })
      );
      if (this.emptyPlaylistStreak >= 3) {
        await this.recoverEmptyHls(reason);
      }
      await new Promise((r) => setTimeout(r, this.retryCooldownMs));
    }
    return false;
  }

  async recoverEmptyHls(reason: string): Promise<void> {
    const now = Date.now();
    if (now - this.lastGo2rtcRestartAt < this.retryCooldownMs) return;
    this.lastGo2rtcRestartAt = now;
    this.emptyPlaylistStreak = 0;
    this.releaseHungRtspClients();
    const nvrUp = await this.nvrTcpUp();
    if (!nvrUp) {
      console.log(
        JSON.stringify({
          event: "hls_empty_rtsp_blocked",
          reason,
          host: this.cfg.nvrHost,
          port: this.cfg.nvrRtspPort,
        })
      );
      return;
    }
    console.log(
      JSON.stringify({
        event: "hls_empty_restart_go2rtc",
        reason,
        stream: this.cfg.streamName,
      })
    );
    this.startGo2rtc();
    await new Promise((r) => setTimeout(r, 1200));
  }

  async tick(): Promise<void> {
    if (this.stopping) return;

    this.enforceSingleNvrFfmpeg();

    if (!this.alive(this.goProc)) {
      console.log(JSON.stringify({ event: "watchdog_restart", proc: "go2rtc" }));
      this.startGo2rtc();
    }
    this.startRingServer();
    if (!this.alive(this.ringProc) || this.ringPlaylistStale()) {
      console.log(
        JSON.stringify({ event: "watchdog_restart", proc: "hls_ring" })
      );
      this.startRingFfmpeg();
    }
    if (!this.alive(this.cfProc)) {
      console.log(
        JSON.stringify({ event: "watchdog_restart", proc: "cloudflared" })
      );
      this.startCloudflared();
    }

    const nvrUp = await this.nvrTcpUp();
    if (!nvrUp) this.lastFailedProbeAt = Date.now();
    if (!nvrUp) {
      this.nvrWasDown = true;
      console.log(
        JSON.stringify({
          event: "nvr_rtsp_unreachable",
          host: this.cfg.nvrHost,
          port: this.cfg.nvrRtspPort,
        })
      );
    } else if (this.nvrWasDown) {
      console.log(
        JSON.stringify({
          event: "nvr_back_online",
          host: this.cfg.nvrHost,
          port: this.cfg.nvrRtspPort,
        })
      );
      this.releaseHungRtspClients();
      this.startGo2rtc();
      this.nvrWasDown = false;
      await this.warmupHls("nvr_back_online", 6);
    }

    if (this.inCooldown() || this.probeInFlight) {
      if (nvrUp) await this.maybeSync("watchdog");
      return;
    }
    this.probeInFlight = true;
    const local = await probeLocalStream(this.cfg.streamName, 8000);
    this.probeInFlight = false;
    if (local.ok) {
      this.emptyPlaylistStreak = 0;
    } else if ((local.bytes ?? 0) === 0) {
      this.lastFailedProbeAt = Date.now();
      this.emptyPlaylistStreak += 1;
      console.log(
        JSON.stringify({
          event: "hls_empty_playlist",
          status: local.status,
          bytes: local.bytes ?? 0,
          streak: this.emptyPlaylistStreak,
          nvrUp,
        })
      );
      if (this.emptyPlaylistStreak >= 3) {
        await this.recoverEmptyHls("watchdog_empty");
        await this.warmupHls("after_empty_restart", 5);
      }
    }

    if (nvrUp) {
      await this.maybeSync("watchdog");
    }
  }

  async run(): Promise<void> {
    fs.mkdirSync(this.cfg.logDir, { recursive: true });
    this.acquireSingletonLock();
    this.stopForeignGo2rtc();
    this.startRingServer();
    this.startGo2rtc();
    await new Promise((r) => setTimeout(r, 800));
    this.startRingFfmpeg();
    this.startCloudflared();
    void this.warmupHls("startup", 10);

    const onStop = () => {
      this.stopping = true;
      this.killProc(this.goProc);
      this.killProc(this.cfProc);
      this.stopRingFfmpeg();
      try {
        this.ringServer?.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    };
    process.on("SIGINT", onStop);
    process.on("SIGTERM", onStop);

    console.log(
      JSON.stringify({
        event: "live_bridge_running",
        reconnectSec: this.cfg.reconnectSec,
        stream: this.cfg.streamName,
        ephemeral: this.ephemeralMode,
        publicBase: this.lastPublicBase,
        target:
          this.cfg.liveCameraId ||
          `${this.cfg.liveClubSlug}|ch${this.cfg.liveChannel}`,
      })
    );

    setTimeout(() => {
      void this.maybeSync("startup");
    }, 3000);

    setInterval(() => {
      this.watchRingPlaylist();
    }, 5000);

    for (;;) {
      await new Promise((r) => setTimeout(r, this.cfg.reconnectSec * 1000));
      await this.tick();
    }
  }
}

async function main(): Promise<void> {
  const cfg = resolveLiveBridgeEnv();
  const go2rtc = findBin("go2rtc", [
    "/opt/homebrew/bin/go2rtc",
    "/usr/local/bin/go2rtc",
  ]);
  const cloudflared = findBin("cloudflared", [
    "/opt/homebrew/bin/cloudflared",
    "/usr/local/bin/cloudflared",
  ]);
  const ffmpeg = findBin("ffmpeg", [
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
  ]);

  if (!go2rtc) {
    console.error("Falta go2rtc (brew install go2rtc)");
    process.exit(1);
  }
  if (!cloudflared) {
    console.error("Falta cloudflared (brew install cloudflared)");
    process.exit(1);
  }
  if (!ffmpeg) {
    console.error("Falta ffmpeg (brew install ffmpeg)");
    process.exit(1);
  }
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    console.error(
      "Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en .secrets/env o .env"
    );
    process.exit(1);
  }

  const supervisor = new LiveBridgeSupervisor(cfg, go2rtc, cloudflared, ffmpeg);
  await supervisor.run();
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
