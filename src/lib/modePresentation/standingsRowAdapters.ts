import type { LigaEquipoRankingItem, RankingItem } from "../liga/types";
import type { StandingRowExpress } from "../torneoExpress/types";
import type { StandingsMobileCardRow } from "../../components/standings/StandingsMobileCards";

export function ligaRankingItemToMobileRow(row: RankingItem): StandingsMobileCardRow {
  return {
    key: row.jugador_id,
    position: row.posicion,
    label: row.nombre,
    matchesPlayed: row.jornadas_jugadas,
    pg: 0,
    pp: 0,
    points: 0,
    pointsReceived: 0,
    puntosTorneo: row.puntos,
    note: row.ingreso_jornada_numero
      ? `Sustituto desde Jornada ${row.ingreso_jornada_numero}${
          row.puntos_heredados ? ` · ${row.puntos_heredados} pts heredados` : ""
        }`
      : null,
    ajuste:
      row.ingreso_jornada_numero || !row.puntos_ajuste_motivo
        ? null
        : row.puntos_ajuste_motivo,
  };
}

/**
 * Fase 2B — solo presentación: mapea el mismo LigaEquipoRankingItem que ya
 * consume la tabla desktop de LigaRankingEquipos, sin recalcular ni
 * reordenar nada (misma fuente de datos, mismo orden que llega en `rows`).
 */
export function ligaEquipoRankingItemToMobileRow(
  row: LigaEquipoRankingItem
): StandingsMobileCardRow {
  return {
    key: row.equipo_id,
    position: row.posicion,
    label: row.nombre,
    matchesPlayed: row.partidos_jugados,
    pg: row.partidos_ganados,
    pp: row.partidos_perdidos,
    points: row.games_favor,
    pointsReceived: row.games_contra,
    puntosTorneo: row.puntos,
  };
}

export function teStandingRowToMobileRow(row: StandingRowExpress, _index: number): StandingsMobileCardRow {
  return {
    key: `${row.grupoId}-${row.parejaId}`,
    position: row.posicion,
    tied: row.tie.status === "unresolved",
    label: row.parejaLabel,
    matchesPlayed: row.pj,
    pg: row.pg,
    pe: row.pe ?? Math.max(0, row.pj - row.pg - row.pp),
    pp: row.pp,
    points: row.ptsFav,
    pointsReceived: row.ptsCon,
    puntosTorneo: row.puntos,
    setsFavor: row.setsFav ?? 0,
    setsContra: row.setsCon ?? 0,
  };
}

export type SimpleRankingPresentationRow = {
  key: string;
  position: number;
  label: string;
  points: number;
  matchesPlayed?: number;
  pg?: number;
  pp?: number;
  pointsFav?: number;
  pointsCon?: number;
};

export function simpleRankingToMobileRow(row: SimpleRankingPresentationRow): StandingsMobileCardRow {
  return {
    key: row.key,
    position: row.position,
    label: row.label,
    matchesPlayed: row.matchesPlayed ?? 0,
    pg: row.pg ?? 0,
    pp: row.pp ?? 0,
    points: row.pointsFav ?? 0,
    pointsReceived: row.pointsCon ?? 0,
    puntosTorneo: row.points,
  };
}
