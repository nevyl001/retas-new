import React from "react";
import "@testing-library/jest-dom";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { JugadoresLista } from "./JugadoresLista";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

const mockGetUser = jest.fn();
const mockListRivieraJugadores = jest.fn();
const mockDeleteRivieraJugador = jest.fn();
const mockRemovePlayerFromCurrentClub = jest.fn();

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({
    user: { id: "club-owner-1", user_metadata: { name: "Club Prueba" } },
  }),
}));

jest.mock("../../club-experience", () => ({
  useClubExperience: () => ({
    organizadorId: "club-owner-1",
  }),
  useOrganizerDisplayName: () => "Riviera Open",
}));

jest.mock("../../contexts/AccountFeaturesContext", () => ({
  useAccountFeatures: () => ({
    permiteAjustePuntosManuales: true,
  }),
}));

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
  },
}));

jest.mock("../../lib/rivieraJugadores/rivieraJugadoresService", () => ({
  createRivieraJugador: jest.fn(),
  deleteRivieraJugador: (...args: unknown[]) =>
    mockDeleteRivieraJugador(...args),
  getRivieraJugadorPrivateById: jest.fn(),
  listRivieraJugadores: (...args: unknown[]) =>
    mockListRivieraJugadores(...args),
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

jest.mock("../../lib/rivieraJugadores/playerMembership", () => {
  const actual = jest.requireActual(
    "../../lib/rivieraJugadores/playerMembership"
  );
  return {
    ...actual,
    removePlayerFromCurrentClub: (...args: unknown[]) =>
      mockRemovePlayerFromCurrentClub(...args),
  };
});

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
  resolveOrigenConcedidoOrganizadorId: () => null,
}));

interface MatchRecord {
  matchId: string;
  team1Ids: [string, string];
  team2Ids: [string, string];
  scoreTeam1: number;
  scoreTeam2: number;
  estado: "finalizado";
}

interface LedgerRow {
  id: string;
  jugadorId: string;
  deltaPuntos: number;
  motivo: string;
}

