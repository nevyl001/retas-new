import React from "react";
import "@testing-library/jest-dom";
import { render, screen, waitFor } from "@testing-library/react";
import Hls from "hls.js";
import { RivieraCamLivePlayer, sdpHasActiveAudio } from "./RivieraCamLivePlayer";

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

describe("RivieraCamLivePlayer — audio WebRTC/HLS", () => {
  const origRtc = globalThis.RTCPeerConnection;
  const origFetch = globalThis.fetch;
  const origMediaStream = globalThis.MediaStream;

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
      if (event === Hls.Events.MEDIA_ATTACHED || event === Hls.Events.MANIFEST_PARSED) {
        queueMicrotask(cb);
      }
    });
    jest
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockReturnValue("");
    jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    jest
      .spyOn(HTMLMediaElement.prototype, "load")
      .mockImplementation(() => undefined);
    globalThis.MediaStream = jest.fn().mockImplementation((tracks?: unknown[]) => ({
      getTracks: () => tracks || [],
      addTrack: jest.fn(),
    })) as unknown as typeof MediaStream;
  });

  afterEach(() => {
    globalThis.RTCPeerConnection = origRtc;
    globalThis.fetch = origFetch;
    globalThis.MediaStream = origMediaStream;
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

  it("cambia a HLS con audio desmuteado cuando WebRTC trae m=audio inactive y el usuario activa audio", async () => {
    const mockClose = jest.fn();
    const mockPc = {
      iceGatheringState: "complete",
      localDescription: { sdp: "v=0\r\nm=video 9\r\n" },
      addTransceiver: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      createOffer: jest.fn().mockResolvedValue({ type: "offer", sdp: "v=0" }),
      setLocalDescription: jest.fn().mockResolvedValue(undefined),
      setRemoteDescription: jest.fn().mockResolvedValue(undefined),
      getReceivers: jest.fn().mockReturnValue([{ track: { kind: "video" } }]),
      close: mockClose,
    };
    globalThis.RTCPeerConnection = jest
      .fn()
      .mockImplementation(() => mockPc) as unknown as typeof RTCPeerConnection;

    const inactiveSdp =
      "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=inactive\r\n";
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => inactiveSdp,
    } as unknown as Response);

    const hlsUrl = "https://stream.example.com/api/stream.m3u8?src=padelito_ch0";
    const webrtcUrl = "https://stream.example.com/api/webrtc?src=padelito_ch0";

    const { rerender } = render(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl={webrtcUrl}
        muted={true}
      />
    );

    const video = screen.getByLabelText("Transmisión en vivo") as HTMLVideoElement;
    await waitFor(() => {
      expect(mockPc.setRemoteDescription).toHaveBeenCalledTimes(1);
    });
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
    expect(video.muted).toBe(true);

    // Usuario pulsa «Activar audio» (muted → false): cierra WebRTC mudo y arranca HLS con AAC.
    rerender(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl={webrtcUrl}
        muted={false}
      />
    );

    await waitFor(() => {
      expect(mockHlsLoadSource).toHaveBeenCalledWith(hlsUrl);
    });
    expect(mockClose).toHaveBeenCalled();
    expect(video.muted).toBe(false);
    expect(video.hasAttribute("muted")).toBe(false);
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

    const video = screen.getByLabelText("Transmisión en vivo") as HTMLVideoElement;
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
    globalThis.RTCPeerConnection = undefined as unknown as typeof RTCPeerConnection;

    const hlsUrl = "https://live-padelito.rivieraopen.com/api/stream.m3u8?src=padelito_ch0";

    render(<RivieraCamLivePlayer hlsUrl={hlsUrl} muted={true} />);

    const video = screen.getByLabelText("Transmisión en vivo") as HTMLVideoElement;
    await waitFor(() => {
      expect(mockHlsLoadSource).toHaveBeenCalledWith(hlsUrl);
    });
    expect(Hls).toHaveBeenCalled();
    expect(video.getAttribute("src")).toBeNull();
    expect(String(video.src || "")).not.toContain("stream.m3u8");
  });

  it("desmutea WebRTC sin recargar HLS cuando go2rtc ya entrega Opus activo", async () => {
    const mockClose = jest.fn();
    const mockPc = {
      iceGatheringState: "complete",
      localDescription: { sdp: "v=0\r\nm=video 9\r\n" },
      addTransceiver: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      createOffer: jest.fn().mockResolvedValue({ type: "offer", sdp: "v=0" }),
      setLocalDescription: jest.fn().mockResolvedValue(undefined),
      setRemoteDescription: jest.fn().mockResolvedValue(undefined),
      getReceivers: jest.fn().mockReturnValue([
        { track: { kind: "video" } },
        { track: { kind: "audio" } },
      ]),
      close: mockClose,
    };
    globalThis.RTCPeerConnection = jest
      .fn()
      .mockImplementation(() => mockPc) as unknown as typeof RTCPeerConnection;

    const activeSdp =
      "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendonly\r\n";
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => activeSdp,
    } as unknown as Response);

    const hlsUrl = "https://stream.example.com/api/stream.m3u8?src=padelito_ch0";
    const webrtcUrl = "https://stream.example.com/api/webrtc?src=padelito_ch0";

    const { rerender } = render(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl={webrtcUrl}
        muted={true}
      />
    );

    const video = screen.getByLabelText("Transmisión en vivo") as HTMLVideoElement;
    await waitFor(() => {
      expect(mockPc.setRemoteDescription).toHaveBeenCalledTimes(1);
    });

    rerender(
      <RivieraCamLivePlayer
        hlsUrl={hlsUrl}
        webrtcUrl={webrtcUrl}
        muted={false}
      />
    );

    expect(video.muted).toBe(false);
    expect(mockClose).not.toHaveBeenCalled();
    expect(mockHlsLoadSource).not.toHaveBeenCalled();
  });
});
