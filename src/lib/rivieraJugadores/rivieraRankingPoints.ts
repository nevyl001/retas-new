/**
 * Puntos de ranking global Riviera Open (jugador_stats.puntos_totales).
 * Solo sumas; se aplican al cerrar cada evento vía syncParticipaciones.
 */

export const RANKING_PUNTOS_ESQUEMA = "riviera_open_v1";

export const PUNTOS_LIGA = {
  BASE_INSCRIPCION: 100,
  GANAR_JORNADA: 50,
  PRIMER_LUGAR: 500,
  SEGUNDO_LUGAR: 250,
  TERCER_LUGAR: 100,
} as const;

/**
 * Puntos de Ranking del Club por posición final en una jornada de
 * Riviera League Flex. Independiente de los pts de jornada internos.
 */
export const PUNTOS_FLEX_LEAGUE = {
  PRIMER_LUGAR: 100,
  SEGUNDO_LUGAR: 75,
  TERCER_LUGAR: 50,
  /** 4.º lugar en adelante (participación completada). */
  PARTICIPACION: 25,
} as const;

/** Ranking del Club por posición en jornada Flex (no altera pts de jornada). */
export function flexLeagueClubRankingPoints(posicion: number): number {
  if (!Number.isInteger(posicion) || posicion < 1) return 0;
  if (posicion === 1) return PUNTOS_FLEX_LEAGUE.PRIMER_LUGAR;
  if (posicion === 2) return PUNTOS_FLEX_LEAGUE.SEGUNDO_LUGAR;
  if (posicion === 3) return PUNTOS_FLEX_LEAGUE.TERCER_LUGAR;
  return PUNTOS_FLEX_LEAGUE.PARTICIPACION;
}

export const PUNTOS_RETA = {
  /** 4.º lugar en adelante (solo participar). */
  PARTICIPACION: 25,
  PRIMER_LUGAR: 100,
  SEGUNDO_LUGAR: 75,
  TERCER_LUGAR: 50,
} as const;

export const PUNTOS_RETA_EQUIPOS = {
  PARTICIPACION: 25,
  PRIMER_LUGAR: 100,
  SEGUNDO_LUGAR: 75,
  TERCER_LUGAR: 50,
} as const;

export const PUNTOS_AMERICANO = {
  PARTICIPACION: 30,
  POR_VICTORIA: 5,
  PRIMER_LUGAR: 80,
  SEGUNDO_LUGAR: 40,
  TERCER_LUGAR: 20,
} as const;

export const PUNTOS_DUELO_2V2 = {
  GANADOR: 50,
  PERDEDOR: 20,
} as const;

export const PUNTOS_EXPRESS = {
  PARTICIPACION: 50,
  /** Clasificar de fase de grupos (cuartos, semis directas, etc.) */
  PASAR_FASE_GRUPOS: 100,
  /** Jugar la ronda de semifinales (o equivalente en cuadro directo a semis) */
  PASAR_SEMIFINAL: 50,
  /** Llegar a la final (campeón o finalista) */
  LLEGAR_FINAL: 100,
  PRIMER_LUGAR: 300,
  SEGUNDO_LUGAR: 150,
  TERCER_LUGAR: 50,
} as const;

export type RivieraRankingFormato =
  | "liga"
  | "flex_league"
  | "reta"
  | "reta_equipos"
  | "americano"
  | "express"
  | "duelo_2v2";

export interface CalcularPuntosEventoParams {
  formato: RivieraRankingFormato;
  /** Liga: primera inscripción en la temporada */
  esNuevoEnLiga?: boolean;
  /**
   * Liga: jornadas ganadas en este registro (0 o 1 por participación de jornada).
   * Varias jornadas = varios registros al finalizar cada una (+50 c/u).
   */
  jornadas_ganadas?: number;
  /** Liga (cierre), americano, express, reta individual: 1, 2, 3, 4… */
  posicion_final?: number | null;
  /** Americano: victorias en duelos 1v1 (PG de standings) */
  victorias_americano?: number;
  /** Express: clasificó de fase de grupos al cuadro eliminatorio */
  paso_fase_grupos?: boolean;
  /** Express: llegó a la ronda de semifinales */
  paso_semifinal?: boolean;
  /** Express: jugó la final (1.º o 2.º) */
  llego_final?: boolean;
  /** Reta por equipos: jugador en el equipo con más marcador */
  equipo_ganador?: boolean;
  /** Duelo 2 vs 2: jugador en la pareja ganadora */
  ganador_duelo?: boolean;
}

export type PuntosDesglose = Record<string, number>;

