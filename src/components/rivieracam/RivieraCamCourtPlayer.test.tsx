import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RivieraCamCourtPlayer } from "./RivieraCamCourtPlayer";
import type {
  RivieraCamCamera,
  RivieraCamClub,
  RivieraCamCourt,
} from "../../lib/rivieracam/types";
import {
  MAX_CLIP_SEC,
  MIN_CLIP_SEC,
  validateUiClipMarks,
} from "../../lib/rivieracam/clipPolicy";

const mockLoadLiveSession = jest.fn();
const mockLoadCoverageDetail = jest.fn();
const mockRequestPlaybackAt = jest.fn();
const mockCreatePlayerClip = jest.fn();
const mockFetchClipJob = jest.fn();
const mockFetchClipDownloadUrl = jest.fn();

jest.mock("../../lib/rivieracam/catalog", () => ({
  loadLiveSession: (...args: unknown[]) => mockLoadLiveSession(...args),
  loadCoverageDetail: (...args: unknown[]) => mockLoadCoverageDetail(...args),
  requestPlaybackAt: (...args: unknown[]) => mockRequestPlaybackAt(...args),
  createPlayerClip: (...args: unknown[]) => mockCreatePlayerClip(...args),
  fetchClipJob: (...args: unknown[]) => mockFetchClipJob(...args),
  fetchClipDownloadUrl: (...args: unknown[]) =>
    mockFetchClipDownloadUrl(...args),
}));

jest.mock("./RivieraCamLivePlayer", () => {
  const mockReact = require("react") as typeof import("react");
  return {
    RivieraCamLivePlayer: mockReact.forwardRef<
      HTMLVideoElement,
      { hlsUrl: string; onReceivingChange?: (v: boolean) => void }
    >(function MockLivePlayer({ onReceivingChange }, ref) {
      mockReact.useEffect(() => {
        onReceivingChange?.(true);
      }, [onReceivingChange]);
      return mockReact.createElement("video", {
        ref,
        "data-testid": "mock-live-video",
      });
    }),
  };
});

const CLUB: RivieraCamClub = {
  id: "club-1",
  name: "Padelito Warehouse",
  timeZone: "America/Mexico_City",
  logoUrl: null,
  photoUrl: null,
  courtCount: 1,
  cameraCount: 1,
  courts: [],
};

const CAMERA: RivieraCamCamera = {
  id: "cam-1",
  assignmentId: "asg-1",
  name: "Right Cam",
  angleLabel: "Fondo derecho",
  isPrimary: true,
  offersLive: true,
  offersDvr: true,
};

const COURT: RivieraCamCourt = {
  id: "court-1",
  name: "Cancha 1",
  photoUrl: null,
  cameras: [CAMERA],
};


async function unlockReplayStudio() {
  const btn = await screen.findByRole("button", { name: /Ver Replay/i });
  fireEvent.click(btn);
  await screen.findByRole("button", { name: "1x" });
}

describe("clipPolicy UI helpers", () => {
  it("valida 2..300 s y fin posterior a inicio", () => {
    const t0 = Date.parse("2026-12-03T15:45:00.000Z");
    expect(validateUiClipMarks(null, t0).ok).toBe(false);
    expect(validateUiClipMarks(t0, t0 - 1000).ok).toBe(false);
    expect(validateUiClipMarks(t0, t0 + (MIN_CLIP_SEC - 0.5) * 1000).ok).toBe(
      false
    );
    expect(validateUiClipMarks(t0, t0 + MIN_CLIP_SEC * 1000).ok).toBe(true);
    expect(validateUiClipMarks(t0, t0 + MAX_CLIP_SEC * 1000).ok).toBe(true);
    expect(validateUiClipMarks(t0, t0 + (MAX_CLIP_SEC + 1) * 1000).ok).toBe(
      false
    );
  });
});

