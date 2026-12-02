import {
  mapInternalClubRankingResumenRow,
  type InternalClubRankingResumenRow,
} from "./internalClubRankingResumen";
import { rankingPuntosClubLocal } from "./rankingPosition";

const ORG = "92985a71-93c2-47d7-b298-2a800185c1aa";

function row(
  partial: Partial<InternalClubRankingResumenRow> &
    Pick<InternalClubRankingResumenRow, "id" | "nombre" | "puntos_totales">
): InternalClubRankingResumenRow {
  return {
    organizador_id: ORG,
    slug: partial.id,
    foto_url: null,
    categoria: "5ta_fuerza",
    genero: "M",
    pais_codigo: "MX",
    club: "Padelito Warehouse",
    estado: "activo",
    visible_publico: true,
    suma_ranking: true,
    rating: 3,
    rating_partidos: 0,
    rating_fiabilidad: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    riviera_id: null,
    source_jugador_id: null,
    concedido: false,
    posicion: 1,
    ...partial,
  };
}

describe("internalClubRankingResumen", () => {
  it("mapea puntos del resumen a rankingPuntosClubLocal sin enrich N+1", () => {
    const mapped = mapInternalClubRankingResumenRow(
      row({
        id: "a289b7c6-6480-4406-ae57-aecb8b93a914",
        nombre: "Arturo Romero",
        puntos_totales: 420,
        riviera_id: "RIV-00000309",
        posicion: 3,
      }),
      ORG
    );

    expect(mapped.riviera_id).toBe("RIV-00000309");
    expect(mapped.pointsBreakdown?.currentClubPoints).toBe(420);
    expect(rankingPuntosClubLocal(mapped, ORG)).toBe(420);
  });

  it("marca concedidos sintéticos con source_jugador_id", () => {
    const mapped = mapInternalClubRankingResumenRow(
      row({
        id: "source-1",
        nombre: "Cedido",
        puntos_totales: 10,
        concedido: true,
        source_jugador_id: "source-1",
        organizador_id: "other-org",
      }),
      ORG
    );

    expect(mapped.concedidoPorAdmin).toBe(true);
    expect(mapped.grantedAccess?.sourceJugadorId).toBe("source-1");
    expect(rankingPuntosClubLocal(mapped, ORG)).toBe(10);
  });
});
