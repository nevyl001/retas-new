import { supabase } from "../supabaseClient";
import {
  aplicarRatingLigaPartidoRow,
  aplicarRatingsPendientesLiga,
  resolveLigaPartidoGanadorForRating,
} from "./aplicarRatingPartido";
import {
  applyFlexJornada,
  confirmFlexRound,
  correctFlexJornada,
  correctFlexMatch,
  saveFlexMatchScore,
} from "../../services/ligaFlexService";
import { resetPartidoResult } from "../../services/ligaService";
import { resolveJugadorIdForRating } from "./organizerPlayerAccess";
import { resolveJugadorIdForParticipacion } from "./jugadorIdResolver";
import { isJugadorImportBlocked } from "./jugadorImportBlocklist";

jest.mock("../supabaseClient", () => ({
  supabase: {
    auth: {
      getUser: jest.fn(),
      getSession: jest.fn(),
    },
    from: jest.fn(),
    rpc: jest.fn(),
  },
}));

jest.mock("./organizerPlayerAccess", () => ({
  resolveJugadorIdForRating: jest.fn(),
}));

jest.mock("./jugadorIdResolver", () => ({
  resolveJugadorIdForParticipacion: jest.fn(),
}));

jest.mock("./jugadorImportBlocklist", () => ({
  isJugadorImportBlocked: jest.fn(),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const RJ_1 = "20000000-0000-4000-8000-000000000001";
const RJ_2 = "20000000-0000-4000-8000-000000000002";
const RJ_3 = "20000000-0000-4000-8000-000000000003";
const RJ_4 = "20000000-0000-4000-8000-000000000004";

const LJ_1 = "30000000-0000-4000-8000-000000000001";
const LJ_2 = "30000000-0000-4000-8000-000000000002";
const LJ_3 = "30000000-0000-4000-8000-000000000003";
const LJ_4 = "30000000-0000-4000-8000-000000000004";

const PAREJA_1 = "40000000-0000-4000-8000-000000000001";
const PAREJA_2 = "40000000-0000-4000-8000-000000000002";

const LIGA_FLEX = "50000000-0000-4000-8000-000000000001";
const JORNADA_1 = "60000000-0000-4000-8000-000000000001";
const PARTIDO_1 = "70000000-0000-4000-8000-000000000001";

type FilterTuple = { op: string; col: string; val: unknown };

function makeChain(
  resolver: (state: {
    table: string;
    action: "select" | "update" | "delete";
    filters: FilterTuple[];
    payload?: Record<string, unknown>;
    singleMode?: "maybeSingle" | "single";
  }) => unknown
) {
  const state: {
    table: string;
    action: "select" | "update" | "delete";
    filters: FilterTuple[];
    payload?: Record<string, unknown>;
    singleMode?: "maybeSingle" | "single";
  } = {
    table: "",
    action: "select",
    filters: [],
  };

  const chain: Record<string, unknown> = {
    select: jest.fn(() => chain),
    update: jest.fn((payload: Record<string, unknown>) => {
      state.action = "update";
      state.payload = payload;
      return chain;
    }),
    delete: jest.fn(() => {
      state.action = "delete";
      return chain;
    }),
    eq: jest.fn((col: string, val: unknown) => {
      state.filters.push({ op: "eq", col, val });
      return chain;
    }),
    in: jest.fn((col: string, val: unknown) => {
      state.filters.push({ op: "in", col, val });
      return chain;
    }),
    ilike: jest.fn((col: string, val: unknown) => {
      state.filters.push({ op: "ilike", col, val });
      return chain;
    }),
    order: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => {
      state.singleMode = "maybeSingle";
      return resolver(state);
    }),
    then: (
      onFulfilled: (val: unknown) => unknown,
      onRejected?: (err: unknown) => unknown
    ) => Promise.resolve(resolver(state)).then(onFulfilled, onRejected),
  };

  return (table: string) => {
    state.table = table;
    return chain;
  };
}

describe("resolveLigaPartidoGanadorForRating", () => {
  it("excluye partidos pendientes, walkovers y empates across todas las modalidades", () => {
    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "in_progress",
        score_pareja1: 6,
        score_pareja2: 2,
      })
    ).toBeNull();

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 0,
        set_scores: { wo: true },
      })
    ).toBeNull();

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 0,
        set_scores: { format: "bo3_stb", sets: [[6, 0], [6, 0]], wo: true },
      })
    ).toBeNull();

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 6,
      })
    ).toBeNull();

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 1,
        score_pareja2: 1,
        set_scores: [[6, 4], [4, 6]],
      })
    ).toBeNull();
  });

  it("resuelve ganador a/b en sets simples, parejas fijas y playoffs bo3_stb", () => {
    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 3,
      })
    ).toBe("a");

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 12,
        score_pareja2: 16,
        set_scores: [[6, 4], [3, 6], [3, 6]],
      })
    ).toBe("b");

    expect(
      resolveLigaPartidoGanadorForRating({
        estado: "completed",
        score_pareja1: 2,
        score_pareja2: 1,
        set_scores: {
          format: "bo3_stb",
          sets: [[6, 4], [3, 6], [10, 7]],
        },
      })
    ).toBe("a");
  });
});