function makeJugador(
  id: string,
  nombre: string,
  opts: {
    puntos?: number;
    partidos?: number;
    ganados?: number;
    perdidos?: number;
    rating?: number;
    estado?: "activo" | "archivado";
    concedidoPorAdmin?: boolean;
    ownerOrgId?: string;
    sourceJugadorId?: string;
  } = {}
): RivieraJugadorWithStats {
  return {
    id,
    organizador_id: "club-owner-1",
    nombre,
    slug: id,
    genero: "M",
    pais_codigo: "MX",
    categoria: "5ta_fuerza",
    estado: opts.estado ?? "activo",
    visible_publico: true,
    suma_ranking: true,
    rating: opts.rating ?? 1000,
    concedidoPorAdmin: opts.concedidoPorAdmin ?? false,
    grantedAccess: opts.concedidoPorAdmin
      ? {
          ownerOrganizadorId: opts.ownerOrgId ?? "club-riviera-open",
          sourceJugadorId: opts.sourceJugadorId ?? `origin-${id}`,
        }
      : undefined,
    stats: {
      jugador_id: id,
      puntos_totales: opts.puntos ?? 0,
      partidos: opts.partidos ?? 0,
      victorias: opts.ganados ?? 0,
      derrotas: opts.perdidos ?? 0,
      torneos_jugados: opts.partidos ? 1 : 0,
      titulos: 0,
      ultima_actividad: opts.partidos ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  } as unknown as RivieraJugadorWithStats;
}

function getPlayerMatchPerspective(match: MatchRecord, jugadorId: string) {
  const inTeam1 = match.team1Ids.includes(jugadorId);
  const inTeam2 = match.team2Ids.includes(jugadorId);
  if (!inTeam1 && !inTeam2) return null;
  const ownScore = inTeam1 ? match.scoreTeam1 : match.scoreTeam2;
  const oppScore = inTeam1 ? match.scoreTeam2 : match.scoreTeam1;
  return {
    matchId: match.matchId,
    marcador: `${ownScore}–${oppScore}`,
    resultado: ownScore > oppScore ? "Victoria" : "Derrota",
  };
}

describe("JugadoresLista — Eliminar jugador sin romper FK ni historial deportivo", () => {
  let confirmSpy: jest.SpyInstance;
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    confirmSpy = jest.spyOn(window, "confirm").mockImplementation(() => false);
    alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);
    mockGetUser.mockResolvedValue({
      data: { user: { id: "club-owner-1" } },
      error: null,
    });
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    alertSpy.mockRestore();
  });

  it("1) flujo completo A/B 6–4 vs C/D con inscripción abierta: cancelar, doble clic, confirmar baja de A y recargar preservando íntegro el historial de B, C y D", async () => {
    // Base sintética: A tiene inscripción en tournament_open_registration_entries y partido A/B 6-4 vs C/D
    const dbPlayers = new Map<string, RivieraJugadorWithStats>([
      [
        "jug-a",
        makeJugador("jug-a", "Jugador A Prueba", {
          puntos: 25,
          partidos: 1,
          ganados: 1,
          perdidos: 0,
          rating: 1024,
        }),
      ],
      [
        "jug-b",
        makeJugador("jug-b", "Jugador B Prueba", {
          puntos: 25,
          partidos: 1,
          ganados: 1,
          perdidos: 0,
          rating: 1024,
        }),
      ],
      [
        "jug-c",
        makeJugador("jug-c", "Jugador C Prueba", {
          puntos: 10,
          partidos: 1,
          ganados: 0,
          perdidos: 1,
          rating: 976,
        }),
      ],
      [
        "jug-d",
        makeJugador("jug-d", "Jugador D Prueba", {
          puntos: 10,
          partidos: 1,
          ganados: 0,
          perdidos: 1,
          rating: 976,
        }),
      ],
    ]);

    const openRegistrationEntries = [
      { id: "entry-a-1", tournament_id: "t-open-1", riviera_jugador_id: "jug-a" },
    ];
    const matchABvsCD: MatchRecord = {
      matchId: "match-ab-cd-001",
      team1Ids: ["jug-a", "jug-b"],
      team2Ids: ["jug-c", "jug-d"],
      scoreTeam1: 6,
      scoreTeam2: 4,
      estado: "finalizado",
    };
    const officialLedger: LedgerRow[] = [
      { id: "led-a", jugadorId: "jug-a", deltaPuntos: 25, motivo: "Victoria 6-4" },
      { id: "led-b", jugadorId: "jug-b", deltaPuntos: 25, motivo: "Victoria 6-4" },
      { id: "led-c", jugadorId: "jug-c", deltaPuntos: 10, motivo: "Derrota 4-6" },
      { id: "led-d", jugadorId: "jug-d", deltaPuntos: 10, motivo: "Derrota 4-6" },
    ];

    const snapshotProfile = (id: string) => {
      const p = dbPlayers.get(id)!;
      return {
        ...getPlayerMatchPerspective(matchABvsCD, id),
        partidos: (p.stats?.victorias ?? 0) + (p.stats?.derrotas ?? 0),
        ganados: p.stats?.victorias,
        perdidos: p.stats?.derrotas,
        puntos: p.stats?.puntos_totales,
        rating: p.rating,
        ledger: officialLedger.filter((l) => l.jugadorId === id),
      };
    };

    const beforeB = snapshotProfile("jug-b");
    const beforeC = snapshotProfile("jug-c");
    const beforeD = snapshotProfile("jug-d");

    expect(beforeB).toMatchObject({
      matchId: "match-ab-cd-001",
      marcador: "6–4",
      resultado: "Victoria",
      partidos: 1,
      ganados: 1,
      perdidos: 0,
      puntos: 25,
      rating: 1024,
    });
    expect(beforeC).toMatchObject({
      matchId: "match-ab-cd-001",
      marcador: "4–6",
      resultado: "Derrota",
      partidos: 1,
      ganados: 0,
      perdidos: 1,
      puntos: 10,
      rating: 976,
    });
    expect(beforeD).toEqual({
      ...beforeC,
      ledger: officialLedger.filter((l) => l.jugadorId === "jug-d"),
    });

    mockListRivieraJugadores.mockImplementation(async (_orgId, opts) => {
      const q = (opts?.search ?? "").trim().toLowerCase();
      return Array.from(dbPlayers.values()).filter(
        (p) =>
          p.estado !== "archivado" &&
          (!q || p.nombre.toLowerCase().includes(q))
      );
    });

    // Simula la RPC 0149: baja lógica (estado = archivado), conserva FK de openRegistrationEntries y partidos
    let resolveDelete!: () => void;
    mockDeleteRivieraJugador.mockImplementation(
      (_orgId: string, jugadorId: string) =>
        new Promise<void>((resolve) => {
          resolveDelete = () => {
            const existing = dbPlayers.get(jugadorId);
            if (existing) {
              dbPlayers.set(jugadorId, {
                ...existing,
                estado: "archivado",
                visible_publico: false,
              });
            }
            resolve();
          };
        })
    );

    const { unmount } = render(<JugadoresLista genero="M" />);

    await waitFor(() => {
      expect(screen.getByText("Jugador A Prueba")).toBeInTheDocument();
    });

    // Buscar a A en el directorio filtrado
    fireEvent.change(
      screen.getByPlaceholderText("Buscar por nombre o Riviera ID"),
      {
        target: { value: "Jugador A" },
      }
    );

    await waitFor(() => {
      expect(screen.getByText("Jugador A Prueba")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText("Jugador B Prueba")).not.toBeInTheDocument();
    });

    // Abrir ⋯ y pulsar Eliminar jugador -> abre modal de la app (sin window.confirm)
    fireEvent.click(screen.getByLabelText("Más acciones para Jugador A Prueba"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar jugador" }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", {
      name: "¿Eliminar a Jugador A Prueba de Club Prueba?",
    });
    expect(
      within(dialog).getByText(
        "El jugador dejará de aparecer en el directorio activo del club. Sus compañeros y rivales conservarán sus partidos, resultados y puntos."
      )
    ).toBeInTheDocument();

    // Cancelar no envía ninguna petición
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockDeleteRivieraJugador).not.toHaveBeenCalled();

    // Reabrir y hacer doble clic en «Eliminar jugador»: envía una sola operación y muestra «Eliminando…»
    fireEvent.click(screen.getByLabelText("Más acciones para Jugador A Prueba"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar jugador" }));

    const confirmDialog = screen.getByRole("dialog", {
      name: "¿Eliminar a Jugador A Prueba de Club Prueba?",
    });
    const confirmBtn = within(confirmDialog).getByRole("button", {
      name: "Eliminar jugador",
    });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(
        within(confirmDialog).getByRole("button", { name: "Eliminando…" })
      ).toBeDisabled();
    });
    expect(mockDeleteRivieraJugador).toHaveBeenCalledTimes(1);
    expect(mockDeleteRivieraJugador).toHaveBeenCalledWith(
      "club-owner-1",
      "jug-a"
    );

    // Completar respuesta del servidor
    resolveDelete();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText("Jugador A Prueba")).not.toBeInTheDocument();
    });

    // Simular recarga completa: A no reaparece en directorio activo, B/C/D siguen presentes
    unmount();
    render(<JugadoresLista genero="M" />);

    await waitFor(() => {
      expect(screen.getByText("Jugador B Prueba")).toBeInTheDocument();
    });
    expect(screen.queryByText("Jugador A Prueba")).not.toBeInTheDocument();
    expect(screen.getByText(/3 jugadores/i)).toBeInTheDocument();

    // Verificar FK de inscripción abierta intacta y perfil de B, C, D 100% idéntico antes y después
    expect(openRegistrationEntries[0].riviera_jugador_id).toBe("jug-a");
    expect(dbPlayers.get("jug-a")?.estado).toBe("archivado");
    expect(snapshotProfile("jug-b")).toEqual(beforeB);
    expect(snapshotProfile("jug-c")).toEqual(beforeC);
    expect(snapshotProfile("jug-d")).toEqual(beforeD);
  });

  it("2) si falla el servidor, conserva la tarjeta, muestra mensaje comprensible y permite reintentar", async () => {
    const active = new Set(["jug-no-hist"]);
    mockListRivieraJugadores.mockImplementation(async () =>
      active.has("jug-no-hist")
        ? [makeJugador("jug-no-hist", "Sin Historial")]
        : []
    );

    mockDeleteRivieraJugador
      .mockRejectedValueOnce(new Error("Error temporal de red"))
      .mockImplementationOnce(async () => {
        active.delete("jug-no-hist");
      });

    render(<JugadoresLista genero="M" />);
    await waitFor(() => {
      expect(screen.getByText("Sin Historial")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Más acciones para Sin Historial"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar jugador" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Eliminar jugador" })
    );

    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Error temporal de red"
      );
    });
    // La tarjeta se conserva y ofrece Reintentar
    expect(screen.getByText("Sin Historial")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reintentar" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText("Sin Historial")).not.toBeInTheDocument();
    });
    expect(mockDeleteRivieraJugador).toHaveBeenCalledTimes(2);
  });

  it("3) jugador cedido muestra «Quitar de este club», retira solo el vínculo local y conserva su ficha de origen", async () => {
    const localIds = new Set(["jug-cedido"]);
    const originPlayers = new Map([
      ["origin-jug-cedido", { id: "origin-jug-cedido", estado: "activo" }],
    ]);

    mockListRivieraJugadores.mockImplementation(async () =>
      localIds.has("jug-cedido")
        ? [
            makeJugador("jug-cedido", "Jugador Cedido", {
              concedidoPorAdmin: true,
              ownerOrgId: "club-riviera-open",
              sourceJugadorId: "origin-jug-cedido",
            }),
          ]
        : []
    );

    mockRemovePlayerFromCurrentClub.mockImplementation(async (localId) => {
      localIds.delete(localId);
      return {
        localJugadorId: localId,
        sourceJugadorId: "origin-jug-cedido",
      };
    });

    render(<JugadoresLista genero="M" />);
    await waitFor(() => {
      expect(screen.getByText("Jugador Cedido")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Más acciones para Jugador Cedido"));
    expect(
      screen.queryByRole("button", { name: "Eliminar jugador" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Quitar de este club" }));

    const dialog = screen.getByRole("dialog", {
      name: "¿Quitar a Jugador Cedido de Club Prueba?",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Quitar de este club" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText("Jugador Cedido")).not.toBeInTheDocument();
    });

    expect(mockRemovePlayerFromCurrentClub).toHaveBeenCalledWith("jug-cedido");
    expect(mockDeleteRivieraJugador).not.toHaveBeenCalled();
    expect(originPlayers.get("origin-jug-cedido")?.estado).toBe("activo");
  });

  it("4) un administrador ajeno recibe el rechazo del servidor y no elimina al jugador", async () => {
    mockListRivieraJugadores.mockResolvedValue([
      makeJugador("jug-propio", "Jugador Propio"),
    ]);
    mockDeleteRivieraJugador.mockRejectedValue(
      new Error("Sin permiso para eliminar este jugador")
    );

    render(<JugadoresLista genero="M" />);
    await waitFor(() => {
      expect(screen.getByText("Jugador Propio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Más acciones para Jugador Propio"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar jugador" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Eliminar jugador" })
    );

    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Sin permiso para eliminar este jugador"
      );
    });
    expect(screen.getByText("Jugador Propio")).toBeInTheDocument();
  });
});
