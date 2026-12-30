/**
 * Persistencia del Americano Dinámico por reta (tournament id).
 * Caché local + fuente de verdad en Supabase (`americanoDinamicoSync.ts`).
 */
import type { AmericanoPlayer, AmericanoRound } from "./db/types";
import { navigateAppTo } from "./appRouting";
import {
  isAmericanoRankingCriterion,
  type AmericanoRankingCriterion,
} from "./americano/rankingCriterion";

const STORAGE_KEY_PREFIX = "americano_dinamico_snapshot_v1_";

/** sessionStorage: última reta Americano en esta pestaña (F5 si la URL pierde el query). */
export const AMERICANO_SESSION_TOURNAMENT_KEY =
  "americano_dinamico_last_tournament_id";

/** localStorage: reta Americano activa (persiste al volver al home). */
export const AMERICANO_LOCAL_ACTIVE_KEY = "riviera_americano_active_id";

const AMERICANO_MARK_PREFIX = "rivieraapp_americano_tournament_";

export function persistAmericanoActiveTournamentId(tournamentId: string): void {
  const id = tournamentId.trim();
  if (!id) return;
  try {
    localStorage.setItem(AMERICANO_LOCAL_ACTIVE_KEY, id);
    sessionStorage.setItem(AMERICANO_SESSION_TOURNAMENT_KEY, id);
  } catch {
    /* ignore */
  }
}

export function readAmericanoActiveTournamentId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const fromLocal = localStorage.getItem(AMERICANO_LOCAL_ACTIVE_KEY)?.trim();
    if (fromLocal) return fromLocal;
    return readAmericanoTournamentIdFromSession();
  } catch {
    return null;
  }
}

export function markTournamentAsAmericano(tournamentId: string): void {
  const id = tournamentId.trim();
  if (!id) return;
  try {
    sessionStorage.setItem(`${AMERICANO_MARK_PREFIX}${id}`, "1");
  } catch {
    /* ignore */
  }
}

export function isMarkedAmericanoTournament(tournamentId: string): boolean {
  try {
    return (
      sessionStorage.getItem(`${AMERICANO_MARK_PREFIX}${tournamentId.trim()}`) ===
      "1"
    );
  } catch {
    return false;
  }
}

/** IDs marcados en sessionStorage como Americano (sin consultar todos los torneos). */
export function listMarkedAmericanoTournamentIds(): string[] {
  if (typeof window === "undefined") return [];
  const ids: string[] = [];
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(AMERICANO_MARK_PREFIX)) {
        const id = key.slice(AMERICANO_MARK_PREFIX.length).trim();
        if (id) ids.push(id);
      }
    }
  } catch {
    /* ignore */
  }
  return ids;
}

export function isAmericanoResumable(tournamentId: string): boolean {
  const snap = loadAmericanoDinamicoSnapshot(tournamentId);
  if (snap?.tournamentPhase === "finished") return false;
  if (snap) return true;
  return isMarkedAmericanoTournament(tournamentId);
}

export function navigateToAmericanoDinamico(
  tournamentId: string,
  userId: string
): void {
  persistAmericanoActiveTournamentId(tournamentId);
  markTournamentAsAmericano(tournamentId);
  const params = new URLSearchParams({ tournamentId, userId });
  navigateAppTo(`/americano-dinamico?${params.toString()}`);
}

