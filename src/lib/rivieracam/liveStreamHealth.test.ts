import {
  checkGo2rtcStreamHealth,
  deriveGo2rtcPlayUrls,
  extractGo2rtcStreamSrc,
  isFatalHlsManifestMissing,
  isGo2rtcHlsUrl,
  nextLiveBackoffMs,
  parseGo2rtcStreamHealth,
  shouldPreferMp4Primary,
} from "./liveStreamHealth";

describe("liveStreamHealth", () => {
  it("extractGo2rtcStreamSrc y deriveGo2rtcPlayUrls desde .m3u8", () => {
    const hls =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    expect(isGo2rtcHlsUrl(hls)).toBe(true);
    expect(extractGo2rtcStreamSrc(hls)).toBe("padelito_ch0");
    expect(deriveGo2rtcPlayUrls(hls)).toEqual({
      origin: "https://live-padelito.rivieraopen.com",
      src: "padelito_ch0",
      hlsUrl:
        "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0",
      mp4Url:
        "https://live-padelito.rivieraopen.com/api/stream.mp4?src=padelito_ch0",
      streamsUrl:
        "https://live-padelito.rivieraopen.com/api/streams?src=padelito_ch0",
    });
  });

  it("deriveGo2rtcPlayUrls retorna null fuera de go2rtc", () => {
    expect(
      deriveGo2rtcPlayUrls(
        "https://customer-x.cloudflarestream.com/tok/manifest/video.m3u8"
      )
    ).toBeNull();
  });

  it("parseGo2rtcStreamHealth: missing / waiting / ready", () => {
    expect(parseGo2rtcStreamHealth(null, "padelito_ch0", 404).status).toBe(
      "missing"
    );
    expect(
      parseGo2rtcStreamHealth({ producers: [] }, "padelito_ch0", 200)
    ).toMatchObject({
      status: "waiting_signal",
      diagnostic: "Estado: Sin señal RTSP de cámara",
    });
    expect(
      parseGo2rtcStreamHealth(
        {
          padelito_ch0: {
            producers: [
              {
                medias: ["video, recvonly, H264"],
                bytes_recv: 1200,
                receivers: [{ packets: 10, bytes: 100 }],
              },
            ],
          },
        },
        "padelito_ch0",
        200
      ).status
    ).toBe("ready");
    expect(
      parseGo2rtcStreamHealth(
        { other_cam: { producers: [] } },
        "padelito_ch0",
        200
      ).status
    ).toBe("missing");
  });

  it("nextLiveBackoffMs es 3→6→12→20 y satura", () => {
    expect(nextLiveBackoffMs(0)).toBe(3_000);
    expect(nextLiveBackoffMs(1)).toBe(6_000);
    expect(nextLiveBackoffMs(2)).toBe(12_000);
    expect(nextLiveBackoffMs(3)).toBe(20_000);
    expect(nextLiveBackoffMs(99)).toBe(20_000);
  });

  it("isFatalHlsManifestMissing detecta 404 / manifestLoadError", () => {
    expect(
      isFatalHlsManifestMissing({
        fatal: true,
        details: "manifestLoadError",
        response: { code: 404 },
      })
    ).toBe(true);
    expect(
      isFatalHlsManifestMissing({
        fatal: true,
        details: "manifestLoadError",
        response: { code: 500 },
      })
    ).toBe(false);
    expect(
      isFatalHlsManifestMissing({
        fatal: false,
        details: "manifestLoadError",
        response: { code: 404 },
      })
    ).toBe(false);
  });

  it("checkGo2rtcStreamHealth no inicia con 404 y timeout corto", async () => {
    const fetchFn = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({}),
    });
    const health = await checkGo2rtcStreamHealth(
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0",
      { fetchFn: fetchFn as unknown as typeof fetch, timeoutMs: 50 }
    );
    expect(health.status).toBe("missing");
    expect(fetchFn).toHaveBeenCalledWith(
      "https://live-padelito.rivieraopen.com/api/streams?src=padelito_ch0",
      expect.objectContaining({ method: "GET", cache: "no-store" })
    );
  });

  it("shouldPreferMp4Primary solo con MSE + video/mp4", () => {
    const video = {
      canPlayType: (t: string) => (t === "video/mp4" ? "maybe" : ""),
    } as HTMLVideoElement;
    expect(shouldPreferMp4Primary(video, true)).toBe(true);
    expect(shouldPreferMp4Primary(video, false)).toBe(false);
  });
});
