import React from "react";
import "@testing-library/jest-dom";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { TorneoExpressBundle } from "../../lib/torneoExpress/types";
import { GestionGrupos } from "./GestionGrupos";

const mockBundle: TorneoExpressBundle = {
  torneo: {
    id: "te-123",
    nombre: "Daamn The Last Shot",
    categoria: "Suma 9",
    organizador_id: "org-1",
    estado: "en_curso",
    source_tournament_id: null,
    created_at: "2026-12-17T10:00:00Z",
    fase_torneo: "grupos",
    evento_id: null,
    banner_url: null,
    banner_fit: null,
    banner_position_y: 50,
  },
  grupos: [
    {
      id: "g-1",
      torneo_id: "te-123",
      nombre: "Grupo A",
      orden: 1,
      created_at: "2026-12-17T10:00:00Z",
    },
  ],
  parejasPorGrupo: { "g-1": [] },
  partidosPorGrupo: { "g-1": [] },
  eliminatoriaPartidos: [],
  clasificacion_modo: "dif_puntos",
  partido_formato: "flexible",
};

let mockIsMobile = false;
const mockCopyToClipboard = jest.fn<Promise<boolean>, [string]>();
const mockFetchCourtCheck = jest.fn<Promise<never[]>, [string]>();

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({ user: { id: "org-1", email: "org@example.com" } }),
}));

jest.mock("../../club-experience", () => ({
  useClubModeEyebrow: () => "Riviera Open",
}));

jest.mock("../../hooks/useMobileViewport", () => ({
  useMobileViewport: () => mockIsMobile,
}));

jest.mock("../../hooks/useTorneoExpress", () => ({
  useTorneoExpress: () => ({
    bundle: mockBundle,
    loading: false,
    error: null,
    reload: () => Promise.resolve(),
    standingsByGrupo: { "g-1": [] },
    saveResultado: () => Promise.resolve(),
    resetResultado: () => Promise.resolve(),
    saveOrden: () => Promise.resolve(),
    savingPartidoId: null,
    savingOrden: false,
    partidosOrdenDisponible: true,
    partidosCanchaDisponible: true,
    partidosProgramadoDisponible: true,
    saveProgramacion: () => Promise.resolve(),
    savingCanchaId: null,
    savingProgramadoId: null,
    eliminatoriaLabelMap: {},
    saveEliminatoriaResultado: () => Promise.resolve(),
    moverPartidoAlOtroLado: () => Promise.resolve(),
    saveEliminatoriaProgramacion: () => Promise.resolve(),
    savingEliminatoriaId: null,
    savingEliminatoriaCanchaId: null,
    savingEliminatoriaProgramadoId: null,
    finalizarTorneoEliminatoria: () => Promise.resolve(),
    resyncTorneoCareer: () => Promise.resolve(),
    reabrirTorneoEliminatoria: () => Promise.resolve(),
    resetEliminatoriaTorneo: () => Promise.resolve(),
    finalizandoTorneo: false,
    reabriendoTorneo: false,
    reiniciandoEliminatoria: false,
    saveGrupoNombre: () => Promise.resolve(),
    savingGrupoNombreId: null,
    rescheduleGruposProgramacion: () =>
      Promise.resolve({ scheduled: 0, unscheduled: 0 }),
    rescheduleEliminatoriaRonda: () =>
      Promise.resolve({ scheduled: 0, unscheduled: 0 }),
    savingReprogramacion: false,
  }),
}));

jest.mock("../../services/torneoExpressService", () => {
  const actual = jest.requireActual("../../services/torneoExpressService");
  return {
    ...actual,
    copyToClipboard: (text: string) => mockCopyToClipboard(text),
    fetchCourtCheckPartidosForTorneo: (id: string) => mockFetchCourtCheck(id),
  };
});