export function readAmericanoTournamentIdFromSession(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = sessionStorage.getItem(AMERICANO_SESSION_TOURNAMENT_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Id para persistencia: prop de App > ?tournamentId= > sessionStorage.
 * Así no dependemos solo del padre si la URL ya trae el id.
 */
export function resolveAmericanoTournamentId(
  fromProps?: string | null
): string | null {
  const trimmed = typeof fromProps === "string" ? fromProps.trim() : "";
  if (trimmed) return trimmed;
  if (typeof window === "undefined") return null;
  try {
    const fromQuery = new URLSearchParams(window.location.search)
      .get("tournamentId")
      ?.trim();
    if (fromQuery) return fromQuery;
    return readAmericanoTournamentIdFromSession();
  } catch {
    return null;
  }
}

export interface AmericanoSnapshotPlayer {
  id: string;
  name: string;
  stats: {
    pointsFor: number;
    pointsAgainst: number;
    gamesPlayed: number;
    roundsOnBench: number;
  };
}

export interface AmericanoSnapshotMatch {
  id: string;
  court: number;
  scoreA?: number;
  scoreB?: number;
  /** Presente solo si el marcador se corrigió. Ausente en snapshots viejos. */
  scoreRevision?: {
    previousScoreA: number;
    previousScoreB: number;
    editedAt: string;
  };
  teamA: [AmericanoSnapshotPlayer, AmericanoSnapshotPlayer];
  teamB: [AmericanoSnapshotPlayer, AmericanoSnapshotPlayer];
}

export interface AmericanoSnapshotRound {
  roundNumber: number;
  /** `1` en retas nuevas; `2` solo en snapshots legacy (sin efecto en el generador actual). */
  phase: 1 | 2;
  benchPlayers: AmericanoSnapshotPlayer[];
  matches: AmericanoSnapshotMatch[];
}

export type AmericanoSnapshotTournamentPhase =
  | "registration"
  | "playing"
  | "finished";

export interface AmericanoSnapshotRosterEntry {
  id: string;
  name: string;
}

export interface AmericanoDinamicoSnapshotV1 {
  version: 1;
  savedAt: string;
  /** Fase al guardar; la vista pública usa `finished` para podio y mensaje. */
  tournamentPhase?: AmericanoSnapshotTournamentPhase;
  /** Total de rondas planificado (para etiqueta "Final" en la última). */
  totalRounds?: number;
  /** Canchas planificadas en prep (antes de iniciar la reta). */
  plannedCourts?: number;
  /** Orden de registro al iniciar (no la tabla ordenada). */
  roster?: AmericanoSnapshotRosterEntry[];
  /** Cómo se determina al ganador. Ausente = FAV → DIF → PG. */
  rankingCriterion?: AmericanoRankingCriterion;
  ranking: AmericanoSnapshotPlayer[];
  rounds: AmericanoSnapshotRound[];
}

export function saveAmericanoDinamicoSnapshot(
  tournamentId: string,
  snapshot: AmericanoDinamicoSnapshotV1,
  opts?: {
    skipDispatch?: boolean;
    /** El snapshot trae el criterio autoritativo del servidor (aunque falte). */
    authoritativeCriterion?: boolean;
  }
): void {
  try {
    // Igual que el trigger en Supabase: reconstruir el blob no borra el criterio.
    let toStore = snapshot;
    if (
      !opts?.authoritativeCriterion &&
      !isAmericanoRankingCriterion(snapshot.rankingCriterion)
    ) {
      const cached = loadAmericanoDinamicoSnapshot(tournamentId)?.rankingCriterion;
      if (isAmericanoRankingCriterion(cached)) {
        toStore = { ...snapshot, rankingCriterion: cached };
      }
    }
    localStorage.setItem(
      `${STORAGE_KEY_PREFIX}${tournamentId}`,
      JSON.stringify(toStore)
    );
    if (!opts?.skipDispatch) {
      window.dispatchEvent(
        new CustomEvent("americano-dinamico-snapshot", {
          detail: { tournamentId },
        })
      );
    }
  } catch (e) {
    console.warn("No se pudo guardar snapshot Americano:", e);
  }
}

/** Canchas usadas en el Americano (máx. número de cancha en partidos guardados). */
export function inferAmericanoCourtsFromSnapshot(
  tournamentId: string
): number | null {
  const snap = loadAmericanoDinamicoSnapshot(tournamentId);
  if (!snap?.rounds?.length) return null;
  let maxCourt = 0;
  for (const round of snap.rounds) {
    for (const match of round.matches) {
      maxCourt = Math.max(maxCourt, match.court);
    }
  }
  return maxCourt > 0 ? maxCourt : null;
}

export function loadAmericanoDinamicoSnapshot(
  tournamentId: string
): AmericanoDinamicoSnapshotV1 | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${tournamentId}`);
    if (!raw) return null;
    const data = JSON.parse(raw) as AmericanoDinamicoSnapshotV1;
    if (data?.version !== 1 || !Array.isArray(data.rounds) || !Array.isArray(data.ranking)) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearAmericanoDinamicoSnapshot(tournamentId: string): void {
  try {
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}${tournamentId}`);
  } catch {
    /* ignore */
  }
}

function miniPlayer(p: AmericanoPlayer): AmericanoSnapshotPlayer {
  return {
    id: p.id,
    name: p.name,
    stats: { ...p.stats },
  };
}

