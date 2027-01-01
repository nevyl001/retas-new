import React from "react";
import "@testing-library/jest-dom";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { RivieraCamCourtPlayer } from "./RivieraCamCourtPlayer";
import type {
  RivieraCamCamera,
  RivieraCamClub,
  RivieraCamCourt,
} from "../../lib/rivieracam/types";
import {
  MAX_CLIP_SEC,
  MIN_CLIP_SEC,
  clampUiClipRange,
  formatClipElapsedLabel,
  formatClipProgressMessage,
  isPermanentClipJobError,
  validateUiClipMarks,
} from "../../lib/rivieracam/clipPolicy";
import * as coverageUtils from "../../lib/rivieracam/coverageUtils";

const FIXED_TODAY = "2026-12-03";
const FIXED_YESTERDAY = "2026-12-02";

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


function makeCloudSlots(
  startMin: number,
  count: number,
  date = "2026-12-03"
): Array<{
  startMin: number;
  endMin: number;
  label: string;
  r2Key: string;
  kind: "cloud";
}> {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const m = startMin + i * 15;
    const hh = String(Math.floor(m / 60)).padStart(2, "0");
    const mm = String(m % 60).padStart(2, "0");
    out.push({
      startMin: m,
      endMin: m + 15,
      label: `${hh}:${mm}`,
      r2Key: `padelito/ch0/${date}/${hh}-${mm}.mp4`,
      kind: "cloud" as const,
    });
  }
  return out;
}

async function unlockReplayStudio() {
  const btn = await screen.findByRole("button", { name: /Ver grabación/i });
  await waitFor(() => expect(btn).not.toBeDisabled());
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

  it("clampUiClipRange recorta al máximo y marca permanentes", () => {
    const t0 = Date.parse("2026-12-03T15:45:00.000Z");
    const over = clampUiClipRange(t0, t0 + (MAX_CLIP_SEC + 30) * 1000, MAX_CLIP_SEC);
    expect(over.clamped).toBe(true);
    expect(over.durationSec).toBe(MAX_CLIP_SEC);
    expect(over.message).toMatch(/Recortamos/);
    expect(isPermanentClipJobError("clip_too_long")).toBe(true);
    expect(isPermanentClipJobError("nvr_unreachable")).toBe(false);
  });

  it("mensajes de progreso premium y cronómetro tabular", () => {
    expect(formatClipElapsedLabel(6)).toBe("00:06s");
    expect(formatClipProgressMessage(2, "queued")).toMatch(/Conectando/);
    expect(formatClipProgressMessage(6, "claimed")).toMatch(/procesando/i);
    expect(formatClipProgressMessage(14, "claimed")).toMatch(/Riviera Open/);
    expect(formatClipProgressMessage(22, "uploading")).toMatch(/optimizando/i);
  });
});