jest.mock("./TePageShell", () => ({
  TePageShell: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

jest.mock("./PartidosGrupo", () => ({
  PartidosGrupo: () => <div>PartidosGrupo</div>,
}));

jest.mock("./TablaGrupo", () => ({
  TablaGrupo: () => <div>TablaGrupo</div>,
}));

jest.mock("./TorneoExpressBannerManager", () => ({
  TorneoExpressBannerManager: () => <div>BannerManager</div>,
}));

async function renderGestion() {
  render(<GestionGrupos torneoId="te-123" />);
  await waitFor(() => expect(mockFetchCourtCheck).toHaveBeenCalled());
}

describe("GestionGrupos — ENLACES PÚBLICOS y Vista para jugadores", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockIsMobile = false;
    mockCopyToClipboard.mockReset();
    mockCopyToClipboard.mockResolvedValue(true);
    mockFetchCourtCheck.mockReset();
    mockFetchCourtCheck.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("reemplaza Tablas por grupo por Vista para jugadores con jerarquía principal y microcopy de WhatsApp", async () => {
    await renderGestion();

    expect(screen.queryByText(/Tablas por grupo/i)).not.toBeInTheDocument();

    const mainLink = screen.getByRole("link", {
      name: /Vista para jugadores/i,
    });
    expect(mainLink).toHaveAttribute(
      "href",
      `${window.location.origin}/torneo-express/te-123/grupos`
    );
    expect(mainLink).toHaveAttribute("target", "_blank");
    expect(mainLink).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("Principal")).toBeInTheDocument();
    expect(
      screen.getByText(/en WhatsApp para que todos vean el flyer/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Tabla general" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Pantalla de canchas" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Grupo activo" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Banner / Flyer del evento" })
    ).toBeInTheDocument();
  });

  it("copia la URL canónica al pulsar Copiar enlace junto a Vista para jugadores y muestra confirmación ✓ Copiado", async () => {
    await renderGestion();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Copiar enlace de Vista para jugadores",
      })
    );

    const expectedUrl = `${window.location.origin}/torneo-express/te-123/grupos`;
    expect(await screen.findByText("✓ Copiado")).toBeInTheDocument();
    expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
    expect(mockCopyToClipboard).toHaveBeenCalledWith(expectedUrl);
    expect(
      screen.getByText("Enlace de Vista para jugadores copiado")
    ).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText("Copiar enlace")).toBeInTheDocument();
  });

  it("conserva intactas las URLs copiadas por Tabla general, Pantalla de canchas y Grupo activo", async () => {
    await renderGestion();

    fireEvent.click(screen.getByRole("button", { name: "Tabla general" }));
    expect(await screen.findByText("Enlace copiado")).toBeInTheDocument();
    expect(mockCopyToClipboard).toHaveBeenLastCalledWith(
      `${window.location.origin}/torneo-express/te-123/general`
    );
    act(() => {
      jest.advanceTimersByTime(2100);
    });

    fireEvent.click(screen.getByRole("button", { name: "Pantalla de canchas" }));
    expect(await screen.findByText("Enlace copiado")).toBeInTheDocument();
    expect(mockCopyToClipboard).toHaveBeenLastCalledWith(
      `${window.location.origin}/torneo-express/te-123/en-vivo`
    );
    act(() => {
      jest.advanceTimersByTime(2100);
    });

    fireEvent.click(screen.getByRole("button", { name: "Grupo activo" }));
    expect(await screen.findByText("Enlace copiado")).toBeInTheDocument();
    expect(mockCopyToClipboard).toHaveBeenLastCalledWith(
      `${window.location.origin}/torneo-express/te-123/grupo/g-1`
    );
  });

  it("muestra Vista para jugadores correctamente en la pestaña móvil Resumen", async () => {
    mockIsMobile = true;
    await renderGestion();

    expect(screen.queryByText(/Tablas por grupo/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Vista para jugadores/i })
    ).toHaveAttribute(
      "href",
      `${window.location.origin}/torneo-express/te-123/grupos`
    );
    expect(
      screen.getByRole("button", {
        name: "Copiar enlace de Vista para jugadores",
      })
    ).toBeInTheDocument();
  });
});
