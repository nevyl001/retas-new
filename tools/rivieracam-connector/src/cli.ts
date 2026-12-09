import fs from "fs";
import path from "path";
import { loadConfig, saveConfig, type ConnectorConfig } from "./config";
import { ensureDirs, tempDir } from "./paths";
import { extractClip } from "./reolinkExtract";
import { applyWatermarkToMp4 } from "./ffmpeg";
import {
  getLiveState,
  liveDoctor,
  setHlsPublicBase,
  startLivePush,
  stopLivePush,
} from "./livePush";
import { runDoctor, runLoop } from "./worker";
import { runHubDoctor, runHubLoop } from "./hub";
import { loadConnectorSecrets } from "./loadSecrets";
import {
  hydrateUploadedFromMeta,
  hydrateUploadedFromR2,
} from "./r2Warmup";
import { connectorHome } from "./paths";

// Secretos locales (R2 / CF) antes de cualquier comando.
loadConnectorSecrets();

async function tryHydrateR2Meta(): Promise<void> {
  try {
    const p = path.join(connectorHome(), "r2-warm-state.json");
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Record<
        string,
        unknown
      >;
      hydrateUploadedFromMeta(raw);
    }
  } catch {
    /* ignore */
  }
  try {
    const n = await hydrateUploadedFromR2(0);
    if (n > 0) {
      console.log(
        JSON.stringify({
          event: "r2_hydrate",
          ts: new Date().toISOString(),
          objects: n,
        })
      );
    }
  } catch {
    /* ignore */
  }
}

function usage(): void {
  console.log(`rivieracam-connector — puente local + hub VPS multi-club

Instalar (raíz del repo):
  npm run connector:build
  # ffmpeg requerido (brew / apt)

Uso local (1 club / LAN):
  npm run connector:start
  npm run connector:doctor
  npm run connector:live:start | live:stop | live:doctor
  node tools/rivieracam-connector/bin/rivieracam-connector.js register --api <url> --token <token> --club <uuid> --connector <uuid>
  node tools/rivieracam-connector/bin/rivieracam-connector.js stop

Hub VPS (multi-club, RTSP remoto):
  npm run connector:hub
  npm run connector:hub:doctor
  # Ver tools/rivieracam-connector/HUB.md

Variables locales:
  RIVIERACAM_CONNECTOR_API_BASE / RIVIERACAM_CONNECTOR_TOKEN / RIVIERACAM_RECORDER_ALIAS
  REOLINK_CLI_PATH / FFMPEG_PATH / FFPROBE_PATH
  CF_STREAM_RTMPS_URL / CF_STREAM_KEY / CF_STREAM_LIVE_INPUT_ID

Variables hub:
  SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
  RIVIERACAM_S3_* (R2) / RIVIERACAM_CONNECTOR_API_BASE
`);
}

function argValue(argv: string[], name: string): string | null {
  const i = argv.indexOf(name);
  if (i < 0 || i + 1 >= argv.length) return null;
  return argv[i + 1];
}

async function cmdRegister(argv: string[]): Promise<number> {
  const api = argValue(argv, "--api") || process.env.RIVIERACAM_CONNECTOR_API_BASE || "";
  const token = argValue(argv, "--token") || process.env.RIVIERACAM_CONNECTOR_TOKEN || "";
  const clubId = argValue(argv, "--club") || "";
  const connectorId = argValue(argv, "--connector") || "";
  const alias = argValue(argv, "--alias") || process.env.RIVIERACAM_RECORDER_ALIAS || "riviera-nev";
  if (!api || !token || !clubId || !connectorId) {
    console.error("register requiere --api --token --club --connector");
    return 2;
  }
  const cfg: ConnectorConfig = {
    apiBase: api.replace(/\/$/, ""),
    clubId,
    connectorId,
    token,
    recorderAlias: alias,
    reolinkCliPath: process.env.REOLINK_CLI_PATH || "reolink-cli",
    ffmpegPath: process.env.FFMPEG_PATH || "ffmpeg",
    ffprobePath: process.env.FFPROBE_PATH || "ffprobe",
    channelAllowlist: [0],
    cfStreamRtmpsUrl: process.env.CF_STREAM_RTMPS_URL || "",
    cfStreamKey: process.env.CF_STREAM_KEY || "",
    cfStreamLiveInputId: process.env.CF_STREAM_LIVE_INPUT_ID || "",
    liveChannel: 0,
    liveStream: "sub",
  };
  saveConfig(cfg);
  console.log(JSON.stringify({ ok: true, config: "saved" }));
  return 0;
}

