import assert from "assert";
import { describe, it } from "node:test";
import { applyNvrHostToRtspUrl, resolveNvrHostOverride } from "./nvrHost";

describe("nvrHost override", () => {
  it("resuelve LAN o DDNS desde env", () => {
    assert.deepEqual(
      resolveNvrHostOverride({
        NVR_HOST: "192.168.100.17",
        NVR_RTSP_PORT: "554",
        NVR_MEDIA_PORT: "9000",
      }),
      { host: "192.168.100.17", rtspPort: 554, mediaPort: 9000 }
    );
    assert.deepEqual(
      resolveNvrHostOverride({
        NVR_HOST: "nvr.club.example.com",
        NVR_RTSP_PORT: "8554",
      }),
      { host: "nvr.club.example.com", rtspPort: 8554, mediaPort: null }
    );
  });

  it("reescribe host/puerto RTSP sin tocar userinfo ni path", () => {
    const base =
      "rtsp://user:pass@192.168.100.17:554/h264Preview_01_main";
    assert.equal(
      applyNvrHostToRtspUrl(base, {
        NVR_HOST: "padelito.ddns.net",
        NVR_RTSP_PORT: "8554",
      }),
      "rtsp://user:pass@padelito.ddns.net:8554/h264Preview_01_main"
    );
    assert.equal(
      applyNvrHostToRtspUrl(base, {}),
      base
    );
  });
});
