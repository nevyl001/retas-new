/**
 * RivieraApp — Motor de clasificación (tabla general).
 * Orden: 1) FAV  2) DIF  3) PG.
 * PTS = PG×2 (solo visual, no ordena).
 */
import {
  computeStandingDif,
  formatStandingDif,
} from "./standingsDisplay";

export interface MatchResult {
  pairAId: string;
  pairBId: string;
  gamesA: number;
  gamesB: number;
  /** Sets ganados por A (Torneo Express multi-set); opcional. */
  setsA?: number;
  /** Sets ganados por B (Torneo Express multi-set); opcional. */
  setsB?: number;
  /**
   * Sets cerrados del partido (5-5, tie-break o súper tie-break).
   * Los dos lados los jugaron; no altera games ni puntos.
   */
  closedSets?: number;
  /** Ganador explícito (p. ej. ganador_id en torneo express). */
  winnerId?: string | null;
  /** Orden de ronda (americano); si falta, se usa el orden del array. */
  roundNumber?: number;
}

export interface PairStanding {
  pairId: string;
  pairName: string;
  seed: number;
  PJ: number;
  PG: number;
  PE: number;
  PP: number;
  juegosFavor: number;
  juegosContra: number;
  diferencia: number;
  puntos: number;
  posicion?: number;
}

/** PTS de tabla: 2 por victoria, 0 por derrota (no se usa para ordenar). */
export const calcularPuntos = (pg: number, _pe = 0): number => pg * 2;

export function resolveMatchWinner(match: MatchResult): string | null {
  if (match.winnerId) return match.winnerId;
  if (match.gamesA > match.gamesB) return match.pairAId;
  if (match.gamesB > match.gamesA) return match.pairBId;
  return null;
}

/**
 * Enfrentamiento directo para sort: -1 si A va primero, 1 si B, 0 si empate.
 * Suma cruces; si empatan victorias y games, gana quien ganó el último cruce.
 */
export function getHeadToHead(
  idA: string,
  idB: string,
  historialPartidos: MatchResult[]
): number {
  const confrontaciones = historialPartidos
    .map((p, index) => ({ p, index }))
    .filter(
      ({ p }) =>
        (p.pairAId === idA && p.pairBId === idB) ||
        (p.pairAId === idB && p.pairBId === idA)
    )
    .sort((x, y) => {
      const rA = x.p.roundNumber ?? x.index;
      const rB = y.p.roundNumber ?? y.index;
      return rA - rB;
    })
    .map(({ p }) => p);

  if (confrontaciones.length === 0) return 0;

  let winsA = 0;
  let winsB = 0;
  let gamesA = 0;
  let gamesB = 0;

  const winnerOf = (partido: MatchResult): string | null => {
    const aOnSideA = partido.pairAId === idA;
    const gA = aOnSideA ? partido.gamesA : partido.gamesB;
    const gB = aOnSideA ? partido.gamesB : partido.gamesA;
    if (partido.winnerId === idA || partido.winnerId === idB) {
      return partido.winnerId;
    }
    if (gA > gB) return idA;
    if (gB > gA) return idB;
    return null;
  };

  for (const partido of confrontaciones) {
    const aOnSideA = partido.pairAId === idA;
    const gA = aOnSideA ? partido.gamesA : partido.gamesB;
    const gB = aOnSideA ? partido.gamesB : partido.gamesA;
    gamesA += gA;
    gamesB += gB;

    const ganador = winnerOf(partido);
    if (ganador === idA) winsA += 1;
    else if (ganador === idB) winsB += 1;
  }

  if (winsA !== winsB) return winsB - winsA;
  if (gamesA !== gamesB) return gamesB - gamesA;

  const ultimo = confrontaciones[confrontaciones.length - 1];
  const ganadorUltimo = winnerOf(ultimo);
  if (ganadorUltimo === idA) return -1;
  if (ganadorUltimo === idB) return 1;
  return 0;
}

/** @deprecated Usar getHeadToHead */
export function getHeadToHeadWinner(
  pairAId: string,
  pairBId: string,
  matches: MatchResult[]
): string | null {
  const cmp = getHeadToHead(pairAId, pairBId, matches);
  if (cmp < 0) return pairAId;
  if (cmp > 0) return pairBId;
  return null;
}