async function cmdExtractPilot(argv: string[]): Promise<number> {
  ensureDirs();
  const alias =
    argValue(argv, "-c") ||
    argValue(argv, "--alias") ||
    process.env.RIVIERACAM_RECORDER_ALIAS ||
    "riviera-nev";
  const channel = Number(argValue(argv, "--channel") || "0");
  const from = argValue(argv, "--from");
  const to = argValue(argv, "--to");
  const out =
    argValue(argv, "--out") || path.join(tempDir(), `pilot-${Date.now()}.mp4`);
  const streamArg = argValue(argv, "--stream");
  const stream =
    streamArg === "main" || streamArg === "sub" ? streamArg : "sub";
  const wantsWatermark = argv.includes("--watermark");
  if (!from || !to) {
    console.error("extract:pilot requiere --from y --to (hora local del NVR, sin offset)");
    return 2;
  }
  let cfg: Partial<ConnectorConfig> = {};
  try {
    cfg = loadConfig();
  } catch {
    cfg = {};
  }
  const ffmpegPath = String(cfg.ffmpegPath || process.env.FFMPEG_PATH || "ffmpeg");
  const ffprobePath = String(cfg.ffprobePath || process.env.FFPROBE_PATH || "ffprobe");
  const rawOut = wantsWatermark ? `${out}.raw.mp4` : out;
  const result = await extractClip({
    reolinkCli: String(cfg.reolinkCliPath || process.env.REOLINK_CLI_PATH || "reolink-cli"),
    ffmpegPath,
    ffprobePath,
    alias,
    channel,
    fromLocal: from,
    toLocal: to,
    outPath: rawOut,
    stream,
    allowStreamFallback: stream === "main",
  });
  if (!result.ok || !wantsWatermark) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  try {
    const wm = await applyWatermarkToMp4({
      ffmpegPath,
      ffprobePath,
      inputPath: rawOut,
      outputPath: out,
    });
    console.log(
      JSON.stringify(
        {
          ok: wm.ok,
          mode: result.mode,
          clipPath: wm.ok ? out : undefined,
          probe: wm.probe,
          timings: result.timings,
          watermark: {
            ok: wm.ok,
            errorCode: wm.errorCode,
            error: wm.error,
            layout: wm.layout,
            watermarkMs: wm.watermarkMs,
            ffmpegArgs: wm.ffmpegArgs,
          },
        },
        null,
        2
      )
    );
    return wm.ok ? 0 : 1;
  } finally {
    try {
      fs.rmSync(rawOut, { force: true });
    } catch {
      /* ignore */
    }
  }
}

async function cmdStop(): Promise<number> {
  const pidFile = path.join(
    process.env.HOME || ".",
    ".rivieracam-connector",
    "connector.pid"
  );
  if (!fs.existsSync(pidFile)) {
    console.log(JSON.stringify({ ok: true, stopped: false, reason: "no_pid" }));
    return 0;
  }
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    /* already dead */
  }
  try {
    fs.rmSync(pidFile, { force: true });
  } catch {
    /* ignore */
  }
  console.log(JSON.stringify({ ok: true, stopped: true, pid }));
  return 0;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const cmd = argv[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    usage();
    return 0;
  }
  if (cmd === "register") return cmdRegister(argv);
  if (cmd === "doctor") {
    const cfg = loadConfig();
    return runDoctor(cfg);
  }
  if (cmd === "start") {
    const cfg = loadConfig();
    ensureDirs();
    await tryHydrateR2Meta();
    const pidFile = path.join(
      process.env.HOME || ".",
      ".rivieracam-connector",
      "connector.pid"
    );
    fs.writeFileSync(pidFile, String(process.pid));
    process.on("exit", () => {
      try {
        fs.rmSync(pidFile, { force: true });
      } catch {
        /* ignore */
      }
    });
    await runLoop(cfg);
    return 0;
  }
  if (cmd === "hub:start" || cmd === "hub") {
    ensureDirs();
    const pidFile = path.join(connectorHome(), "hub.pid");
    fs.writeFileSync(pidFile, String(process.pid));
    process.on("exit", () => {
      try {
        fs.rmSync(pidFile, { force: true });
      } catch {
        /* ignore */
      }
    });
    await runHubLoop();
    return 0;
  }
  if (cmd === "hub:doctor") {
    return runHubDoctor();
  }
  if (cmd === "stop") return cmdStop();
  if (cmd === "extract:pilot") return cmdExtractPilot(argv);
  if (cmd === "live:start") {
    const cfg = loadConfig();
    await tryHydrateR2Meta();
    // Default piloto: HLS local (sin suscripción). CF Stream solo con --cf.
    const mode = argv.includes("--cf") ? "cf_stream" : "local_hls";
    const pub = String(process.env.RIVIERACAM_HLS_PUBLIC_BASE || "").trim();
    if (pub) setHlsPublicBase(pub);
    const res = await startLivePush(cfg, {
      channel: cfg.liveChannel ?? 0,
      stream: cfg.liveStream || "sub",
      mode,
    });
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) return 1;
    process.on("SIGINT", () => {
      void stopLivePush().then(() => process.exit(0));
    });
    process.on("SIGTERM", () => {
      void stopLivePush().then(() => process.exit(0));
    });
    process.on("uncaughtException", (err) => {
      console.error("uncaughtException", err);
    });
    process.on("unhandledRejection", (err) => {
      console.error("unhandledRejection", err);
    });
    // Job loop + heartbeats (incluye hlsPublicBase del túnel).
    await runLoop(cfg);
    return 0;
  }
  if (cmd === "live:stop") {
    const st = await stopLivePush();
    console.log(JSON.stringify({ ok: true, state: st }));
    return 0;
  }
  if (cmd === "live:doctor") {
    let cfg: ConnectorConfig;
    try {
      cfg = loadConfig();
    } catch (e) {
      console.log(
        JSON.stringify({
          ok: false,
          error: String(e),
          hint: "register primero; CF_STREAM_* en env o config",
        })
      );
      return 1;
    }
    const doc = await liveDoctor(cfg);
    console.log(
      JSON.stringify({ ok: doc.ok, checks: doc.checks, live: getLiveState() }, null, 2)
    );
    return doc.ok ? 0 : 1;
  }
  usage();
  return 2;
}

if (require.main === module) {
  main().then((code) => process.exit(code));
}