describe("aplicarRatingLigaPartidoRow y aplicarRatingsPendientesLiga (todas las modalidades)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (resolveJugadorIdForRating as jest.Mock).mockImplementation(
      async (_org: string, id: string) => id
    );
    (resolveJugadorIdForParticipacion as jest.Mock).mockResolvedValue(null);
    (isJugadorImportBlocked as jest.Mock).mockResolvedValue(false);
    (supabase.auth.getUser as jest.Mock).mockResolvedValue({
      data: { user: { id: ORG } },
    });
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({
      data: { session: { user: { id: ORG } } },
    });
  });

  it("resuelve jugadores por legacy_liga_jugador_id y nombre único en club y aplica modo flex_league", async () => {
    (supabase.from as jest.Mock).mockImplementation((table: string) =>
      makeChain((state) => {
        if (table === "liga_jornada_parejas") {
          return {
            data: [
              {
                id: PAREJA_1,
                jugador1_id: LJ_1,
                jugador2_id: LJ_2,
                jugador1: { nombre: "Ana Linked" },
                jugador2: { nombre: "Beto Unlinked" },
              },
              {
                id: PAREJA_2,
                jugador1_id: LJ_3,
                jugador2_id: LJ_4,
                jugador1: { nombre: "Carlos" },
                jugador2: { nombre: "Diana" },
              },
            ],
            error: null,
          };
        }

        if (table === "riviera_jugadores") {
          const legacyFilter = state.filters.find(
            (f) => f.col === "legacy_liga_jugador_id"
          );
          if (legacyFilter) {
            if (legacyFilter.val === LJ_1) return { data: { id: RJ_1 }, error: null };
            if (legacyFilter.val === LJ_3) return { data: { id: RJ_3 }, error: null };
            if (legacyFilter.val === LJ_4) return { data: { id: RJ_4 }, error: null };
            return { data: null, error: null };
          }
          const ilikeFilter = state.filters.find((f) => f.op === "ilike");
          if (ilikeFilter && ilikeFilter.val === "Beto Unlinked") {
            return {
              data: [{ id: RJ_2, nombre: "Beto Unlinked", legacy_liga_jugador_id: null }],
              error: null,
            };
          }
          return { data: [], error: null };
        }

        return { data: null, error: null };
      })(table)
    );

    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

    const ok = await aplicarRatingLigaPartidoRow(
      {
        id: PARTIDO_1,
        jornada_id: JORNADA_1,
        liga_id: LIGA_FLEX,
        pareja1_id: PAREJA_1,
        pareja2_id: PAREJA_2,
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 3,
      },
      ORG,
      {
        ligaId: LIGA_FLEX,
        modalidad: "flex_league",
        ligaNombre: "Riviera League Flex",
        jornadaNumero: 2,
      }
    );

    expect(ok).toBe(true);
    expect(resolveJugadorIdForParticipacion).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledWith("aplicar_rating_partido", {
      p_j1: RJ_1,
      p_j2: RJ_2,
      p_j3: RJ_3,
      p_j4: RJ_4,
      p_ganador: "a",
      p_modo_juego: "flex_league",
      p_partido_ref: `liga:${PARTIDO_1}`,
      p_descripcion: "Riviera League Flex · Jornada 2",
    });
  });

  it("recursivamente sincroniza jornadas de modalidades individuales/fijas en orden cronológico y respeta WO", async () => {
    const appliedRefs: Array<{ ref: string; modo: string }> = [];
    const deletedRefs: string[] = [];

    const matches = [
      {
        id: "70000000-0000-4000-8000-000000000012",
        jornada_id: "60000000-0000-4000-8000-000000000012",
        liga_id: "50000000-0000-4000-8000-000000000010",
        pareja1_id: PAREJA_1,
        pareja2_id: PAREJA_2,
        ronda: 2,
        cancha: 1,
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 4,
        set_scores: null,
        created_at: "2026-11-10T20:00:00Z",
      },
      {
        id: "70000000-0000-4000-8000-000000000011",
        jornada_id: "60000000-0000-4000-8000-000000000011",
        liga_id: "50000000-0000-4000-8000-000000000010",
        pareja1_id: PAREJA_1,
        pareja2_id: PAREJA_2,
        ronda: 1,
        cancha: 1,
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 1,
        set_scores: null,
        created_at: "2026-11-01T20:00:00Z",
      },
      {
        id: "70000000-0000-4000-8000-000000000013",
        jornada_id: "60000000-0000-4000-8000-000000000012",
        liga_id: "50000000-0000-4000-8000-000000000010",
        pareja1_id: PAREJA_1,
        pareja2_id: PAREJA_2,
        ronda: 3,
        cancha: 1,
        estado: "completed",
        score_pareja1: 6,
        score_pareja2: 0,
        set_scores: { wo: true },
        created_at: "2026-11-10T21:00:00Z",
      },
    ];

    (supabase.from as jest.Mock).mockImplementation((table: string) =>
      makeChain((state) => {
        if (table === "ligas") {
          return {
            data: {
              id: "50000000-0000-4000-8000-000000000010",
              nombre: "Liga Rotativa",
              modalidad: "individual_rotativo",
              organizador_id: ORG,
            },
            error: null,
          };
        }
        if (table === "liga_jornadas") {
          return {
            data: [
              { id: "60000000-0000-4000-8000-000000000011", numero: 1, fecha: "2026-11-01" },
              { id: "60000000-0000-4000-8000-000000000012", numero: 2, fecha: "2026-11-10" },
            ],
            error: null,
          };
        }
        if (table === "liga_partidos") {
          return { data: matches, error: null };
        }
        if (table === "liga_jornada_parejas") {
          return {
            data: [
              { id: PAREJA_1, jugador1_id: LJ_1, jugador2_id: LJ_2 },
              { id: PAREJA_2, jugador1_id: LJ_3, jugador2_id: LJ_4 },
            ],
            error: null,
          };
        }
        if (table === "riviera_jugadores") {
          const legacyFilter = state.filters.find(
            (f) => f.col === "legacy_liga_jugador_id"
          );
          const map: Record<string, string> = {
            [LJ_1]: RJ_1,
            [LJ_2]: RJ_2,
            [LJ_3]: RJ_3,
            [LJ_4]: RJ_4,
          };
          const hit = legacyFilter ? map[String(legacyFilter.val)] : undefined;
          return { data: hit ? { id: hit } : null, error: null };
        }
        if (table === "rating_historial") {
          const eqRef = state.filters.find((f) => f.col === "partido_ref");
          if (state.action === "select") {
            return { data: [], error: null };
          }
          if (eqRef) deletedRefs.push(String(eqRef.val));
          return { data: [], error: null };
        }
        return { data: null, error: null };
      })(table)
    );

    (supabase.rpc as jest.Mock).mockImplementation(
      async (fn: string, args: Record<string, unknown>) => {
        if (fn === "aplicar_rating_partido") {
          appliedRefs.push({
            ref: String(args.p_partido_ref),
            modo: String(args.p_modo_juego),
          });
        }
        return { data: null, error: null };
      }
    );

    const ran = await aplicarRatingsPendientesLiga(
      "50000000-0000-4000-8000-000000000010",
      ORG
    );
    expect(ran).toBe(true);
    expect(appliedRefs).toEqual([
      { ref: "liga:70000000-0000-4000-8000-000000000011", modo: "liga" },
      { ref: "liga:70000000-0000-4000-8000-000000000012", modo: "liga" },
    ]);

    // Segunda ejecución sin cambios no duplica llamadas RPC
    appliedRefs.length = 0;
    const ranAgain = await aplicarRatingsPendientesLiga(
      "50000000-0000-4000-8000-000000000010",
      ORG
    );
    expect(ranAgain).toBe(false);
    expect(appliedRefs).toHaveLength(0);
  });
});

