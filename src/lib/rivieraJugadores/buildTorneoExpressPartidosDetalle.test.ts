import { buildTorneoExpressPartidosDetalleByLegacyPlayerId } from "./buildTorneoExpressPartidosDetalle";
import type { Pair } from "../db/types";
import type { TorneoExpressBundle } from "../torneoExpress/types";

const pairA: Pair = {
  id: "pa",
  tournament_id: "t1",
  player1_id: "u1",
  player2_id: "u2",
  player1_name: "Edgardo",
  player2_name: "Partner",
  created_at: "2026-01-01T00:00:00Z",
};

const pairB: Pair = {
  id: "pb",
  tournament_id: "t1",
  player1_id: "u3",
  player2_id: "u4",
  player1_name: "Zaid",
  player2_name: "Otro",
  created_at: "2026-01-01T00:00:00Z",
};

const pairC: Pair = {
  id: "pc",
  tournament_id: "t1",
  player1_id: "u5",
  player2_id: "u6",
  player1_name: "Rival",
  player2_name: "Dos",
  created_at: "2026-01-01T00:00:00Z",
};

function baseBundle(): TorneoExpressBundle {
  return {
    torneo: {
      id: "te1",
      nombre: "Open de Prueba",
      organizador_id: "org",
      estado: "finalizado",
      source_tournament_id: null,
      created_at: "2026-01-01T00:00:00Z",
      fase_torneo: "cerrado",
      fase_eliminacion: "semifinal",
    },
    grupos: [
      {
        id: "g1",
        torneo_id: "te1",
        nombre: "Grupo A",
        orden: 1,
        created_at: "2026-01-01T00:00:00Z",
      },
    ],
    parejasPorGrupo: { g1: [] },
    partidosPorGrupo: {
      g1: [
        {
          id: "pg1",
          grupo_id: "g1",
          pareja_local_id: "pa",
          pareja_visitante_id: "pb",
          puntos_local: 6,
          puntos_visitante: 4,
          ganador_id: "pa",
          estado: "jugado",
          ronda: 1,
          created_at: "2026-01-02T12:00:00Z",
        },
        {
          id: "pg2",
          grupo_id: "g1",
          pareja_local_id: "pa",
          pareja_visitante_id: "pc",
          puntos_local: 6,
          puntos_visitante: 3,
          ganador_id: "pa",
          estado: "jugado",
          ronda: 2,
          created_at: "2026-01-03T12:00:00Z",
        },
        {
          id: "pg3",
          grupo_id: "g1",
          pareja_local_id: "pa",
          pareja_visitante_id: "pb",
          puntos_local: 4,
          puntos_visitante: 6,
          ganador_id: "pb",
          estado: "jugado",
          ronda: 3,
          created_at: "2026-01-04T12:00:00Z",
        },
      ],
    },
    eliminatoriaPartidos: [
      {
        id: "sf1",
        torneo_id: "te1",
        ronda: 1,
        orden: 1,
        cruce_index: 0,
        pareja_local_id: "pa",
        pareja_visitante_id: "pb",
        puntos_local: 6,
        puntos_visitante: 2,
        ganador_id: "pa",
        estado: "jugado",
        es_bye: false,
        created_at: "2026-01-05T12:00:00Z",
      },
      {
        id: "fn1",
        torneo_id: "te1",
        ronda: 2,
        orden: 1,
        cruce_index: 0,
        pareja_local_id: "pa",
        pareja_visitante_id: "pc",
        puntos_local: 6,
        puntos_visitante: 4,
        ganador_id: "pa",
        estado: "jugado",
        es_bye: false,
        created_at: "2026-01-06T12:00:00Z",
      },
    ],
    clasificacion_modo: "dif_puntos",
    partido_formato: "flexible",
  };
}

describe("buildTorneoExpressPartidosDetalleByLegacyPlayerId", () => {
  it("expone una participación con cinco partidos consultables (3 grupos + SF + final)", () => {
    const pairMap = new Map([
      ["pa", pairA],
      ["pb", pairB],
      ["pc", pairC],
    ]);
    const byPlayer = buildTorneoExpressPartidosDetalleByLegacyPlayerId(
      baseBundle(),
      pairMap
    );

    const edgardo = byPlayer.get("u1") ?? [];
    expect(edgardo).toHaveLength(5);
    expect(edgardo.filter((p) => (p.fase ?? "").startsWith("Grupo A"))).toHaveLength(3);
    expect(edgardo.some((p) => p.fase === "Semifinal")).toBe(true);
    expect(edgardo.some((p) => p.fase === "Final")).toBe(true);
    expect(edgardo[0].rival_legacy_ids).toEqual(["u3", "u4"]);
  });

  it("cuenta dos cruces contra el mismo rival en grupos y final", () => {
    const pairMap = new Map([
      ["pa", pairA],
      ["pb", pairB],
      ["pc", pairC],
    ]);
    const byPlayer = buildTorneoExpressPartidosDetalleByLegacyPlayerId(
      baseBundle(),
      pairMap
    );
    const vsPc = (byPlayer.get("u1") ?? []).filter((p) =>
      (p.rival_legacy_ids ?? []).includes("u5")
    );
    expect(vsPc).toHaveLength(2);
  });
});