describe("RivieraCamCourtPlayer — marcas, descarga firmada y velocidad histórica", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadLiveSession.mockResolvedValue({
      status: "live",
      hlsUrl: "https://example.test/live/index.m3u8",
      latencyMs: 6000,
      maxClipSec: 300,
      clipWindow: null,
    });
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready",
      segments: [
        {
          startMin: 7 * 60,
          endMin: 23 * 60,
          kind: "recorded",
        },
        {
          startMin: 9 * 60 + 45,
          endMin: 10 * 60,
          kind: "cloud",
          r2Key: "padelito/ch0/2026-12-03/09-45.mp4",
        },
      ],
      cloudSlots: [
        {
          startMin: 9 * 60 + 45,
          endMin: 10 * 60,
          label: "09:45",
          r2Key: "padelito/ch0/2026-12-03/09-45.mp4",
          kind: "cloud",
        },
      ],
      recordedDates: ["2026-12-03", "2026-12-04"],
    });
    mockRequestPlaybackAt.mockResolvedValue({
      status: "ready",
      playbackUrl: "https://example.test/hist/window.mp4",
      windowStartAt: "2026-12-03T15:45:00.000Z",
      windowEndAt: "2026-12-03T15:46:30.000Z",
      windowSec: 90,
    });
    jest
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.resolve());
    jest
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("limpia marcas al cambiar de fecha o de modo y respeta velocidad 1x con marcas en tiempo real", async () => {
    const { rerender } = render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-03"
        selectedMin={9 * 60 + 45}
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={jest.fn()}
      />
    );

    await unlockReplayStudio();
    const btn1x = screen.getByRole("button", { name: "1x" });
    expect(btn1x).toHaveClass("is-active");
    const btn2x = screen.getByRole("button", { name: "2x" });

    const video = screen.getByLabelText(
      "Grabación histórica"
    ) as HTMLVideoElement;
    expect(video).toBeTruthy();

    // Cambiar velocidad a 2x y verificar que las marcas siguen usando video.currentTime (tiempo real DVR)
    fireEvent.click(btn2x);
    expect(btn2x).toHaveClass("is-active");
    expect(video.playbackRate).toBe(2);

    Object.defineProperty(video, "currentTime", {
      value: 10,
      configurable: true,
      writable: true,
    });
    fireEvent.click(screen.getByRole("button", { name: /Marcar inicio/i }));

    Object.defineProperty(video, "currentTime", {
      value: 20,
      configurable: true,
      writable: true,
    });
    fireEvent.click(screen.getByRole("button", { name: /Marcar fin/i }));

    expect(screen.getByText("10s")).toBeInTheDocument();

    // Exportar clip -> primero preparing, luego ready -> firma URL SOLO al pulsar "Listo, descargar"
    mockCreatePlayerClip.mockResolvedValueOnce({
      status: "preparing",
      jobStatus: "queued",
      jobId: "job-abc",
      fileName: "riviera-open_cancha-1_2026-12-03_0945-0945.mp4",
    });
    mockFetchClipJob.mockResolvedValueOnce({
      status: "ready",
      jobStatus: "ready",
      jobId: "job-abc",
      fileName: "riviera-open_cancha-1_2026-12-03_0945-0945.mp4",
    });
    mockFetchClipDownloadUrl.mockResolvedValueOnce({
      status: "ready",
      jobStatus: "ready",
      jobId: "job-abc",
      fileName: "riviera-open_cancha-1_2026-12-03_0945-0945.mp4",
      downloadUrl: "https://signed.example/clip.mp4?download=riviera-open_cancha-1_2026-12-03_0945-0945.mp4",
    });

    fireEvent.click(screen.getByRole("button", { name: /Descargar Clip \(MP4\)/i }));

    await waitFor(() => {
      expect(mockCreatePlayerClip).toHaveBeenCalledWith(
        expect.objectContaining({
          assignmentId: "asg-1",
          startAt: "2026-12-03T15:45:10.000Z",
          endAt: "2026-12-03T15:45:20.000Z",
          origin: "history_mark",
        })
      );
    });

    const readyBtn = await screen.findByRole("button", {
      name: /Listo · Descargar Clip \(MP4\)/i,
    });
    expect(mockFetchClipDownloadUrl).not.toHaveBeenCalled();

    const anchorClickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    fireEvent.click(readyBtn);
    await waitFor(() => {
      expect(mockFetchClipDownloadUrl).toHaveBeenCalledWith("job-abc");
    });
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);

    // Cambiar de fecha limpia las marcas y reinicia velocidad a 1x
    rerender(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-02"
        selectedMin={9 * 60 + 45}
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={jest.fn()}
      />
    );
    expect(
      screen.getByRole("heading", { name: /Horario de tu partido/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();

    // Tras cambiar fecha vuelve al selector; reabrir replay y luego directo
    await unlockReplayStudio();
    fireEvent.click(screen.getByRole("button", { name: /En vivo/i }));
    await waitFor(() => {
      expect(
        screen.queryByRole("group", { name: /Velocidad de reproducción/i })
      ).not.toBeInTheDocument();
    });
  });

  it("muestra error legible y botón Reintentar si falla la exportación", async () => {
    render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-03"
        selectedMin={9 * 60 + 45}
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={jest.fn()}
      />
    );

    await unlockReplayStudio();
    const video = screen.getByLabelText(
      "Grabación histórica"
    ) as HTMLVideoElement;

    Object.defineProperty(video, "currentTime", { value: 5, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Marcar inicio/i }));
    Object.defineProperty(video, "currentTime", { value: 15, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Marcar fin/i }));

    mockCreatePlayerClip.mockResolvedValueOnce({
      status: "failed",
      message: "Ya tienes 3 clips en proceso.",
    });

    fireEvent.click(screen.getByRole("button", { name: /Descargar Clip \(MP4\)/i }));

    expect(
      await screen.findByText(/Ya tienes 3 clips en proceso/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Reintentar/i })
    ).toBeInTheDocument();
  });

  it("ofrece Turnos Rápidos, pickers oscuros sin inputs nativos, tooltip al scrub y Clip últimos 25s + Compartir", async () => {
    const dualCourt: RivieraCamCourt = {
      id: "court-1",
      name: "Cancha 1",
      photoUrl: null,
      cameras: [
        CAMERA,
        {
          id: "cam-2",
          assignmentId: "asg-2",
          name: "Cam Left",
          angleLabel: "Fondo izquierdo",
          isPrimary: false,
          offersLive: false,
          offersDvr: true,
        },
      ],
    };
    const onAngleChange = jest.fn();
    render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={dualCourt}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-03"
        selectedMin={9 * 60 + 45}
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={jest.fn()}
        onAngleChange={onAngleChange}
      />
    );

    // Pantalla inicial = horario (sin video)
    expect(
      screen.getByRole("heading", { name: /Horario de tu partido/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();

    // Cero inputs nativos blancos de fecha/hora (se usan botones y diálogos custom)
    expect(screen.queryByDisplayValue("2026-12-03")).toBeNull();
    expect(screen.queryByDisplayValue("09:45")).toBeNull();

    // Turnos del día (chips horarios a partir del coverage)
    expect(
      await screen.findByRole("group", { name: /Turnos disponibles del día/i })
    ).toBeInTheDocument();

    // Switch de ángulo de cámara en la tarjeta de horario
    const leftBtn = screen.getByRole("button", { name: "Fondo izquierdo" });
    fireEvent.click(leftBtn);
    expect(onAngleChange).toHaveBeenCalledWith("asg-2");

    // Pickers oscuros custom
    fireEvent.click(screen.getByRole("button", { name: /Elegir fecha en calendario/i }));
    expect(screen.getByRole("dialog", { name: /Calendario de grabaciones/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Elegir hora exacta/i }));
    expect(screen.getByRole("dialog", { name: /Selector de hora exacta/i })).toBeInTheDocument();

    await unlockReplayStudio();

    // Tooltip flotante sobre la línea de tiempo
    const slider = screen.getByRole("slider", { name: /Línea de tiempo/i });
    jest.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      width: 1000,
      top: 0,
      right: 1000,
      bottom: 30,
      height: 30,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.mouseMove(slider, { clientX: 500 });
    expect(screen.getByText("15:00:00")).toBeInTheDocument();

    // Clip rápido últimos 25s
    const video = screen.getByLabelText("Grabación histórica") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { value: 45, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Clip últimos 25s/i }));
    expect(screen.getByText("25s")).toBeInTheDocument();

    // Botón Compartir usando Web Share API cuando existe
    const shareMock = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      value: shareMock,
      configurable: true,
    });
    mockCreatePlayerClip.mockResolvedValueOnce({
      status: "ready",
      jobStatus: "ready",
      jobId: "job-share",
      fileName: "riviera-open-jugada.mp4",
    });
    mockFetchClipDownloadUrl.mockResolvedValueOnce({
      status: "ready",
      jobStatus: "ready",
      jobId: "job-share",
      fileName: "riviera-open-jugada.mp4",
      downloadUrl: "https://signed.example/clip-share.mp4",
    });

    fireEvent.click(screen.getByRole("button", { name: /Compartir/i }));
    await waitFor(() => {
      expect(shareMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://signed.example/clip-share.mp4",
        })
      );
    });
  });
});
