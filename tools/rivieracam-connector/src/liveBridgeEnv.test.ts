import assert from "assert";
import { describe, it } from "node:test";
import {
  buildHlsUrl,
  parseStreamName,
  renderGo2rtcYaml,
  resolveLiveBridgeEnv,
} from "./liveBridgeEnv";

describe("liveBridgeEnv", () => {
  it("parseStreamName extrae club y canal", () => {
    assert.deepEqual(parseStreamName("padelito_ch0"), {
      clubSlug: "padelito",
      channel: 0,
    });
    assert.deepEqual(parseStreamName("club-x_ch3"), {
      clubSlug: "club-x",
      channel: 3,
    });
  });

  it("buildHlsUrl arma path go2rtc", () => {
    assert.equal(
      buildHlsUrl("https://abc.trycloudflare.com", "padelito_ch0"),
      "https://abc.trycloudflare.com/api/stream.m3u8?src=padelito_ch0"
    );
  });

  it("renderGo2rtcYaml usa host/puerto NVR", () => {
    const yaml = renderGo2rtcYaml({
      nvrHost: "nvr.example.com",
      nvrRtspPort: 8554,
      nvrMediaPort: 9000,
      nvrUser: "u",
      nvrPass: "p",
      streamName: "padelito_ch0",
      rtspPath: "/h264Preview_01_sub",
      reconnectSec: 15,
      supabaseUrl: null,
      supabaseServiceRoleKey: null,
      liveCameraId: null,
      liveClubSlug: "padelito",
      liveChannel: 0,
      cloudflareTunnelToken: null,
      livePublicUrl: null,
      secretsDir: "/tmp",
      go2rtcConfigPath: "/tmp/go2rtc.yaml",
      logDir: "/tmp",
    });
    assert.match(yaml, /nvr\.example\.com:8554/);
    assert.match(yaml, /padelito_ch0:/);
    assert.match(yaml, /127\.0\.0\.1:1985/);
    assert.match(yaml, /listen: ":8554"/);
    assert.match(
      yaml,
      /ffmpeg:rtsp:\/\/u:p@nvr\.example\.com:8554\/h264Preview_01_sub#video=copy#audio=aac/
    );
  });

  it("resolveLiveBridgeEnv lee process.env", () => {
    process.env.NVR_HOST = "203.0.113.10";
    process.env.NVR_RTSP_PORT = "554";
    process.env.GO2RTC_STREAM_NAME = "padelito_ch0";
    const cfg = resolveLiveBridgeEnv();
    assert.equal(cfg.nvrHost, "203.0.113.10");
    assert.equal(cfg.streamName, "padelito_ch0");
    assert.equal(cfg.liveClubSlug, "padelito");
  });

  it("resolveLiveBridgeEnv acepta LIVE_PUBLIC_BASE como origen fijo", () => {
    process.env.LIVE_PUBLIC_BASE =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    process.env.CLOUDFLARE_TUNNEL_TOKEN = "tok_test";
    delete process.env.LIVE_PUBLIC_URL;
    const cfg = resolveLiveBridgeEnv();
    assert.equal(cfg.livePublicUrl, "https://live-padelito.rivieraopen.com");
    assert.equal(cfg.cloudflareTunnelToken, "tok_test");
    assert.equal(
      buildHlsUrl(cfg.livePublicUrl!, cfg.streamName || "padelito_ch0"),
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0"
    );
  });
});
