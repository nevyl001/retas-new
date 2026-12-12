import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

jest.mock("hls.js", () => {
  const MockHls = jest.fn().mockImplementation(() => ({
    loadSource: mockHlsLoadSource,
    attachMedia: mockHlsAttachMedia,
    destroy: mockHlsDestroy,
    on: mockHlsOn,
    startLoad: jest.fn(),
    recoverMediaError: jest.fn(),
  }));
  Object.assign(MockHls, {
    isSupported: jest.fn(() => true),
    Events: {
      MEDIA_ATTACHED: "hlsMediaAttached",
      MANIFEST_PARSED: "hlsManifestParsed",
      ERROR: "hlsError",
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

describe("RivieraCamLivePlayer — HLS", () => {
  const origRtc = globalThis.RTCPeerConnection;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    (Hls as unknown as jest.Mock).mockImplementation(() => ({
      loadSource: mockHlsLoadSource,
      attachMedia: mockHlsAttachMedia,
      destroy: mockHlsDestroy,
      on: mockHlsOn,
      startLoad: jest.fn(),
      recoverMediaError: jest.fn(),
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
    jest.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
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
    expect(Hls).not.toHaveBeenCalled();
    expect(rtcSpy).not.toHaveBeenCalled();
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
  });

  it("con MSE (Chrome/Safari desktop) usa hls.js aunque canPlayType(mpegurl) sea maybe", async () => {
    (Hls.isSupported as unknown as jest.Mock).mockReturnValue(true);
    jest
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockImplementation((type: string) =>
        type === "application/vnd.apple.mpegurl" ? "maybe" : ""
      );
    globalThis.RTCPeerConnection =
      undefined as unknown as typeof RTCPeerConnection;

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
  });

  it("oculta watermark y códigos técnicos en error, loguea en console.error y muestra watermark al reproducir", async () => {
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const captured: {
      onError?: (_evt: unknown, data: Record<string, unknown>) => void;
    } = {};
    mockHlsOn.mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
      if (event === Hls.Events.ERROR) {
        captured.onError = cb as typeof captured.onError;
      }
    });

    const hlsUrl = "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";
    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} showBrandWatermark muted />);

    // Durante la conexión no se renderiza el watermark
    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();

    const video = screen.getByLabelText("Transmisión en vivo") as HTMLVideoElement;
    fireEvent.playing(video);
    expect(screen.getByText("Vive los mejores puntos")).toBeInTheDocument();

    // Dispara error fatal HLS -> sin texto técnico en pantalla, con watermark oculto y detalle solo en console.error
    await waitFor(() => {
      expect(captured.onError).toBeTruthy();
    });
    captured.onError?.(null, {
      type: "otherError",
      details: "manifestParsingError",
      fatal: true,
      response: { code: 200 },
    });

    await waitFor(() => {
      expect(screen.getByText("Transmisión en vivo no disponible")).toBeInTheDocument();
    });
    expect(screen.queryByText(/manifestParsingError/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/http=200/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();
    expect(errSpy).toHaveBeenCalledWith(
      "[RivieraCamLive]",
      expect.stringContaining("manifestParsingError")
    );
  });
});
