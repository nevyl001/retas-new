import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RivieraCamPage } from "./RivieraCamPage";
import type { RivieraCamSessionState } from "../../lib/rivieracam/rivieracamApi";
import type { RivieraCamCatalogResult } from "../../lib/rivieracam/types";

const mockFetchSession = jest.fn();
const mockLoadCatalog = jest.fn();
const mockLoadLiveSession = jest.fn();
const mockLoadCoverageDetail = jest.fn();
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
  requestPlaybackAt: jest.fn(),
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
    expect(window.location.pathname + window.location.search).toBe(deepUrl);

    // Llega el catálogo con retraso → aterriza directo en Right Cam (fuera de línea)
    await act(async () => {
      catalogDef.resolve(CATALOG_OK);
    });

    await waitFor(() => {
      expect(screen.getByText("Guardar jugada")).toBeInTheDocument();
    });
    expect(screen.getByText("Padelito Warehouse")).toBeInTheDocument();
    expect(screen.getByText("Cancha 1")).toBeInTheDocument();
    expect(screen.getByText("Right Cam")).toBeInTheDocument();
    expect(screen.queryByText("Elige tu club")).not.toBeInTheDocument();
    const landedParams = new URLSearchParams(window.location.search);
    expect(window.location.pathname).toBe("/rivieracam");
    expect(landedParams.get("club")).toBe("club-padelito");
    expect(landedParams.get("cancha")).toBe("court-pad-1");
    expect(landedParams.get("camara")).toBe("asg-right");
  });

  it("reconectar el directo durante una marca de clip no desmonta la pantalla ni crea otro clip", async () => {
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
      fireEvent.click(screen.getByRole("button", { name: "Marcar inicio" }));
      expect(
        screen.getByRole("button", { name: "Marcar fin" })
      ).toBeInTheDocument();

      // Simula dos ciclos de reconexión en segundo plano (offline transitorio → live)
      await act(async () => {
        jest.advanceTimersByTime(8200);
      });
      await act(async () => {
        jest.advanceTimersByTime(8200);
      });

      // Mismo nodo de video montado; marca de inicio intacta y 0 clips creados
      expect(screen.getByTestId("mock-live-video")).toBe(videoEl);
      expect(
        screen.getByRole("button", { name: "Marcar inicio" })
      ).toHaveClass("is-marked");
      expect(mockCreatePlayerClip).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