/** Convierte una ronda en memoria (jugadores completos embebidos) a su forma serializable. */
export function buildAmericanoSnapshotRound(r: AmericanoRound): AmericanoSnapshotRound {
  return {
    roundNumber: r.roundNumber,
    phase: r.phase,
    benchPlayers: r.benchPlayers.map(miniPlayer),
    matches: r.matches.map((m) => ({
      id: m.id,
      court: m.court,
      scoreA: m.scoreA,
      scoreB: m.scoreB,
      scoreRevision: m.scoreRevision,
      teamA: [miniPlayer(m.teamA[0]), miniPlayer(m.teamA[1])],
      teamB: [miniPlayer(m.teamB[0]), miniPlayer(m.teamB[1])],
    })),
  };
}

/** Rondas planificadas en prep (persistidas en snapshot antes de iniciar). */
export function readRegistrationPlannedRounds(tournamentId: string): number {
  const snap = loadAmericanoDinamicoSnapshot(tournamentId.trim());
  if (!snap?.totalRounds || snap.totalRounds <= 0) return 0;
  return snap.totalRounds;
}

/** Canchas planificadas en prep (snapshot + respaldo local). */
export function readRegistrationPlannedCourts(tournamentId: string): number {
  const snap = loadAmericanoDinamicoSnapshot(tournamentId.trim());
  if (!snap?.plannedCourts || snap.plannedCourts <= 0) return 0;
  return snap.plannedCourts;
}

/** Borrador de registro: conserva rondas/canchas ya guardadas en prep. */
export function buildRegistrationPrepSnapshot(
  tournamentId: string,
  players: AmericanoPlayer[],
  overrides?: { totalRounds?: number; plannedCourts?: number }
): AmericanoDinamicoSnapshotV1 {
  const tid = tournamentId.trim();
  const existing = loadAmericanoDinamicoSnapshot(tid);
  const totalRounds = Math.max(
    overrides?.totalRounds ?? 0,
    readRegistrationPlannedRounds(tid)
  );
  const plannedCourts = Math.max(
    overrides?.plannedCourts ?? 0,
    readRegistrationPlannedCourts(tid)
  );
  const rosterPlayers: AmericanoPlayer[] =
    players.length > 0
      ? players
      : (existing?.ranking ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          stats: {
            pointsFor: p.stats.pointsFor,
            pointsAgainst: p.stats.pointsAgainst,
            gamesPlayed: p.stats.gamesPlayed,
            roundsOnBench: p.stats.roundsOnBench,
          },
        }));
  return {
    ...buildAmericanoDinamicoSnapshot(
      rosterPlayers,
      [],
      "registration",
      totalRounds
    ),
    plannedCourts: plannedCourts > 0 ? plannedCourts : undefined,
    ...(isAmericanoRankingCriterion(existing?.rankingCriterion)
      ? { rankingCriterion: existing?.rankingCriterion }
      : {}),
  };
}

/** Serializa ranking y rondas del Americano Dinámico (incluye fase para vista pública). */
export function buildAmericanoDinamicoSnapshot(
  ranking: AmericanoPlayer[],
  rounds: AmericanoRound[],
  tournamentPhase: AmericanoSnapshotTournamentPhase,
  totalRounds: number,
  roster?: AmericanoPlayer[],
  rankingCriterion?: AmericanoRankingCriterion
): AmericanoDinamicoSnapshotV1 {
  const rosterSource = roster ?? ranking;
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    tournamentPhase,
    totalRounds: totalRounds > 0 ? totalRounds : undefined,
    roster: rosterSource.map((p) => ({ id: p.id, name: p.name })),
    ...(rankingCriterion ? { rankingCriterion } : {}),
    ranking: ranking.map(miniPlayer),
    rounds: rounds.map(buildAmericanoSnapshotRound),
  };
}

/** Fija en la caché local el criterio confirmado por el servidor. */
export function cacheAmericanoRankingCriterion(
  tournamentId: string,
  criterion: AmericanoRankingCriterion
): void {
  const tid = tournamentId.trim();
  const base =
    loadAmericanoDinamicoSnapshot(tid) ??
    buildAmericanoDinamicoSnapshot([], [], "registration", 0);
  saveAmericanoDinamicoSnapshot(
    tid,
    { ...base, rankingCriterion: criterion },
    { skipDispatch: true, authoritativeCriterion: true }
  );
}