describe("ligaFlexService y ligaService rating hooks", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (supabase.auth.getUser as jest.Mock).mockResolvedValue({
      data: { user: { id: ORG } },
    });
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({
      data: { session: { user: { id: ORG } } },
    });
  });

  const correction = { partidoId: PARTIDO_1, scoreA: 0, scoreB: 6, motivo: "error captura" };

  it("envía la firma exacta de flex_corregir_marcador y evita repetir el sync si no cambió", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: { ok: true, unchanged: true }, error: null,
    });
    await correctFlexMatch(correction);
    expect(supabase.rpc).toHaveBeenCalledWith("flex_corregir_marcador", {
      p_partido_id: PARTIDO_1, p_score_a: 0, p_score_b: 6, p_motivo: "error captura", p_orden: null,
    });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("distingue el RPC ausente de una respuesta perdida y no sincroniza una corrección sin confirmar", async () => {
    (supabase.rpc as jest.Mock)
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "schema cache" } })
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ data: { ok: false, needs_resolution: true }, error: null });
    await expect(correctFlexMatch(correction)).rejects.toThrow("no está disponible en el servidor");
    await expect(correctFlexMatch(correction)).rejects.toThrow("Comprueba tu conexión");
    await expect(correctFlexJornada({
      jornadaId: JORNADA_1, marcadores: [correction], motivo: correction.motivo,
    })).resolves.toMatchObject({ needsResolution: true });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("confirmFlexRound, applyFlexJornada, correctFlexJornada, saveFlexMatchScore y correctFlexMatch disparan sync y nunca bloquean si rating falla", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const queriedTables: string[] = [];

    (supabase.rpc as jest.Mock).mockImplementation(async () => ({
      data: { ok: true },
      error: null,
    }));

    (supabase.from as jest.Mock).mockImplementation((table: string) => {
      queriedTables.push(table);
      return makeChain(() => {
        if (table === "liga_jornadas") {
          return { data: { liga_id: LIGA_FLEX }, error: null };
        }
        if (table === "liga_partidos") {
          return { data: { jornada_id: JORNADA_1 }, error: null };
        }
        if (table === "ligas") {
          throw new Error("Transient rating lookup failure");
        }
        return { data: null, error: null };
      })(table);
    });

    await expect(confirmFlexRound(JORNADA_1, 1)).resolves.toMatchObject({
      needsResolution: false,
    });
    await expect(applyFlexJornada({ jornadaId: JORNADA_1 })).resolves.toEqual({
      seasonNeedsResolution: false,
      seasonClosed: false,
      tied: undefined,
      error: undefined,
    });
    await expect(
      correctFlexJornada({
        jornadaId: JORNADA_1,
        marcadores: [{ partidoId: PARTIDO_1, scoreA: 6, scoreB: 4 }],
        motivo: "Corrección acta",
      })
    ).resolves.toEqual({});
    await expect(saveFlexMatchScore(PARTIDO_1, 6, 4)).resolves.toBeUndefined();
    await expect(
      correctFlexMatch({
        partidoId: PARTIDO_1,
        scoreA: 6,
        scoreB: 4,
        motivo: "Corrección acta",
      })
    ).resolves.toEqual({});

    expect(queriedTables).toContain("liga_jornadas");
    expect(queriedTables).toContain("liga_partidos");
    expect(queriedTables).toContain("ligas");
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("resetPartidoResult invoca la reversión de rating para liga:<partidoId>", async () => {
    const histDeleteFilters: FilterTuple[][] = [];

    (supabase.from as jest.Mock).mockImplementation((table: string) =>
      makeChain((state) => {
        if (table === "liga_partidos" && state.action === "select") {
          return {
            data: { id: PARTIDO_1, jornada_id: JORNADA_1, estado: "completed" },
            error: null,
          };
        }
        if (table === "liga_partidos" && state.action === "update") {
          return { data: null, error: null };
        }
        if (table === "ligas" && state.action === "select") {
          return {
            data: {
              id: LIGA_FLEX,
              nombre: "Liga Test",
              modalidad: "parejas_fijas",
              organizador_id: ORG,
              jornadas: [],
            },
            error: null,
          };
        }
        if (table === "liga_jornadas" && state.action === "select") {
          return { data: [], error: null };
        }
        if (table === "rating_historial" && state.action === "select") {
          histDeleteFilters.push([...state.filters]);
          return { data: [], error: null };
        }
        return { data: null, error: null };
      })(table)
    );
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: [], error: null });

    await resetPartidoResult(PARTIDO_1, LIGA_FLEX);
    expect(
      histDeleteFilters.some((filters) =>
        filters.some(
          (f) => f.col === "partido_ref" && f.val === `liga:${PARTIDO_1}`
        )
      )
    ).toBe(true);
  });
});
