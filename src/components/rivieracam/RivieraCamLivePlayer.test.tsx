import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Hls from "hls.js";
import {
  RivieraCamLivePlayer,
  isHlsStreamUrl,
  sdpHasActiveAudio,
} from "./RivieraCamLivePlayer";

const mockHlsLoadSource = jest.fn();
const mockHlsAttachMedia = jest.fn();
const mockHlsDestroy = jest.fn();
const mockHlsOn = jest.fn();
const mockHlsStartLoad = jest.fn();
const mockHlsRecover = jest.fn();

jest.mock("hls.js", () => {
  const MockHls = jest.fn().mockImplementation(() => ({
    loadSource: mockHlsLoadSource,
    attachMedia: mockHlsAttachMedia,
    destroy: mockHlsDestroy,
    on: mockHlsOn,
    startLoad: mockHlsStartLoad,
    recoverMediaError: mockHlsRecover,
  }));
  Object.assign(MockHls, {
    isSupported: jest.fn(() => true),
    Events: {
      MEDIA_ATTACHED: "hlsMediaAttached",
      MANIFEST_PARSED: "hlsManifestParsed",
      ERROR: "hlsError",
      FRAG_BUFFERED: "hlsFragBuffered",
    },
    ErrorTypes: {
      NETWORK_ERROR: "networkError",
      MEDIA_ERROR: "mediaError",
    },
  });
  return {
    __esModule: true,
    default: MockHls,
  };
});

function mockHealthReady() {
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      producers: [
        {
          medias: ["video, recvonly, H264"],
          bytes_recv: 5000,
          receivers: [{ packets: 20, bytes: 1000 }],
        },
      ],
    }),
  }) as unknown as typeof fetch;
}

function mockHealthMissing() {
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 404,
    json: async () => ({}),
  }) as unknown as typeof fetch;
}

