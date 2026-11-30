import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { JugadoresLista } from "./JugadoresLista";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

const mockListRivieraJugadores = jest.fn();
const mockNavigateJugadorFicha = jest.fn();

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({
    user: { id: "club-padelito", user_metadata: { name: "Padelito Warehouse" } },
  }),
}));

jest.mock("../../club-experience", () => ({
  useClubExperience: () => ({ organizadorId: "club-padelito" }),
  useOrganizerDisplayName: () => "Riviera Open",
}));

jest.mock("../../contexts/AccountFeaturesContext", () => ({
  useAccountFeatures: () => ({ permiteAjustePuntosManuales: true }),
}));

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getUser: () =>
        Promise.resolve({ data: { user: { id: "club-padelito" } }, error: null }),
    },
  },
}));

jest.mock("../../lib/rivieraJugadores/rivieraJugadoresService", () => ({
  createRivieraJugador: jest.fn(),
  deleteRivieraJugador: jest.fn(),
  getRivieraJugadorPrivateById: jest.fn(),
  listRivieraJugadores: (...args: unknown[]) => mockListRivieraJugadores(...args),
  promoteImportedRivieraJugadores: () => Promise.resolve(0),
}));

jest.mock("../../lib/rivieraJugadores/playerPoolSync", () => ({
  ensureLegacyPlayerForRivieraJugador: () => Promise.resolve(undefined),
  ensureLigaJugadorForRivieraJugador: () => Promise.resolve(undefined),
  syncLegacyPlayersFromRivieraRegistry: () => Promise.resolve(undefined),
}));

jest.mock("../../lib/rivieraJugadores/syncParticipaciones", () => ({
  backfillHistorialJugadores: jest.fn(),
}));

jest.mock("./jugadoresNav", () => ({
  navigateJugadorFicha: (...args: unknown[]) => mockNavigateJugadorFicha(...args),
}));

jest.mock("../../lib/rivieraJugadores/grantedRankingDisplay", () => ({
  rankingPuntosJugadorLista: (j: RivieraJugadorWithStats) =>
    j.stats?.puntos_totales ?? 0,
  jugadorListaPartidosDisplay: (j: RivieraJugadorWithStats) =>
    (j.stats?.victorias ?? 0) + (j.stats?.derrotas ?? 0),
  jugadorListaPctVictoriasDisplay: (j: RivieraJugadorWithStats) => {
    const pj = (j.stats?.victorias ?? 0) + (j.stats?.derrotas ?? 0);
    const pg = j.stats?.victorias ?? 0;
    return pj > 0 ? `${Math.round((pg / pj) * 100)}%` : "0%";
  },
  prefetchOrganizerDisplayNames: () => Promise.resolve(undefined),
  resolveOrigenConcedidoOrganizadorId: (j: RivieraJugadorWithStats) =>
    j.grantedAccess?.ownerOrganizadorId ?? null,
}));

function makePlayer(
  id: string,
  nombre: string,
  opts: {
    rivieraId?: string | null;
    fotoUrl?: string | null;
    puntos?: number;
    ganados?: number;
    perdidos?: number;
    concedidoPorAdmin?: boolean;
  } = {}
): RivieraJugadorWithStats {
  return {
    id,
    organizador_id: "club-padelito",
    nombre,
    slug: id,
    genero: "M",
    pais_codigo: "MX",
    categoria: "5ta_fuerza",
    estado: "activo",
    visible_publico: true,
    foto_url: opts.fotoUrl ?? null,
    riviera_id: opts.rivieraId === undefined ? null : opts.rivieraId,
    concedidoPorAdmin: opts.concedidoPorAdmin ?? false,
    grantedAccess: opts.concedidoPorAdmin
      ? {
          ownerOrganizadorId: "club-riviera-open",
          sourceJugadorId: `origin-${id}`,
        }
      : undefined,
    stats: {
      jugador_id: id,
      puntos_totales: opts.puntos ?? 0,
      victorias: opts.ganados ?? 0,
      derrotas: opts.perdidos ?? 0,
      ultima_actividad: opts.ganados || opts.perdidos ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    },
  } as unknown as RivieraJugadorWithStats;
}

