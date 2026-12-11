/**
 * Doctor del live-bridge: NVR TCP, go2rtc local, HTTPS live_stream_url, fila Supabase.
 * Uso: node dist/liveBridgeDoctor.js  |  npm run doctor (en tools/rivieracam-connector)
 */
import net from "net";
import {
  buildHlsUrl,
  resolveLiveBridgeEnv,
} from "./liveBridgeEnv";
import {
  fetchLiveEndpointRow,
  probeHttpsUrl,
  probeLocalStream,
} from "./liveBridgeSync";

function tcpProbe(
  host: string,
  port: number,
  timeoutMs = 2000
): Promise<{ ok: boolean; ms: number }> {
  const started = Date.now();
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
      resolve({ ok, ms: Date.now() - started });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function main(): Promise<void> {
  const cfg = resolveLiveBridgeEnv();
  const checks: Array<Record<string, unknown>> = [];

  const rtsp = await tcpProbe(cfg.nvrHost, cfg.nvrRtspPort);
  checks.push({
    name: "nvr_rtsp_tcp",
    host: cfg.nvrHost,
    port: cfg.nvrRtspPort,
    ...rtsp,
  });

  const media = await tcpProbe(cfg.nvrHost, cfg.nvrMediaPort);
  checks.push({
    name: "nvr_media_tcp",
    host: cfg.nvrHost,
    port: cfg.nvrMediaPort,
    ...media,
  });

  const local = await probeLocalStream(cfg.streamName);
  checks.push({
    name: "go2rtc_local_m3u8",
    stream: cfg.streamName,
    url: `http://127.0.0.1:1984/api/stream.m3u8?src=${cfg.streamName}`,
    ok: local.ok,
    status: local.status,
  });

  const endpoint = await fetchLiveEndpointRow(cfg);
  let liveUrl: string | null = null;
  if (endpoint.ok && endpoint.row) {
    liveUrl = String(endpoint.row.live_stream_url || "").trim() || null;
    checks.push({
      name: "supabase_endpoint",
      ok: true,
      cameraId: endpoint.row.camera_id,
      clubSlug: endpoint.row.club_slug,
      channel: endpoint.row.channel,
      liveEnabled: endpoint.row.live_enabled === true,
      liveStreamUrl: liveUrl,
    });
  } else {
    checks.push({
      name: "supabase_endpoint",
      ok: false,
      error: endpoint.ok ? "row_missing" : endpoint.error,
      target:
        cfg.liveCameraId || `${cfg.liveClubSlug}|ch${cfg.liveChannel}`,
    });
  }

  const candidateUrl =
    liveUrl ||
    (cfg.livePublicUrl
      ? buildHlsUrl(cfg.livePublicUrl, cfg.streamName)
      : null);
  if (candidateUrl) {
    const https = await probeHttpsUrl(candidateUrl);
    checks.push({
      name: "live_stream_https",
      url: candidateUrl,
      ok: https.ok,
      status: https.status,
    });
  } else {
    checks.push({
      name: "live_stream_https",
      ok: false,
      error: "no_live_url_yet",
    });
  }

  const failed = checks.filter((c) => c.ok === false);
  const report = {
    ok: failed.length === 0,
    stream: cfg.streamName,
    nvr: `${cfg.nvrHost}:${cfg.nvrRtspPort}/${cfg.nvrMediaPort}`,
    checks,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

void main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: String(e) }));
  process.exit(1);
});
