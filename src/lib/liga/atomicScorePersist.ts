/**
 * Modelo puro del guardado marcador + acumulado.
 * Permite reproducir la interrupción entre escrituras (legado) frente al
 * commit atómico del servidor (0159) y el conflicto entre dos admins.
 */

export type StoredMatch = {
  id: string;
  score1: number | null;
  score2: number | null;
  estado: "upcoming" | "in_progress" | "completed";
};

export type LeagueStore = {
  match: StoredMatch;
  /** Acumulados publicados (liga_inscripciones.puntos). */
  puntos: Record<string, number>;
};

export type PersistHooks = {
  /** Lanzar justo después de persistir el marcador y antes del acumulado. */
  afterScoreBeforePuntos?: () => void;
};

/** Legado: dos escrituras separadas — la pestaña puede morir en el medio. */
export function persistScoreThenAcumuladoLegacy(
  store: LeagueStore,
  input: {
    score1: number;
    score2: number;
    force?: boolean;
    puntosDesdeMarcadores: Record<string, number>;
  },
  hooks: PersistHooks = {}
): LeagueStore {
  const nextMatch = writeMatch(store.match, input.score1, input.score2, input.force);
  const mid: LeagueStore = { match: nextMatch, puntos: { ...store.puntos } };
  hooks.afterScoreBeforePuntos?.();
  return {
    match: mid.match,
    puntos: { ...input.puntosDesdeMarcadores },
  };
}

/** Atómico (RPC 0159): marcador + acumulado en un solo commit. */
export function persistScoreAndAcumuladoAtomic(
  store: LeagueStore,
  input: {
    score1: number;
    score2: number;
    force?: boolean;
    puntosDesdeMarcadores: Record<string, number>;
  },
  hooks: PersistHooks = {}
): LeagueStore {
  const nextMatch = writeMatch(store.match, input.score1, input.score2, input.force);
  // No hay hueco observable: el hook de interrupción no puede dejar
  // marcador nuevo con acumulado viejo (simula rollback / un solo commit).
  try {
    hooks.afterScoreBeforePuntos?.();
  } catch (err) {
    // Fallo "de cliente" tras el RPC: el store atómico ya quedó consistente.
    void err;
  }
  return {
    match: nextMatch,
    puntos: { ...input.puntosDesdeMarcadores },
  };
}

export class AtomicScoreConflictError extends Error {
  readonly code = "conflict" as const;
  readonly current: { score1: number | null; score2: number | null };

  constructor(current: { score1: number | null; score2: number | null }) {
    super(
      `Este partido ya tiene resultado (${current.score1 ?? "?"}-${current.score2 ?? "?"}).`
    );
    this.name = "AtomicScoreConflictError";
    this.current = current;
  }
}

function writeMatch(
  match: StoredMatch,
  score1: number,
  score2: number,
  force = false
): StoredMatch {
  if (
    match.estado === "completed" &&
    match.score1 === score1 &&
    match.score2 === score2
  ) {
    return match;
  }
  if (match.estado === "completed" && !force) {
    throw new AtomicScoreConflictError({
      score1: match.score1,
      score2: match.score2,
    });
  }
  return {
    ...match,
    score1,
    score2,
    estado: "completed",
  };
}

/** Lectores de clasificación: no confían en puntos stale si hay marcador vigente. */
export function publishedRankingFromStore(
  store: LeagueStore,
  opts: { trustStoredPuntos: boolean; puntosDesdeMarcadores: Record<string, number> }
): Record<string, number> {
  if (opts.trustStoredPuntos) return { ...store.puntos };
  return { ...opts.puntosDesdeMarcadores };
}