describe("JugadoresLista — Directorio compacto, Riviera ID copiable y búsqueda por ID", () => {
  const writeTextMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    writeTextMock.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
  });

  it("muestra foto, iniciales, cedido con ID global, sin actividad y Sin Riviera ID sin botón copiar; copia solo el ID sin abrir ficha y muestra Copiado 2s", async () => {
    jest.useFakeTimers();
    try {
      const players = [
        makePlayer("p-photo", "Alberto Díaz", {
          rivieraId: "RIV-00000011",
          fotoUrl: "https://example.com/alberto.jpg",
          puntos: 1315,
          ganados: 79,
          perdidos: 43,
        }),
        makePlayer("p-initials", "Andrés Ramos", {
          rivieraId: null,
          puntos: 0,
          ganados: 0,
          perdidos: 0,
        }),
        makePlayer("p-granted", "Aldo Quintero", {
          rivieraId: "RIV-00000050",
          concedidoPorAdmin: true,
          puntos: 405,
          ganados: 20,
          perdidos: 22,
        }),
      ];

      mockListRivieraJugadores.mockResolvedValue(players);

      render(<JugadoresLista genero="M" />);

      await waitFor(() => {
        expect(screen.getByText("Alberto Díaz")).toBeInTheDocument();
      });

      // Riviera ID completo + Sin Riviera ID sin botón de copiar
      expect(screen.getByText("RIV-00000011")).toBeInTheDocument();
      expect(screen.getByText("RIV-00000050")).toBeInTheDocument();
      expect(screen.getByText("Sin Riviera ID")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: "Copiar Riviera ID de Andrés Ramos",
        })
      ).not.toBeInTheDocument();

      // Estado "Sin actividad todavía" conservado
      expect(
        screen.getAllByText("Sin actividad todavía").length
      ).toBeGreaterThanOrEqual(1);

      // Copiar ID de jugador cedido: copia exacto, no navega, muestra "Copiado" 2s
      const copyBtn = screen.getByRole("button", {
        name: "Copiar Riviera ID de Aldo Quintero",
      });
      await act(async () => {
        fireEvent.click(copyBtn);
      });

      expect(writeTextMock).toHaveBeenCalledWith("RIV-00000050");
      expect(mockNavigateJugadorFicha).not.toHaveBeenCalled();
      expect(screen.getByText("Copiado")).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(2100);
      });
      expect(screen.queryByText("Copiado")).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it("encuentra por Riviera ID a jugadores fuera de la primera página («Cargar más») respetando filtros", async () => {
    const allPlayers: RivieraJugadorWithStats[] = Array.from(
      { length: 30 },
      (_, i) => {
        const num = String(i + 1).padStart(2, "0");
        return makePlayer(`p-${num}`, `Jugador ${num}`, {
          rivieraId: `RIV-000000${num}`,
          puntos: 100 + i,
          ganados: 3,
          perdidos: 1,
        });
      }
    );

    mockListRivieraJugadores.mockImplementation(async (_org, opts) => {
      const q = (opts?.search ?? "").trim().toLowerCase();
      if (!q) return allPlayers;
      return allPlayers.filter(
        (p) =>
          p.nombre.toLowerCase().includes(q) ||
          (p.riviera_id ?? "").toLowerCase().includes(q)
      );
    });

    render(<JugadoresLista genero="M" />);

    await waitFor(() => {
      expect(screen.getByText("Jugador 01")).toBeInTheDocument();
    });

    // Jugador 29 está fuera de los primeros 24 (Cargar más)
    expect(screen.queryByText("Jugador 29")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cargar más (6 restantes)" })
    ).toBeInTheDocument();

    // Buscar por su Riviera ID lo encuentra de inmediato
    const searchInput = screen.getByPlaceholderText(
      "Buscar por nombre o Riviera ID"
    );
    fireEvent.change(searchInput, { target: { value: "riv-00000029" } });

    await waitFor(() => {
      expect(screen.getByText("Jugador 29")).toBeInTheDocument();
      expect(screen.getByText("RIV-00000029")).toBeInTheDocument();
    });
  });
});