function clampNonNeg(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function add(desglose: PuntosDesglose, key: string, pts: number): void {
  const v = clampNonNeg(pts);
  if (v > 0) desglose[key] = (desglose[key] ?? 0) + v;
}

/** Desglose por concepto (auditoría en metadata.puntos_desglose). */
export function calcularPuntosEventoDesglose(
  params: CalcularPuntosEventoParams
): { total: number; desglose: PuntosDesglose } {
  const desglose: PuntosDesglose = {};

  switch (params.formato) {
    case "liga": {
      if (params.esNuevoEnLiga) {
        add(desglose, "liga_inscripcion", PUNTOS_LIGA.BASE_INSCRIPCION);
      }
      const jg = clampNonNeg(params.jornadas_ganadas ?? 0);
      if (jg > 0) {
        add(desglose, "liga_jornada_ganada", jg * PUNTOS_LIGA.GANAR_JORNADA);
      }
      const pos = params.posicion_final;
      if (pos === 1) add(desglose, "liga_podio_1", PUNTOS_LIGA.PRIMER_LUGAR);
      else if (pos === 2) add(desglose, "liga_podio_2", PUNTOS_LIGA.SEGUNDO_LUGAR);
      else if (pos === 3) add(desglose, "liga_podio_3", PUNTOS_LIGA.TERCER_LUGAR);
      break;
    }
    case "flex_league": {
      const posFlex = params.posicion_final;
      if (posFlex == null) break;
      const pts = flexLeagueClubRankingPoints(posFlex);
      if (posFlex === 1) add(desglose, "flex_league_podio_1", pts);
      else if (posFlex === 2) add(desglose, "flex_league_podio_2", pts);
      else if (posFlex === 3) add(desglose, "flex_league_podio_3", pts);
      else if (pts > 0) add(desglose, "flex_league_participacion", pts);
      break;
    }
    case "reta": {
      const posReta = params.posicion_final;
      if (posReta === 1) {
        add(desglose, "reta_podio_1", PUNTOS_RETA.PRIMER_LUGAR);
      } else if (posReta === 2) {
        add(desglose, "reta_podio_2", PUNTOS_RETA.SEGUNDO_LUGAR);
      } else if (posReta === 3) {
        add(desglose, "reta_podio_3", PUNTOS_RETA.TERCER_LUGAR);
      } else {
        add(desglose, "reta_participacion", PUNTOS_RETA.PARTICIPACION);
      }
      break;
    }
    case "reta_equipos": {
      let posEquipos = params.posicion_final;
      if (posEquipos == null && params.equipo_ganador) {
        posEquipos = 1;
      }
      if (posEquipos === 1) {
        add(desglose, "reta_equipos_podio_1", PUNTOS_RETA_EQUIPOS.PRIMER_LUGAR);
      } else if (posEquipos === 2) {
        add(desglose, "reta_equipos_podio_2", PUNTOS_RETA_EQUIPOS.SEGUNDO_LUGAR);
      } else if (posEquipos === 3) {
        add(desglose, "reta_equipos_podio_3", PUNTOS_RETA_EQUIPOS.TERCER_LUGAR);
      } else {
        add(
          desglose,
          "reta_equipos_participacion",
          PUNTOS_RETA_EQUIPOS.PARTICIPACION
        );
      }
      break;
    }
    case "americano": {
      add(desglose, "americano_participacion", PUNTOS_AMERICANO.PARTICIPACION);
      const v = clampNonNeg(params.victorias_americano ?? 0);
      if (v > 0) {
        add(desglose, "americano_victorias", v * PUNTOS_AMERICANO.POR_VICTORIA);
      }
      const pos = params.posicion_final;
      if (pos === 1) add(desglose, "americano_podio_1", PUNTOS_AMERICANO.PRIMER_LUGAR);
      else if (pos === 2) {
        add(desglose, "americano_podio_2", PUNTOS_AMERICANO.SEGUNDO_LUGAR);
      } else if (pos === 3) {
        add(desglose, "americano_podio_3", PUNTOS_AMERICANO.TERCER_LUGAR);
      }
      break;
    }
    case "duelo_2v2": {
      if (params.ganador_duelo) {
        add(desglose, "duelo_2v2_ganador", PUNTOS_DUELO_2V2.GANADOR);
      } else {
        add(desglose, "duelo_2v2_perdedor", PUNTOS_DUELO_2V2.PERDEDOR);
      }
      break;
    }
    case "express": {
      add(desglose, "express_participacion", PUNTOS_EXPRESS.PARTICIPACION);
      if (params.paso_fase_grupos) {
        add(desglose, "express_pasar_grupos", PUNTOS_EXPRESS.PASAR_FASE_GRUPOS);
      }
      if (params.paso_semifinal) {
        add(desglose, "express_pasar_semifinal", PUNTOS_EXPRESS.PASAR_SEMIFINAL);
      }
      if (params.llego_final) {
        add(desglose, "express_llegar_final", PUNTOS_EXPRESS.LLEGAR_FINAL);
      }
      const pos = params.posicion_final;
      if (pos === 1) {
        add(desglose, "express_campeon", PUNTOS_EXPRESS.PRIMER_LUGAR);
      } else if (pos === 2) {
        add(desglose, "express_finalista", PUNTOS_EXPRESS.SEGUNDO_LUGAR);
      } else if (pos === 3 || pos === 4) {
        add(desglose, "express_semifinal", PUNTOS_EXPRESS.TERCER_LUGAR);
      }
      break;
    }
    default:
      break;
  }

  const total = Object.values(desglose).reduce((a, b) => a + b, 0);
  return { total, desglose };
}

export function calcularPuntosEvento(params: CalcularPuntosEventoParams): number {
  return calcularPuntosEventoDesglose(params).total;
}