describe("RivieraCamLivePlayer — HLS", () => {
  const origRtc = globalThis.RTCPeerConnection;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockHealthReady();
    (Hls as unknown as jest.Mock).mockImplementation(() => ({
      loadSource: mockHlsLoadSource,
      attachMedia: mockHlsAttachMedia,
      destroy: mockHlsDestroy,
      on: mockHlsOn,
      startLoad: mockHlsStartLoad,
      recoverMediaError: mockHlsRecover,
    }));
    (Hls.isSupported as unknown as jest.Mock).mockReturnValue(true);
    mockHlsOn.mockImplementation((event: string, cb: () => void) => {
      if (
        event === Hls.Events.MEDIA_ATTACHED ||
        event === Hls.Events.MANIFEST_PARSED
      ) {
        queueMicrotask(cb);
      }
    });
    jest.spyOn(HTMLMediaElement.prototype, "canPlayType").mockImplementation(
      (type: string) => {
        if (type === "video/mp4") return "";
        return "";
      }
    );
    jest.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    jest
      .spyOn(HTMLMediaElement.prototype, "load")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    globalThis.RTCPeerConnection = origRtc;
    globalThis.fetch = origFetch;
    jest.restoreAllMocks();
  });

  it("sdpHasActiveAudio distingue audio inactivo vs activo en WebRTC SDP", () => {
    const inactiveAnswer = [
      "v=0",
      "m=video 9 UDP/TLS/RTP/SAVPF 96",
      "a=sendonly",
      "m=audio 9 UDP/TLS/RTP/SAVPF 111",
      "a=rtpmap:111 opus/48000/2",
      "a=inactive",
    ].join("\r\n");
    const activeAnswer = [
      "v=0",
      "m=video 9 UDP/TLS/RTP/SAVPF 96",
      "a=sendonly",
      "m=audio 9 UDP/TLS/RTP/SAVPF 111",
      "a=rtpmap:111 opus/48000/2",
      "a=sendonly",
    ].join("\r\n");

    expect(sdpHasActiveAudio(inactiveAnswer)).toBe(false);
    expect(sdpHasActiveAudio("v=0\r\nm=video 9 RTP/SAVPF 96\r\n")).toBe(false);
    expect(sdpHasActiveAudio(activeAnswer)).toBe(true);
  });

  it("isHlsStreamUrl reconoce playlists .m3u8", () => {
    expect(
      isHlsStreamUrl(
        "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0"
      )
    ).toBe(true);
  });

  it("preflight 404 no instancia hls.js y muestra fuera de línea + Reintentar", async () => {
    mockHealthMissing();
    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted />);

    await waitFor(() => {
      expect(
        screen.getByText("Cámara fuera de línea en este momento")
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(Hls).not.toHaveBeenCalled();
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
  });

  it("preflight 404 con showAdminDiagnostics muestra badge 404", async () => {
    mockHealthMissing();
    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(
      <RivieraCamLivePlayer hlsUrl={hlsUrl} muted showAdminDiagnostics />
    );

    await waitFor(() => {
      expect(
        screen.getByText("Estado: Stream no encontrado (404)")
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/live-padelito\.rivieraopen\.com\/api\/stream/)
    ).not.toBeInTheDocument();
  });

  it("público no ve badge técnico aunque el stream falte", async () => {
    mockHealthMissing();
    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted />);

    await waitFor(() => {
      expect(
        screen.getByText("Cámara fuera de línea en este momento")
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/Estado:/)).not.toBeInTheDocument();
  });

  it("con URL .m3u8 nunca intenta WebRTC aunque se pase webrtcUrl", async () => {
    const rtcSpy = jest.fn();
    globalThis.RTCPeerConnection = rtcSpy as unknown as typeof RTCPeerConnection;
    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl="https://stream.example.com/api/webrtc?src=padelito_ch0"
        muted={true}
      />
    );
    await waitFor(() => {
      expect(mockHlsLoadSource).toHaveBeenCalledWith(hlsUrl);
    });
    expect(rtcSpy).not.toHaveBeenCalled();
    expect(mockHlsAttachMedia).toHaveBeenCalled();
  });

  it("en Safari/iOS (sin MSE) usa HLS nativo (video.src) y no monta hls.js ni WebRTC", async () => {
    (Hls.isSupported as unknown as jest.Mock).mockReturnValue(false);
    jest
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockImplementation((type: string) =>
        type === "application/vnd.apple.mpegurl" ? "maybe" : ""
      );
    const rtcSpy = jest.fn();
    globalThis.RTCPeerConnection = rtcSpy as unknown as typeof RTCPeerConnection;

    const hlsUrl = "https://stream.example.com/api/stream.m3u8?src=right_cam";
    const webrtcUrl = "https://stream.example.com/api/webrtc?src=right_cam";

    render(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl={webrtcUrl}
        muted={true}
      />
    );

    const video = screen.getByLabelText(
      "Transmisión en vivo"
    ) as HTMLVideoElement;
    await waitFor(() => {
      expect(video.getAttribute("src") || video.src).toContain("stream.m3u8");
    });
    expect(video.getAttribute("src") || video.src).not.toContain("mp4");
    expect(Hls).not.toHaveBeenCalled();
    expect(rtcSpy).not.toHaveBeenCalled();
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
  });

  it("con MSE (Chrome) y sin video/mp4 usa hls.js tras preflight ready", async () => {
    (Hls.isSupported as unknown as jest.Mock).mockReturnValue(true);
    jest
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockImplementation(() => "");

    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";

    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted={true} />);

    const video = screen.getByLabelText(
      "Transmisión en vivo"
    ) as HTMLVideoElement;
    await waitFor(() => {
      expect(mockHlsLoadSource).toHaveBeenCalledWith(hlsUrl);
    });
    expect(Hls).toHaveBeenCalled();
    expect(video.getAttribute("src")).toBeNull();
    expect(String(video.src || "")).not.toContain("stream.m3u8");
    expect(Hls).toHaveBeenCalledWith(
      expect.objectContaining({
        lowLatencyMode: true,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
      })
    );
  });

  it("motor primario MP4 cuando MSE + video/mp4 están disponibles", async () => {
    (Hls.isSupported as unknown as jest.Mock).mockReturnValue(true);
    jest
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockImplementation((type: string) =>
        type === "video/mp4" ? "maybe" : ""
      );

    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted />);

    const video = screen.getByLabelText(
      "Transmisión en vivo"
    ) as HTMLVideoElement;
    await waitFor(() => {
      expect(video.getAttribute("src") || video.src).toContain("stream.mp4");
    });
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
  });

  it("fatal http=404 destruye hls.js de inmediato sin bucle", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const captured: {
      onError?: (_evt: unknown, data: Record<string, unknown>) => void;
    } = {};
    mockHlsOn.mockImplementation(
      (event: string, cb: (...args: unknown[]) => void) => {
        if (event === Hls.Events.ERROR) {
          captured.onError = cb as typeof captured.onError;
        }
      }
    );

    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted showAdminDiagnostics />);

    await waitFor(() => {
      expect(captured.onError).toBeTruthy();
    });

    act(() => {
      captured.onError?.(null, {
        type: "networkError",
        details: "manifestLoadError",
        fatal: true,
        response: { code: 404 },
      });
    });

    await waitFor(() => {
      expect(mockHlsDestroy).toHaveBeenCalled();
    });
    expect(
      screen.getByText("Cámara fuera de línea en este momento")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Estado: Stream no encontrado (404)")
    ).toBeInTheDocument();
    // No debe quedar en "Señal interrumpida — reconectando…"
    expect(
      screen.queryByText(/Señal interrumpida/)
    ).not.toBeInTheDocument();
    warnSpy.mockRestore();
  });

  it("Reintentar manual reinicia intento y vuelve a consultar health", async () => {
    mockHealthMissing();
    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    });
    const callsBefore = (globalThis.fetch as jest.Mock).mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    await waitFor(() => {
      expect((globalThis.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(
        callsBefore
      );
    });
  });

  it("oculta watermark en error y lo muestra al reproducir", async () => {
    const errSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const captured: {
      onError?: (_evt: unknown, data: Record<string, unknown>) => void;
    } = {};
    mockHlsOn.mockImplementation(
      (event: string, cb: (...args: unknown[]) => void) => {
        if (event === Hls.Events.ERROR) {
          captured.onError = cb as typeof captured.onError;
        }
      }
    );

    const hlsUrl =
      "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} showBrandWatermark muted />);

    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();

    const video = screen.getByLabelText(
      "Transmisión en vivo"
    ) as HTMLVideoElement;
    await waitFor(() => {
      expect(mockHlsLoadSource).toHaveBeenCalled();
    });
    fireEvent.playing(video);
    expect(screen.getByText("Vive los mejores puntos")).toBeInTheDocument();

    await waitFor(() => {
      expect(captured.onError).toBeTruthy();
    });
    act(() => {
      captured.onError?.(null, {
        type: "otherError",
        details: "manifestParsingError",
        fatal: true,
        response: { code: 200 },
      });
    });

    await waitFor(() => {
      expect(
        screen.getByText("Transmisión en vivo no disponible")
      ).toBeInTheDocument();
    });
    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();
    expect(errSpy).toHaveBeenCalledWith(
      "[RivieraCamLive]",
      expect.stringContaining("manifestParsingError")
    );
  });
});