export const buildStandings = (
  pairs: Array<{ id: string; name: string; seed?: number }>,
  matches: MatchResult[]
): PairStanding[] => {
  const statsMap: Record<string, PairStanding> = {};

  pairs.forEach((pair, index) => {
    statsMap[pair.id] = {
      pairId: pair.id,
      pairName: pair.name,
      seed: pair.seed ?? index,
      PJ: 0,
      PG: 0,
      PE: 0,
      PP: 0,
      juegosFavor: 0,
      juegosContra: 0,
      diferencia: 0,
      puntos: 0,
    };
  });

  matches.forEach((match) => {
    const a = statsMap[match.pairAId];
    const b = statsMap[match.pairBId];
    if (!a || !b) return;

    a.PJ++;
    b.PJ++;
    a.juegosFavor += match.gamesA;
    a.juegosContra += match.gamesB;
    b.juegosFavor += match.gamesB;
    b.juegosContra += match.gamesA;

    const winner = resolveMatchWinner(match);
    if (winner === match.pairAId) {
      a.PG++;
      b.PP++;
    } else if (winner === match.pairBId) {
      b.PG++;
      a.PP++;
    } else {
      a.PE++;
      b.PE++;
    }
  });

  Object.values(statsMap).forEach((stats) => {
    stats.diferencia = stats.juegosFavor - stats.juegosContra;
    stats.puntos = calcularPuntos(stats.PG);
  });

  const result = Object.values(statsMap);
  if (process.env.NODE_ENV === "development") {
    validateStandings(result, matches);
  }
  return result;
};

/** Alias: recalcula FAV, CON, DIF, PG, PP, PTS desde el historial. */
export function calcularEstadisticas(
  pairs: Array<{ id: string; name: string; seed?: number }>,
  historialPartidos: MatchResult[]
): PairStanding[] {
  return buildStandings(pairs, historialPartidos);
}

// Aserciones de integridad de standings, ya gateadas por NODE_ENV en el
// llamador (buildStandings). Antes usaban console.assert (no permitido por
// no-console); se reescriben como if(!cond) console.warn(...), mismo efecto
// (loguea solo cuando la condición falla), sin tocar la lógica de validación.
export function validateStandings(
  standings: PairStanding[],
  _matches: MatchResult[] = []
): void {
  standings.forEach((s) => {
    if (s.PJ !== s.PG + s.PE + s.PP) {
      console.warn(`[standings] ${s.pairName}: PJ no cuadra`);
    }
    if (s.puntos !== s.PG * 2) {
      console.warn(`[standings] ${s.pairName}: PTS incorrectos`);
    }
    if (s.diferencia !== s.juegosFavor - s.juegosContra) {
      console.warn(`[standings] ${s.pairName}: DIF no cuadra`);
    }
    if (s.PG === 0 && s.puntos !== 0) {
      console.warn(`[standings] ${s.pairName}: 0 victorias pero tiene PTS`);
    }
  });
  const totalFav = standings.reduce((acc, s) => acc + s.juegosFavor, 0);
  const totalCon = standings.reduce((acc, s) => acc + s.juegosContra, 0);
  if (totalFav !== totalCon) {
    console.warn(
      `[standings] Integridad: total FAV (${totalFav}) ≠ total CON (${totalCon})`
    );
  }
}
/* eslint-enable no-console */

export type StandingsSortCriterion = "fav" | "dif" | "pg";

function criterionValue(s: PairStanding, c: StandingsSortCriterion): number {
  if (c === "pg") return s.PG;
  if (c === "dif") return s.diferencia;
  return s.juegosFavor;
}

/** Sin `order` usa FAV → DIF → PG. El empate total se resuelve por seed. */
export const createStandingsComparator = (
  _matches: MatchResult[],
  order?: readonly StandingsSortCriterion[]
) => {
  if (order && order.length > 0) {
    return (a: PairStanding, b: PairStanding): number => {
      for (const c of order) {
        const diff = criterionValue(b, c) - criterionValue(a, c);
        if (diff !== 0) return diff;
      }
      return a.seed - b.seed;
    };
  }
  return (a: PairStanding, b: PairStanding): number => {
    if (b.juegosFavor !== a.juegosFavor) return b.juegosFavor - a.juegosFavor;
    if (b.diferencia !== a.diferencia) return b.diferencia - a.diferencia;
    if (b.PG !== a.PG) return b.PG - a.PG;
    return a.seed - b.seed;
  };
};

/** Alias: ordena por FAV → DIF → PG. */
export function ordenarTabla(
  parejas: PairStanding[],
  historialPartidos: MatchResult[]
): PairStanding[] {
  return sortStandings(parejas, historialPartidos);
}

export const sortStandings = (
  standings: PairStanding[],
  matches: MatchResult[],
  order?: readonly StandingsSortCriterion[]
): PairStanding[] => {
  const comparator = createStandingsComparator(matches, order);
  return [...standings]
    .sort(comparator)
    .map((pair, index) => ({
      ...pair,
      posicion: index + 1,
    }));
};

export const calculateFinalStandings = (
  pairs: Array<{ id: string; name: string; seed?: number }>,
  matches: MatchResult[]
): PairStanding[] => {
  const standings = calcularEstadisticas(pairs, matches);
  return ordenarTabla(standings, matches);
};

export const formatStandingsForTable = (standings: PairStanding[]) => {
  return standings.map((s) => ({
    pos: s.posicion,
    pareja: s.pairName,
    PJ: s.PJ,
    PG: s.PG,
    PE: s.PE,
    PP: s.PP,
    ptsFav: s.juegosFavor,
    ptsCon: s.juegosContra,
    dif: formatStandingDif(
      computeStandingDif(s.juegosFavor, s.juegosContra)
    ),
    puntos: s.puntos,
  }));
};