describe("RivieraCamCourtPlayer — marcas, descarga firmada y velocidad histórica", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(coverageUtils, "civilDateInTimeZone").mockReturnValue(FIXED_TODAY);
    mockLoadLiveSession.mockResolvedValue({
      status: "live",
      hlsUrl: "https://example.test/live/index.m3u8",
      latencyMs: 6000,
      maxClipSec: 300,
      clipWindow: null,
    });
    const defaultCloud = makeCloudSlots(9 * 60, 12);
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready",
      segments: defaultCloud.map((s) => ({
        startMin: s.startMin,
        endMin: s.endMin,
        kind: "cloud" as const,
        r2Key: s.r2Key,
      })),
      cloudSlots: defaultCloud,
      recordedDates: ["2026-12-03", "2026-12-04"],
    });
    mockRequestPlaybackAt.mockResolvedValue({
      status: "ready",
      playbackUrl: "https://example.test/hist/window.mp4",
      windowStartAt: "2026-12-03T15:45:00.000Z",
      windowEndAt: "2026-12-03T16:00:00.000Z",
      windowSec: 900,
    });
    mockFetchClipDownloadUrl.mockResolvedValue({
      status: "ready",
      downloadUrl: "https://signed.example/clip.mp4?download=riviera-open-clip.mp4",
      fileName: "riviera-open-clip.mp4",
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

    // Exportar clip -> preparing, luego ready -> descarga automática al quedar listo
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

    const anchorClickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    fireEvent.click(
      screen.getByRole("button", { name: /^Descargar MP4$/i })
    );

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

    await waitFor(() => {
      expect(mockFetchClipDownloadUrl).toHaveBeenCalledWith("job-abc");
    });
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText(/Descargado/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Clips de esta sesión/i)).toBeInTheDocument();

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
      screen.getByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();

    // Tras cambiar fecha vuelve al selector; reabrir replay y luego pasar a En vivo
    await unlockReplayStudio();
    fireEvent.click(screen.getByRole("tab", { name: /En vivo/i }));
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

    fireEvent.click(
      screen.getByRole("button", { name: /^Descargar MP4$/i })
    );

    expect(
      await screen.findByText(/Ya tienes 3 clips en proceso/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Reintentar/i })
    ).toBeInTheDocument();
  });

  it("ofrece Selector Wheel de partido, pickers oscuros sin inputs nativos, timeline del partido, preset Últimos 25s y Compartir", async () => {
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
      screen.getByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();

    // Cero inputs nativos blancos de fecha/hora (se usan botones y diálogos custom)
    expect(screen.queryByDisplayValue("2026-12-03")).toBeNull();
    expect(screen.queryByDisplayValue("09:45")).toBeNull();

    // Franja, hora, minutos y duración estilo Broadcast
    expect(
      await screen.findByRole("group", { name: /Franja horaria/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: /Hora de inicio/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: /Minutos de inicio/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: /Duración del partido/i })
    ).toBeInTheDocument();

    // Switch de ángulo de cámara en la tarjeta de horario (etiqueta interna, no en breadcrumb)
    const leftBtn = screen.getByRole("button", { name: "Fondo izquierdo" });
    fireEvent.click(leftBtn);
    expect(onAngleChange).toHaveBeenCalledWith("asg-2");
    const crumb = screen.getByText((_, el) => el?.classList.contains("rcam-breadcrumb") ?? false);
    expect(crumb).toHaveTextContent(/Padelito Warehouse/);
    expect(crumb).toHaveTextContent(/Cancha 1/);
    expect(crumb).toHaveTextContent(/09:45–11:15/);
    expect(crumb).not.toHaveTextContent(/Fondo derecho/i);
    const selection = screen.getByRole("region", { name: "Grabación seleccionada" });
    expect(selection).toHaveTextContent("Cancha 1 · Fondo derecho");
    // Replay Studio limpio sin directo superpuesto; selector de modo protagonista En vivo / Grabaciones pasadas
    expect(screen.queryByTestId("mock-live-video")).not.toBeInTheDocument();
    expect(screen.queryByText("EN VIVO")).not.toBeInTheDocument();
    const modoGroup = screen.getByRole("tablist", {
      name: /Modo de visualización de la cancha/i,
    });
    expect(
      within(modoGroup).getByRole("tab", { name: /En vivo/i })
    ).toBeInTheDocument();
    expect(
      within(modoGroup).getByRole("tab", { name: /Grabaciones pasadas/i })
    ).toBeInTheDocument();
    const fechaGroup = screen.getByRole("group", { name: /^Fecha$/i });
    expect(within(fechaGroup).getByRole("button", { name: /^Hoy$/i })).toBeInTheDocument();
    expect(within(fechaGroup).getByRole("button", { name: /^Ayer$/i })).toBeInTheDocument();
    fireEvent.click(within(fechaGroup).getByRole("button", { name: /^Hoy$/i }));
    expect(selection).toHaveTextContent("09:45 – 11:15");
    expect(
      screen.queryByRole("button", { name: /Elegir fecha en calendario/i })
    ).toBeNull();
    expect(
      screen.queryByRole("dialog", { name: /Calendario de grabaciones/i })
    ).toBeNull();

    await unlockReplayStudio();

    // Tooltip flotante sobre la línea de tiempo del partido (09:45–11:15 -> punto medio 10:30:00)
    const slider = screen.getByRole("slider", { name: /Línea de tiempo del partido/i });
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
    expect(screen.getByText("10:30:00")).toBeInTheDocument();

    // El estado de reproducción queda en la barra, fuera del video.
    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();
    const video = screen.getByLabelText("Grabación histórica") as HTMLVideoElement;
    fireEvent.playing(video);
    expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();
    expect(screen.queryByText("en Riviera Open")).not.toBeInTheDocument();
    expect(screen.getByText("GRABACIÓN")).toBeVisible();
    expect(screen.getByText("Cancha 1 · Fondo derecho")).toBeVisible();
    Object.defineProperty(video, "currentTime", { value: 45, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Últimos 25s/i }));
    expect(screen.getByText(/· 25s$/)).toBeInTheDocument();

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

  it("preselecciona primer bloque R2, ajusta duración/nudge y continúa al siguiente bloque en 2x al terminar", async () => {
    const onMinutesChange = jest.fn();
    const nightCloud = makeCloudSlots(19 * 60, 8);
    mockLoadCoverageDetail.mockResolvedValueOnce({
      status: "ready",
      segments: nightCloud.map((s) => ({
        startMin: s.startMin,
        endMin: s.endMin,
        kind: "cloud" as const,
        r2Key: s.r2Key,
      })),
      cloudSlots: nightCloud,
      recordedDates: ["2026-12-03"],
    });

    mockRequestPlaybackAt
      .mockResolvedValueOnce({
        status: "ready",
        playbackUrl: "https://example.test/hist/19-00.mp4",
        windowStartAt: "2026-12-04T01:00:00.000Z",
        windowEndAt: "2026-12-04T01:15:00.000Z",
        windowSec: 900,
      })
      .mockResolvedValueOnce({
        status: "ready",
        playbackUrl: "https://example.test/hist/19-15.mp4",
        windowStartAt: "2026-12-04T01:15:00.000Z",
        windowEndAt: "2026-12-04T01:30:00.000Z",
        windowSec: 900,
      });

    function ControlledCourtPlayer() {
      const [min, setMin] = React.useState(7 * 60);
      return (
        <RivieraCamCourtPlayer
          club={CLUB}
          court={COURT}
          camera={CAMERA}
          assignmentId="asg-1"
          timeZone="America/Mexico_City"
          selectedDate="2026-12-03"
          selectedMin={min}
          onBack={jest.fn()}
          onDateChange={jest.fn()}
          onMinutesChange={(next) => {
            onMinutesChange(next);
            setMin(next);
          }}
        />
      );
    }

    render(<ControlledCourtPlayer />);

    // Cloud-only: preselecciona el primer bloque R2 (19:00), no el último
    await waitFor(() => {
      expect(onMinutesChange).toHaveBeenCalledWith(19 * 60);
    });
    fireEvent.click(screen.getByRole("button", { name: "60 min" }));
    expect(
      screen.getByRole("button", { name: /Ver grabación · 19:00 – 20:00/i })
    ).toBeInTheDocument();

    await unlockReplayStudio();

    // Selecciona velocidad 2x y dispara fin de bloque (auto-advance a 19:15)
    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    const video = screen.getByLabelText("Grabación histórica") as HTMLVideoElement;
    expect(video.playbackRate).toBe(2);

    fireEvent.ended(video);
    await waitFor(() => {
      expect(onMinutesChange).toHaveBeenCalledWith(19 * 60 + 15);
    });
    expect(video.playbackRate).toBe(2);

    // Clip 1-tap con preset 15s + +5s nudge -> guardar en sesión y exportar (20s)
    Object.defineProperty(video, "currentTime", { value: 60, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Últimos 15s/i }));
    expect(screen.getByText(/· 15s$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ampliar 5 segundos/i }));
    expect(screen.getByText(/· 20s$/)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Guardar clip en sesión/i })
    );
    expect(screen.getByText(/Clip guardado en la sesión/i)).toBeInTheDocument();
    expect(screen.getByText(/20s · Guardado/i)).toBeInTheDocument();

    mockCreatePlayerClip.mockResolvedValueOnce({
      status: "ready",
      jobStatus: "ready",
      jobId: "job-onetap",
      fileName: "riviera-open-onetap.mp4",
    });
    fireEvent.click(
      screen.getByRole("button", { name: /^Descargar MP4$/i })
    );
    await waitFor(() => {
      expect(mockCreatePlayerClip).toHaveBeenCalledWith(
        expect.objectContaining({
          assignmentId: "asg-1",
          origin: "history_mark",
        })
      );
    });
  });

  it.each([
    [60, "13:00–14:00"],
    [60, "Ir al último horario disponible"],
    [90, "Ir al último horario disponible"],
  ] as const)("desde 07:45 (%i min), %s solo selecciona hasta pulsar Ver grabación", async (duration, action) => {
    // El último bloque aislado a las 15:00 no forma un partido completo.
    const slots = [...makeCloudSlots(465, 1), ...makeCloudSlots(780, 4), ...makeCloudSlots(900, 1)];
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready", segments: slots, cloudSlots: slots, recordedDates: [FIXED_TODAY],
    });
    mockRequestPlaybackAt.mockResolvedValueOnce({
      status: "ready", playbackUrl: "https://example.test/hist/window.mp4",
      windowStartAt: "2026-12-03T19:00:00.000Z", windowEndAt: "2026-12-03T19:15:00.000Z",
      windowSec: 900,
    });
    const confirm = jest.fn();
    function Schedule() {
      const [minutes, setMinutes] = React.useState(465);
      const [length, setLength] = React.useState<60 | 90 | 120>(duration);
      return (
        <RivieraCamCourtPlayer
          club={CLUB} court={COURT} camera={CAMERA} assignmentId="asg-1"
          timeZone="America/Mexico_City" selectedDate={FIXED_TODAY}
          selectedMin={minutes} selectedDurationMin={length}
          onBack={jest.fn()} onDateChange={jest.fn()}
          onMinutesChange={(next, nextDuration) => {
            setMinutes(next);
            if (nextDuration != null) setLength(nextDuration);
          }}
          onDurationChange={setLength} onConfirmReplay={confirm}
        />
      );
    }
    render(<Schedule />);
    expect(await screen.findByText(`Grabación parcial · 1/${duration / 15} bloques`)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Ver grabación/i })).toBeNull();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(confirm).not.toHaveBeenCalled();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();
    const play = () => screen.getByRole("button", { name: "Ver grabación · 13:00 – 14:00" });
    expect(play()).toBeVisible();
    // Volver a una hora disponible por cualquiera de los controles sigue siendo una edición.
    for (const name of ["12", "13", ":15", ":00", "Sumar 15 minutos", "Restar 15 minutos", "90 min", "60 min"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(confirm).not.toHaveBeenCalled();
      expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    }
    fireEvent.click(play());
    expect(await screen.findByLabelText("Grabación histórica")).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith({ date: FIXED_TODAY, minutes: 780, durationMin: 60 });
    expect(mockRequestPlaybackAt).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Grabación parcial/i)).toBeNull();
  });

  it("no solicita video en el selector, maneja cobertura parcial/vacía y conserva borrador con Cambiar horario", async () => {
    // Escenario A: cobertura vacía -> sin solicitudes de video, motivo visible y sin CTA de reproducción
    mockLoadCoverageDetail.mockResolvedValueOnce({
      status: "gap",
      segments: [{ startMin: 420, endMin: 1380, kind: "gap" }],
      cloudSlots: [],
      recordedDates: [],
    });

    const onMinutesEmpty = jest.fn();
    const { unmount } = render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-03"
        selectedMin={9 * 60}
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={onMinutesEmpty}
      />
    );

    expect(await screen.findByText("Sin grabación completa")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Ver grabación/i })).toBeNull();
    // Sin grabación no dispara replay ni directo automático
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    expect(mockLoadLiveSession).not.toHaveBeenCalled();
    unmount();

    // Escenario B: cobertura parcial cloud-only → CTA bloqueado (sin NVR)
    const partialSlots = makeCloudSlots(9 * 60 + 15, 1);
    mockLoadCoverageDetail.mockResolvedValueOnce({
      status: "ready",
      segments: [
        { startMin: 420, endMin: 9 * 60 + 15, kind: "gap" },
        {
          startMin: 9 * 60 + 15,
          endMin: 9 * 60 + 30,
          kind: "cloud",
          r2Key: partialSlots[0].r2Key,
        },
        { startMin: 9 * 60 + 30, endMin: 1380, kind: "gap" },
      ],
      cloudSlots: partialSlots,
      recordedDates: ["2026-12-03"],
    });

    const onConfirmReplay = jest.fn();
    const onReturnToSchedule = jest.fn();

    function PartialPlayer() {
      const [min, setMin] = React.useState(9 * 60 + 15);
      return (
        <RivieraCamCourtPlayer
          club={CLUB}
          court={COURT}
          camera={CAMERA}
          assignmentId="asg-1"
          timeZone="America/Mexico_City"
          selectedDate="2026-12-03"
          selectedMin={min}
          onBack={jest.fn()}
          onDateChange={jest.fn()}
          onMinutesChange={setMin}
          onConfirmReplay={onConfirmReplay}
          onReturnToSchedule={onReturnToSchedule}
        />
      );
    }

    render(<PartialPlayer />);

    expect(await screen.findByText("Grabación parcial · 1/6 bloques")).toBeVisible();
    expect(screen.getAllByText(/Grabación parcial/i)).toHaveLength(1);
    expect(screen.getByText("09:15 – 10:45")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Ver grabación/i })).toBeNull();
    expect(screen.queryByText("Sin grabación completa")).toBeNull();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    expect(mockLoadLiveSession).not.toHaveBeenCalled();
    expect(onConfirmReplay).not.toHaveBeenCalled();
  });

  it("solo muestra Hoy/Ayer, actualiza al cambiar de día y clampa anteayer a Hoy", async () => {
    const dayCloud = makeCloudSlots(10 * 60, 8);
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready",
      segments: dayCloud.map((s) => ({
        startMin: s.startMin,
        endMin: s.endMin,
        kind: "cloud" as const,
        r2Key: s.r2Key,
      })),
      cloudSlots: dayCloud,
      recordedDates: [FIXED_TODAY, FIXED_YESTERDAY],
    });

    const onDateChange = jest.fn();
    const { rerender } = render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate={FIXED_TODAY}
        selectedMin={10 * 60}
        onBack={jest.fn()}
        onDateChange={onDateChange}
        onMinutesChange={jest.fn()}
      />
    );

    const modoGroup = await screen.findByRole("tablist", {
      name: /Modo de visualización de la cancha/i,
    });
    expect(within(modoGroup).getAllByRole("tab")).toHaveLength(2);
    expect(
      within(modoGroup).getByRole("tab", { name: /En vivo/i })
    ).toBeInTheDocument();
    expect(
      within(modoGroup).getByRole("tab", { name: /Grabaciones pasadas/i })
    ).toBeInTheDocument();

    const fechaGroup = screen.getByRole("group", { name: /^Fecha$/i });
    expect(within(fechaGroup).getAllByRole("button")).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: /Calendario|Elegir fecha/i })
    ).toBeNull();

    fireEvent.click(within(fechaGroup).getByRole("button", { name: /^Ayer$/i }));
    expect(onDateChange).toHaveBeenCalledWith(FIXED_YESTERDAY);

    rerender(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate="2026-12-01"
        selectedMin={10 * 60}
        onBack={jest.fn()}
        onDateChange={onDateChange}
        onMinutesChange={jest.fn()}
      />
    );
    await waitFor(() => {
      expect(onDateChange).toHaveBeenCalledWith(FIXED_TODAY);
    });
  });

  it.each(["live", "find"] as const)("pausa los reintentos de %s en segundo plano y reanuda una vez", async sessionView => {
    jest.useFakeTimers();
    const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(false);
    try {
      const request = sessionView === "live" ? mockLoadLiveSession : mockLoadCoverageDetail;
      request.mockResolvedValueOnce({ status: sessionView === "live" ? "offline" : "searching" });
      const { unmount } = render(
        <RivieraCamCourtPlayer club={CLUB} court={COURT} camera={CAMERA} assignmentId="asg-1"
          timeZone="America/Mexico_City" selectedDate={FIXED_TODAY} selectedMin={600}
          sessionView={sessionView} onBack={jest.fn()} onDateChange={jest.fn()} onMinutesChange={jest.fn()} />
      );
      await act(async () => undefined);
      expect(request).toHaveBeenCalledTimes(1);
      hidden.mockReturnValue(true);
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        jest.advanceTimersByTime(4000);
      });
      expect(request).toHaveBeenCalledTimes(1);
      hidden.mockReturnValue(false);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(request).toHaveBeenCalledTimes(2);
      unmount();
      jest.advanceTimersByTime(60_000);
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      hidden.mockRestore();
      jest.useRealTimers();
    }
  });

  it("mantiene el video limpio en pantalla completa y bloquea adelantos fuera de maxCloudTime", async () => {
    jest.useFakeTimers();
    try {
      const slot12Coverage = {
        status: "ready" as const,
        segments: [
          { startMin: 7 * 60, endMin: 12 * 60, kind: "gap" as const },
          {
            startMin: 12 * 60,
            endMin: 12 * 60 + 15,
            kind: "cloud" as const,
            r2Key: "padelito/ch0/2026-12-03/12-00.mp4",
          },
          { startMin: 12 * 60 + 15, endMin: 23 * 60, kind: "gap" as const },
        ],
        cloudSlots: [
          {
            startMin: 12 * 60,
            endMin: 12 * 60 + 15,
            label: "12:00",
            r2Key: "padelito/ch0/2026-12-03/12-00.mp4",
            size: 12000000,
            kind: "cloud" as const,
          },
        ],
        recordedDates: [FIXED_TODAY],
      };

      const slot12And15Coverage = {
        status: "ready" as const,
        segments: [
          { startMin: 7 * 60, endMin: 12 * 60, kind: "gap" as const },
          {
            startMin: 12 * 60,
            endMin: 12 * 60 + 30,
            kind: "cloud" as const,
          },
          { startMin: 12 * 60 + 30, endMin: 23 * 60, kind: "gap" as const },
        ],
        cloudSlots: [
          ...slot12Coverage.cloudSlots,
          {
            startMin: 12 * 60 + 15,
            endMin: 12 * 60 + 30,
            label: "12:15",
            r2Key: "padelito/ch0/2026-12-03/12-15.mp4",
            size: 18000000,
            kind: "cloud" as const,
          },
        ],
        recordedDates: [FIXED_TODAY],
      };

      mockLoadCoverageDetail.mockResolvedValue(slot12Coverage);
      mockRequestPlaybackAt.mockResolvedValueOnce({
        status: "ready",
        playbackUrl: "https://example.test/hist/12-00.mp4",
        windowStartAt: "2026-12-03T18:00:00.000Z",
        windowEndAt: "2026-12-03T18:15:00.000Z",
        windowSec: 900,
      });

      const noLiveCam: RivieraCamCamera = {
        ...CAMERA,
        offersLive: false,
      };

      // Entra directo al reproductor: un solo bloque R2 (CTA cloud-only
      // bloquearía 90 min incompletos; aquí se valida el clamp de seek).
      render(
        <RivieraCamCourtPlayer
          club={CLUB}
          court={{ ...COURT, cameras: [noLiveCam] }}
          camera={noLiveCam}
          assignmentId="asg-1"
          timeZone="America/Mexico_City"
          selectedDate={FIXED_TODAY}
          selectedMin={12 * 60}
          sessionView="player"
          onBack={jest.fn()}
          onDateChange={jest.fn()}
          onMinutesChange={jest.fn()}
        />
      );

      await screen.findByRole("button", { name: "1x" });

      const video = screen.getByLabelText("Grabación histórica") as HTMLVideoElement;
      let timeVal = 342;
      Object.defineProperty(video, "duration", { value: 346, configurable: true });
      Object.defineProperty(video, "seekable", {
        value: {
          length: 1,
          start: () => 0,
          end: () => 346,
        },
        configurable: true,
      });
      Object.defineProperty(video, "currentTime", {
        get: () => timeVal,
        set: (next: number) => {
          timeVal = next;
        },
        configurable: true,
      });
      fireEvent.loadedMetadata(video);
      fireEvent.playing(video);

      // Pantalla completa conserva los controles de salida sin superponer la marca.
      const fsBtn = screen.getByRole("button", { name: /^Pantalla completa$/i });
      fireEvent.click(fsBtn);
      expect(screen.queryByText("Vive los mejores puntos")).not.toBeInTheDocument();
      expect(screen.queryByText("en Riviera Open")).not.toBeInTheDocument();
      expect(
        screen.getAllByRole("button", { name: /^Salir de pantalla completa$/i })
      ).toHaveLength(2);

      // Clic/arrastre en zona bloqueada de la línea de tiempo se clampa en seco a 12:05:46
      const slider = screen.getByRole("slider", {
        name: /Línea de tiempo del partido/i,
      });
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
      fireEvent.mouseMove(slider, { clientX: 800 });
      expect(screen.getByText("12:05:46")).toBeInTheDocument();
      expect(slider).toHaveClass("rcam-timeline--locked");
      fireEvent.click(slider, { clientX: 800 });
      expect(timeVal).toBeCloseTo(346, 2);
      expect(mockRequestPlaybackAt).toHaveBeenCalledTimes(1);

      // Con 4s restantes (342 → +10s), avanza solo hasta maxCloudTime (346) y se deshabilita en el borde
      timeVal = 342;
      fireEvent.timeUpdate(video);
      const plus10 = screen.getByRole("button", { name: /Adelantar 10 segundos/i });
      expect(plus10).not.toBeDisabled();
      fireEvent.click(plus10);
      expect(timeVal).toBe(346);
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Adelantar 10 segundos/i })
        ).toBeDisabled();
      });

      // Guardia onSeeking fuerza cualquier salto externo por encima de maxCloudTime de vuelta a 346
      timeVal = 600;
      fireEvent.seeking(video);
      expect(timeVal).toBe(346);

      // Polling reactivo en GRABACIÓN: al aparecer 12-15.mp4, +10s se re-habilita sin reiniciar playback
      Object.defineProperty(video, "duration", { value: 900, configurable: true });
      Object.defineProperty(video, "seekable", {
        value: {
          length: 1,
          start: () => 0,
          end: () => 900,
        },
        configurable: true,
      });
      fireEvent.durationChange(video);
      mockLoadCoverageDetail.mockResolvedValue(slot12And15Coverage);
      await act(async () => {
        jest.advanceTimersByTime(15_100);
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Adelantar 10 segundos/i })
        ).not.toBeDisabled();
      });
      expect(mockRequestPlaybackAt).toHaveBeenCalledTimes(1);

      const fsExitBtn = screen
        .getAllByRole("button", { name: /^Salir de pantalla completa$/i })[0];
      const stageEl = screen.getByText((_, el) => el?.classList.contains("rcam-player__stage") ?? false);
      fireEvent.click(fsExitBtn);
      const stageFsSpy = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(stageEl, "requestFullscreen", {
        value: stageFsSpy,
        configurable: true,
      });
      fireEvent.click(screen.getByRole("button", { name: /^Pantalla completa$/i }));
      expect(stageFsSpy).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("mantiene En vivo como Broadcast Theater puro y separa Grabaciones pasadas", async () => {
    const onConfirmLive = jest.fn();
    mockLoadLiveSession.mockResolvedValueOnce({
      status: "offline",
      message: "Sin señal directa",
      latencyMs: 6000,
      maxClipSec: 120,
    });
    mockLoadLiveSession.mockResolvedValue({
      status: "live",
      hlsUrl: "https://example.com/live.m3u8",
      latencyMs: 6000,
      maxClipSec: 120,
      clipWindow: {
        earliestUtc: new Date(Date.now() - 60000).toISOString(),
        latestUtc: new Date().toISOString(),
        windowSec: 60,
        gapCount: 0,
      },
    });

    render(
      <RivieraCamCourtPlayer
        club={CLUB}
        court={COURT}
        camera={CAMERA}
        assignmentId="asg-1"
        timeZone="America/Mexico_City"
        selectedDate={FIXED_TODAY}
        selectedMin={18 * 60 + 30}
        sessionView="live"
        onBack={jest.fn()}
        onDateChange={jest.fn()}
        onMinutesChange={jest.fn()}
        onConfirmLive={onConfirmLive}
      />
    );

    // 1. Offline en En vivo: estado minimalista sin EN VIVO, controles ni watermark
    await waitFor(() => {
      expect(
        screen.getByText(/Transmisión en vivo no disponible/i)
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/La cámara no está transmitiendo en este momento\./i)
    ).toBeInTheDocument();
    expect(screen.queryByText("EN VIVO")).not.toBeInTheDocument();
    expect(screen.queryByText(/1080p HD/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Activar audio/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Pantalla completa$/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Vive los mejores puntos/i)
    ).not.toBeInTheDocument();
    expect(mockLoadCoverageDetail).not.toHaveBeenCalled();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Descargar MP4/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/18:30–20:00/i)).not.toBeInTheDocument();

    // 2. Reintentar vuelve a consultar directo y monta reproductor En vivo limpio (sin footer redundante)
    fireEvent.click(screen.getByRole("button", { name: /^Reintentar$/i }));
    await waitFor(() => {
      expect(screen.getByTestId("mock-live-video")).toBeInTheDocument();
    });
    expect(screen.getByText("EN VIVO")).toBeInTheDocument();
    expect(screen.queryByText(/Disponible para juego/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Ver grabaciones pasadas/i })
    ).not.toBeInTheDocument();

    // Toggle audio y barra mínima sin timeline/clips/Pausar
    const audioBtn = screen.getByRole("button", { name: /Activar audio/i });
    fireEvent.click(audioBtn);
    expect(
      screen.getByRole("button", { name: /Silenciar/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Pantalla completa$/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Pausar/i })
    ).not.toBeInTheDocument();

    // 3. Pestaña superior Grabaciones pasadas cambia explícitamente al selector de horario
    fireEvent.click(
      screen.getByRole("tab", { name: /Grabaciones pasadas/i })
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /¿A qué hora jugaste\?/i })
      ).toBeInTheDocument();
    });
  });

  it("acopla escenario y dock unificado en replay watch y cicla velocidad en 1 toque móvil", async () => {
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

    const stageDock = screen.getByTestId("rcam-watch-stage-dock");
    const dockScope = within(stageDock);
    const video = dockScope.getByLabelText(
      "Grabación histórica"
    ) as HTMLVideoElement;
    expect(dockScope.getByRole("slider")).toBeInTheDocument();
    expect(dockScope.getByText("09:45:00")).toBeInTheDocument();
    expect(dockScope.getByText(/^09:45\s*–\s*11:15$/)).toBeInTheDocument();
    expect(
      dockScope.getByRole("button", { name: /Retroceder 10 segundos/i })
    ).toBeInTheDocument();
    expect(
      dockScope.getByRole("button", { name: /Pausar/i })
    ).toBeInTheDocument();
    expect(
      dockScope.getByRole("button", { name: /Adelantar 10 segundos/i })
    ).toBeInTheDocument();

    const cycleBtn = dockScope.getByRole("button", {
      name: /Cambiar velocidad de reproducción/i,
    });
    expect(cycleBtn).toHaveTextContent("1x");
    fireEvent.click(cycleBtn);
    expect(cycleBtn).toHaveTextContent("1.5x");
    expect(video.playbackRate).toBe(1.5);
    fireEvent.click(cycleBtn);
    expect(cycleBtn).toHaveTextContent("2x");
    expect(video.playbackRate).toBe(2);
    fireEvent.click(cycleBtn);
    expect(cycleBtn).toHaveTextContent("0.5x");
    expect(video.playbackRate).toBe(0.5);
    fireEvent.click(cycleBtn);
    expect(cycleBtn).toHaveTextContent("1x");
    expect(video.playbackRate).toBe(1);
  });
});
