import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RivieraCamPage } from "./RivieraCamPage";
import type { RivieraCamSessionState } from "../../lib/rivieracam/rivieracamApi";
import type { RivieraCamCatalogResult } from "../../lib/rivieracam/types";
import { civilDateInTimeZone, shiftCivilDate } from "../../lib/rivieracam/coverageUtils";

const mockFetchSession = jest.fn();
const mockLoadCatalog = jest.fn();
const mockLoadLiveSession = jest.fn();
const mockLoadCoverageDetail = jest.fn();
const mockRequestPlaybackAt = jest.fn();
const mockCreatePlayerClip = jest.fn();

jest.mock("../../lib/rivieracam/rivieracamApi", () => ({
  fetchRivieraCamSession: (...args: unknown[]) => mockFetchSession(...args),
  loginRivieraCam: jest.fn(),
  logoutRivieraCam: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../lib/rivieracam/catalog", () => ({
  loadRivieraCamCatalog: (...args: unknown[]) => mockLoadCatalog(...args),
  loadLiveSession: (...args: unknown[]) => mockLoadLiveSession(...args),
  loadCoverageDetail: (...args: unknown[]) => mockLoadCoverageDetail(...args),
  requestPlaybackAt: (...args: unknown[]) => mockRequestPlaybackAt(...args),
  resolvePlayableVideoUrl: jest.fn(() => null),
  createPlayerClip: (...args: unknown[]) => mockCreatePlayerClip(...args),
  fetchClipJob: jest.fn(),
  fetchClipDownloadUrl: jest.fn(),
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

const CATALOG_OK: RivieraCamCatalogResult = {
  status: "ok",
  clubs: [
    {
      id: "club-padelito",
      name: "Padelito Warehouse",
      timeZone: "America/Mexico_City",
      logoUrl: null,
      photoUrl: null,
      courtCount: 1,
      cameraCount: 1,
      courts: [
        {
          id: "court-pad-1",
          name: "Cancha 1",
          photoUrl: null,
          cameras: [
            {
              id: "cam-right",
              assignmentId: "asg-right",
              name: "Right Cam",
              angleLabel: "Right Cam",
              isPrimary: true,
              offersLive: true,
              offersDvr: true,
            },
          ],
        },
      ],
    },
  ],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("RivieraCam — persistencia de navegación al recargar con respuestas tardías", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockImplementation(() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready",
      segments: [{ startMin: 420, endMin: 1380, kind: "recorded" }],
    });
    mockLoadLiveSession.mockResolvedValue({
      status: "offline",
      message: "Cámara temporalmente fuera de línea",
      latencyMs: 8000,
      maxClipSec: 120,
    });
  });

  it("arranca desde la URL de Right Cam con sesión y catálogo tardíos, sin destellar «Elige tu club», y termina en Right Cam", async () => {
    const deepUrl =
      "/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo";
    window.history.replaceState({}, "", deepUrl);

    const sessionDef = deferred<RivieraCamSessionState>();
    const catalogDef = deferred<RivieraCamCatalogResult>();
    mockFetchSession.mockReturnValue(sessionDef.promise);
    mockLoadCatalog.mockReturnValue(catalogDef.promise);

    render(<RivieraCamPage />);

    // Mientras sesión responde con retraso: no aparece acceso ni «Elige tu club»
    expect(screen.getByRole("status")).toHaveTextContent("Cargando");
    expect(screen.queryByText("Elige tu club")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Revive tus mejores jugadas.")
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Riviera ID")).not.toBeInTheDocument();

    // Llega la sesión, pero el catálogo todavía tarda
    await act(async () => {
      sessionDef.resolve({
        authenticated: true,
        displayName: "Nevyl",
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      });
    });

    expect(screen.queryByText("Elige tu club")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Revive tus mejores jugadas.")
    ).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe(deepUrl);

    // Llega el catálogo con retraso → Right Cam; En vivo offline permanece en Theater sin saltar a replay
    await act(async () => {
      catalogDef.resolve(CATALOG_OK);
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Transmisión en vivo no disponible/i)
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: /^Reintentar$/i })
    ).toBeInTheDocument();
    expect(screen.queryByText("EN VIVO")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Activar audio/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Grabaciones pasadas/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).not.toBeInTheDocument();
    expect(mockLoadCoverageDetail).not.toHaveBeenCalled();
    expect(screen.getAllByText("Padelito Warehouse").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cancha 1").length).toBeGreaterThan(0);
    expect(screen.queryByText("Elige tu club")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Revive tus mejores jugadas.")
    ).not.toBeInTheDocument();
    const landedParams = new URLSearchParams(window.location.search);
    expect(window.location.pathname).toBe("/rivieracam");
    expect(landedParams.get("club")).toBe("club-padelito");
    expect(landedParams.get("cancha")).toBe("court-pad-1");
    expect(landedParams.get("camara")).toBe("asg-right");

    // Al pulsar «Grabaciones pasadas» abre el selector sin cargar fechas viejas a ciegas
    fireEvent.click(
      screen.getByRole("tab", { name: /Grabaciones pasadas/i })
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /¿A qué hora jugaste\?/i })
      ).toBeInTheDocument();
    });
  });

  it("reconectar el directo no desmonta la pantalla y mantiene ocultos el selector, clips y timeline", async () => {
    jest.useFakeTimers();
    try {
      const deepUrl =
        "/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo";
      window.history.replaceState({}, "", deepUrl);

      mockFetchSession.mockResolvedValue({
        authenticated: true,
        displayName: "Nevyl",
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      });
      mockLoadCatalog.mockResolvedValue(CATALOG_OK);
      mockLoadLiveSession
        .mockResolvedValueOnce({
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
        })
        .mockResolvedValueOnce({
          status: "offline",
          message: "Reconectando…",
          latencyMs: 6000,
          maxClipSec: 120,
        })
        .mockResolvedValue({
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

      render(<RivieraCamPage />);

      await waitFor(() => {
        expect(screen.getByTestId("mock-live-video")).toBeInTheDocument();
      });

      const videoEl = screen.getByTestId("mock-live-video");
      // En vivo puro: cero controles de replay, estudio de clips ni timeline
      expect(
        screen.queryByRole("heading", { name: /¿A qué hora jugaste\?/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Marcar inicio" })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("slider", { name: /Línea de tiempo del partido/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Pausar/i })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Cambiar horario/i })
      ).not.toBeInTheDocument();

      // Barra mínima del directo
      expect(
        screen.getByRole("button", { name: /Activar audio/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /^Pantalla completa$/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("tab", { name: /Grabaciones pasadas/i })
      ).toBeInTheDocument();

      // Simula dos ciclos de reconexión en segundo plano (offline transitorio → live)
      await act(async () => {
        jest.advanceTimersByTime(8200);
      });
      await act(async () => {
        jest.advanceTimersByTime(8200);
      });

      // Mismo nodo de video montado y 0 consultas a replay / clips
      expect(screen.getByTestId("mock-live-video")).toBe(videoEl);
      expect(mockCreatePlayerClip).not.toHaveBeenCalled();
      expect(mockLoadCoverageDetail).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("flujo móvil Club → Cancha → «¿A qué hora jugaste?» → «Ver mi partido» → Reproductor sin peticiones de video previas y restauración correcta", async () => {
    const today = civilDateInTimeZone("America/Mexico_City");
    window.history.replaceState({}, "", "/rivieracam");

    mockFetchSession.mockResolvedValue({
      authenticated: true,
      displayName: "Nevyl",
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
    });
    mockLoadCatalog.mockResolvedValue(CATALOG_OK);
    const cloudSlots = Array.from({ length: 8 }, (_, i) => {
      const startMin = 9 * 60 + 15 + i * 15;
      const hh = String(Math.floor(startMin / 60)).padStart(2, "0");
      const mm = String(startMin % 60).padStart(2, "0");
      return {
        startMin,
        endMin: startMin + 15,
        label: `${hh}:${mm}`,
        r2Key: `padelito/ch0/${today}/${hh}-${mm}.mp4`,
        kind: "cloud" as const,
      };
    });
    mockLoadCoverageDetail.mockResolvedValue({
      status: "ready",
      segments: cloudSlots.map((s) => ({
        startMin: s.startMin,
        endMin: s.endMin,
        kind: "cloud" as const,
        r2Key: s.r2Key,
      })),
      cloudSlots,
      recordedDates: [today],
    });
    mockRequestPlaybackAt.mockResolvedValue({
      status: "ready",
      playbackUrl: "https://example.test/hist/09-15.mp4",
      windowStartAt: `${today}T15:15:00.000Z`,
      windowEndAt: `${today}T15:30:00.000Z`,
      windowSec: 900,
    });

    const scrollSpy = jest.fn();
    Object.defineProperty(window, "scrollTo", {
      value: scrollSpy,
      configurable: true,
    });

    const { unmount } = render(<RivieraCamPage />);

    // 1. Tocar Padelito Warehouse y luego Cancha 1 (o Ver grabaciones →) -> abre selector «¿A qué hora jugaste?»
    const clubBtn = await screen.findByRole("button", { name: /Padelito Warehouse/i });
    fireEvent.click(clubBtn);
    const courtBtn = await screen.findByRole("button", { name: /Cancha 1/i });
    expect(courtBtn).toHaveTextContent(/Ver grabaciones/i);
    fireEvent.click(courtBtn);

    expect(
      await screen.findByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Grabación histórica")).toBeNull();
    expect(screen.queryByText(/Preparando el tramo seleccionado/i)).toBeNull();
    expect(scrollSpy).toHaveBeenCalled();

    // En el selector «¿A qué hora jugaste?» ni Replay ni En vivo disparan video sin acción del usuario
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    expect(mockLoadLiveSession).not.toHaveBeenCalled();

    // Cloud-only: rango completo disponible en R2
    await waitFor(() => {
      expect(
        screen.getAllByText(/Grabación disponible/i).length
      ).toBeGreaterThan(0);
    });
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();

    // 2. Confirmar «Ver grabación» -> recién ahora monta reproductor y pide video
    const watchBtn = screen.getByRole("button", { name: /Ver grabación/i });
    expect(watchBtn).not.toBeDisabled();
    fireEvent.click(watchBtn);

    await waitFor(() => {
      expect(screen.getByLabelText("Grabación histórica")).toBeInTheDocument();
    });
    expect(mockRequestPlaybackAt).toHaveBeenCalledTimes(1);
    expect(window.location.search).toContain("vista=reproductor");
    expect(window.location.search).toContain("hora=09%3A15");

    // 3. «Cambiar horario» vuelve al selector conservando valores
    fireEvent.click(screen.getByRole("button", { name: /← Cambiar horario/i }));
    expect(
      await screen.findByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(window.location.search).toContain("vista=grabaciones");

    // 4. URL con solo club y cancha al recargar siempre abre el selector
    unmount();
    mockRequestPlaybackAt.mockClear();
    window.history.replaceState(
      {},
      "",
      "/rivieracam?club=club-padelito&cancha=court-pad-1"
    );
    const { unmount: unmountSelector } = render(<RivieraCamPage />);
    expect(
      await screen.findByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
    unmountSelector();

    // 5. URL con replay confirmado vigente (vista=reproductor&fecha=HOY&hora=09:15) sí restaura reproductor
    window.history.replaceState(
      {},
      "",
      `/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=reproductor&fecha=${today}&hora=09%3A15&duracion=90`
    );
    const { unmount: unmountConfirmed } = render(<RivieraCamPage />);
    await waitFor(() => {
      expect(screen.getByLabelText("Grabación histórica")).toBeInTheDocument();
    });
    expect(mockRequestPlaybackAt).toHaveBeenCalledTimes(1);
    unmountConfirmed();

    // 6. URL de replay caducada (>48 h) vuelve al selector sin abrir video
    mockRequestPlaybackAt.mockClear();
    const expired = shiftCivilDate(today, -4);
    window.history.replaceState(
      {},
      "",
      `/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=reproductor&fecha=${expired}&hora=09%3A15`
    );
    render(<RivieraCamPage />);
    expect(
      await screen.findByRole("heading", { name: /¿A qué hora jugaste\?/i })
    ).toBeInTheDocument();
    expect(mockRequestPlaybackAt).not.toHaveBeenCalled();
  });
});
