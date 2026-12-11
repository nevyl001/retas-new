/**
 * Supervisor live-bridge: go2rtc + cloudflared + sync Supabase + watchdog 15s.
 *
 * Uso: node dist/liveBridgeSupervisor.js
 * Env: .secrets/env / .env (NVR_*, SUPABASE_*, CLOUDFLARE_TUNNEL_TOKEN, LIVE_PUBLIC_URL)
 */
import { spawn, execFileSync, type ChildProcess } from "child_process";
import fs from "fs";
import net from "net";
import path from "path";
import {
  buildHlsUrl,
  renderGo2rtcYaml,
  resolveLiveBridgeEnv,
  type LiveBridgeEnv,
} from "./liveBridgeEnv";
import { probeLocalStream, syncLiveStreamUrl } from "./liveBridgeSync";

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
  private goProc: ChildProcess | null = null;
  private cfProc: ChildProcess | null = null;
  private nvrWasDown = false;
  private lastPublicBase: string | null = null;
  private lastSyncedUrl: string | null = null;
  private ephemeralMode = false;
  private stopping = false;
  private goLog: string;
  private cfLog: string;

  constructor(cfg: LiveBridgeEnv, go2rtcBin: string, cloudflaredBin: string) {
    this.cfg = cfg;
    this.go2rtcBin = go2rtcBin;
    this.cloudflaredBin = cloudflaredBin;
    this.goLog = path.join(cfg.logDir, "go2rtc.log");
    this.cfLog = path.join(cfg.logDir, "cloudflared-live.log");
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

  startGo2rtc(): void {
    this.killProc(this.goProc);
    this.goProc = null;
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
      })
    );
  }

  private alive(proc: ChildProcess | null): boolean {
    return Boolean(proc && proc.pid && !proc.killed);
  }

  async maybeSync(reason: string): Promise<void> {
    if (!this.lastPublicBase) return;
    const local = await probeLocalStream(this.cfg.streamName);
    if (!local.ok) {
      console.log(
        JSON.stringify({
          event: "sync_skip",
          reason,
          localStatus: local.status,
        })
      );
      return;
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

  async tick(): Promise<void> {
    if (this.stopping) return;

    if (!this.alive(this.goProc)) {
      console.log(JSON.stringify({ event: "watchdog_restart", proc: "go2rtc" }));
      this.startGo2rtc();
    }
    if (!this.alive(this.cfProc)) {
      console.log(
        JSON.stringify({ event: "watchdog_restart", proc: "cloudflared" })
      );
      this.startCloudflared();
    }

    const nvrUp = await tcpReachable(this.cfg.nvrHost, this.cfg.nvrRtspPort);
    if (nvrUp) {
      if (this.nvrWasDown) {
        console.log(
          JSON.stringify({
            event: "nvr_back_online",
            host: this.cfg.nvrHost,
            port: this.cfg.nvrRtspPort,
          })
        );
        this.startGo2rtc();
        this.nvrWasDown = false;
      }
      await this.maybeSync("watchdog");
    } else {
      this.nvrWasDown = true;
    }
  }

  async run(): Promise<void> {
    fs.mkdirSync(this.cfg.logDir, { recursive: true });
    this.startGo2rtc();
    await new Promise((r) => setTimeout(r, 800));
    this.startCloudflared();

    const onStop = () => {
      this.stopping = true;
      this.killProc(this.goProc);
      this.killProc(this.cfProc);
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

  if (!go2rtc) {
    console.error("Falta go2rtc (brew install go2rtc)");
    process.exit(1);
  }
  if (!cloudflared) {
    console.error("Falta cloudflared (brew install cloudflared)");
    process.exit(1);
  }
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    console.error(
      "Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en .secrets/env o .env"
    );
    process.exit(1);
  }

  const supervisor = new LiveBridgeSupervisor(cfg, go2rtc, cloudflared);
  await supervisor.run();
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
