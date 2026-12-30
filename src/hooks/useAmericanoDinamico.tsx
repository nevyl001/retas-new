import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { AmericanoMatch, AmericanoPlayer, AmericanoRound } from "../lib/db/types";
import { applyLiveNamesToAmericano } from "../lib/americano/livePlayerIdentity";
import {
  buildMatricesFromScoredRounds,
  generateAmericanoRound,
  seatBenchPlayerWithPartner,
} from "../lib/americanoGenerator";
import {
  computeAmericanoLiveRanking,
  filterScoredAmericanoRounds,
} from "../lib/americanoLiveStandings";
import {
  applyAmericanoResult,
} from "../lib/americanoStandings";
import type { AmericanoDinamicoSnapshotV1 } from "../lib/americanoDinamicoStorage";
import {
  DEFAULT_AMERICANO_RANKING_CRITERION,
  normalizeAmericanoRankingCriterion,
  type AmericanoRankingCriterion,
} from "../lib/americano/rankingCriterion";
import {
  buildAmericanoSnapshotRound,
  cacheAmericanoRankingCriterion,
  loadAmericanoDinamicoSnapshot,
  resolveAmericanoTournamentId,
} from "../lib/americanoDinamicoStorage";
import { applyAmericanoSnapshotToState } from "../lib/americanoDinamicoRestore";
import {
  fetchAmericanoDinamicoSnapshotRemote,
  loadAmericanoDinamicoSnapshotMerged,
  persistAmericanoRankingCriterion,
  persistAmericanoDinamicoMatchScore,
  persistAmericanoDinamicoSnapshot,
  persistAmericanoNewRound,
  resetAmericanoDinamicoRemote,
} from "../lib/americanoDinamicoSync";
import { aplicarRatingAmericanoPartido } from "../lib/rivieraJugadores/aplicarRatingPartido";
import {
  parseAmericanoScore,
  type AmericanoEditScoreResult,
} from "../lib/americanoScoreEdit";

type AmericanoPhase = "registration" | "playing" | "finished";

function createEmptyStats() {
  return {
    pointsFor: 0,
    pointsAgainst: 0,
    gamesPlayed: 0,
    roundsOnBench: 0,
  };
}

/** Partido ya tenía marcador válido → corrección requiere force en la RPC. */
function matchAlreadyHasScore(match: {
  scoreA?: number;
  scoreB?: number;
}): boolean {
  return (
    typeof match.scoreA === "number" &&
    typeof match.scoreB === "number" &&
    Number.isFinite(match.scoreA) &&
    Number.isFinite(match.scoreB) &&
    match.scoreA >= 0 &&
    match.scoreB >= 0
  );
}

function findMatchInRounds(
  rounds: AmericanoRound[],
  matchId: string
): AmericanoMatch | undefined {
  for (const round of rounds) {
    const found = round.matches.find((m) => m.id === matchId);
    if (found) return found;
  }
  return undefined;
}

function rosterTemplateFromRef(
  baseRosterRef: MutableRefObject<AmericanoPlayer[]>,
  players: AmericanoPlayer[]
): AmericanoPlayer[] {
  if (baseRosterRef.current.length > 0) {
    return baseRosterRef.current.map((p) => ({
      id: p.id,
      name: p.name,
      stats: createEmptyStats(),
    }));
  }
  return players.map((p) => ({
    id: p.id,
    name: p.name,
    stats: createEmptyStats(),
  }));
}

function rebuildStateFromRounds(
  sourceRounds: AmericanoRound[],
  sourcePlayers: AmericanoPlayer[]
): { players: AmericanoPlayer[]; rounds: AmericanoRound[] } {
  const rebuiltPlayers = sourcePlayers.map((p) => ({
    ...p,
    stats: createEmptyStats(),
  }));
  const playerMap = new Map(rebuiltPlayers.map((p) => [p.id, p]));

  const rebuiltRounds: AmericanoRound[] = sourceRounds.map((round) => {
    const benchPlayers = round.benchPlayers
      .map((p) => playerMap.get(p.id))
      .filter((p): p is AmericanoPlayer => !!p);
    benchPlayers.forEach((p) => {
      p.stats.roundsOnBench += 1;
    });

    const matches = round.matches.map((match) => ({
      ...match,
      teamA: [
        playerMap.get(match.teamA[0].id)!,
        playerMap.get(match.teamA[1].id)!,
      ] as [AmericanoPlayer, AmericanoPlayer],
      teamB: [
        playerMap.get(match.teamB[0].id)!,
        playerMap.get(match.teamB[1].id)!,
      ] as [AmericanoPlayer, AmericanoPlayer],
    }));

    return {
      ...round,
      matches,
      benchPlayers,
    };
  });

  rebuiltRounds.forEach((round) => {
    round.matches.forEach((match) => {
      if (
        typeof match.scoreA === "number" &&
        typeof match.scoreB === "number" &&
        match.scoreA >= 0 &&
        match.scoreB >= 0
      ) {
        applyAmericanoResult(match, match.scoreA, match.scoreB);
      }
    });
  });

  return { players: rebuiltPlayers, rounds: rebuiltRounds };
}

export interface UseAmericanoDinamicoOptions {
  organizadorId?: string | null;
  /** Nombre visible en el historial Riviera (p. ej. nombre de la reta). */
  sessionLabel?: string;
}

export function useAmericanoDinamico(
  tournamentId?: string | null,
  options?: UseAmericanoDinamicoOptions
) {
  const resolvedTournamentId = resolveAmericanoTournamentId(tournamentId);
  const [players, setPlayers] = useState<AmericanoPlayer[]>([]);
  const [rounds, setRounds] = useState<AmericanoRound[]>([]);
  const [currentRoundIndex, setCurrentRoundIndex] = useState(0);
  const [phase, setPhase] = useState<AmericanoPhase>("registration");
  const [totalRounds, setTotalRounds] = useState(0);
  const [hydrating, setHydrating] = useState(() => Boolean(resolvedTournamentId));
  const [remoteSyncReady, setRemoteSyncReady] = useState(true);
  const [rankingCriterion, setRankingCriterion] =
    useState<AmericanoRankingCriterion>(DEFAULT_AMERICANO_RANKING_CRITERION);
  const [rankingCriterionPending, setRankingCriterionPending] = useState(false);
  const [rankingCriterionError, setRankingCriterionError] = useState<
    string | null
  >(null);
  const rankingCriterionRef = useRef<AmericanoRankingCriterion>(
    DEFAULT_AMERICANO_RANKING_CRITERION
  );
  /** Invalida lecturas iniciadas antes de un cambio hecho en este dispositivo. */
  const criterionEpochRef = useRef(0);
  const criterionSavingRef = useRef(false);

  const baseRosterRef = useRef<AmericanoPlayer[]>([]);
  const totalRoundsRef = useRef(0);
  const courtsRef = useRef(1);
  const roundsRef = useRef(rounds);
  const currentRoundIndexRef = useRef(currentRoundIndex);
  const playersRef = useRef(players);
  const sesionIdRef = useRef<string>(
    resolvedTournamentId ??
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `americano-${Date.now()}`)
  );
  const participacionSyncedRef = useRef(false);
  const participacionSyncInFlightRef = useRef(false);
  const [participacionSyncError, setParticipacionSyncError] = useState<string | null>(
    null
  );

  /**
   * FC-01 (Fase C1): avanzar de ronda (iniciar el torneo o generar la
   * siguiente) ahora requiere confirmación del servidor antes de reflejarse
   * en la UI — evita la falsa sensación de "guardado" que causaba el bug
   * original (rounds nunca llegaba a la base). Mientras `roundSyncPending`
   * es true, la UI debe deshabilitar el botón de avance; si
   * `roundSyncError` no es null, debe mostrarlo y permitir reintentar (la
   * operación es idempotente, reintentar es seguro).
   */
  const [roundSyncPending, setRoundSyncPending] = useState(false);
  const [roundSyncError, setRoundSyncError] = useState<string | null>(null);

  const runParticipacionSync = useCallback(async () => {
    if (!options?.organizadorId || playersRef.current.length === 0) return;
    if (participacionSyncedRef.current || participacionSyncInFlightRef.current) {
      return;
    }

    participacionSyncInFlightRef.current = true;
    setParticipacionSyncError(null);

    const label = options.sessionLabel?.trim() || "Sesión";
    try {
      const { finalizeCareerEvent } = await import(
        "../lib/rivieraJugadores/careerEventPipeline"
      );
      const result = await finalizeCareerEvent({
        kind: "americano",
        organizadorId: options.organizadorId,
        sesionId: sesionIdRef.current,
        nombre: label,
        roster: playersRef.current,
        rounds: roundsRef.current,
        // Perf batch-1 (2026-08-08): mismo patrón ya probado en Reta.
        options: { telemetry: true, identityCache: true },
      });

      if (result.ok) {
        participacionSyncedRef.current = true;
        setParticipacionSyncError(null);
      } else {
        const detail =
          result.failures.map((f) => f.message).join("; ") ||
          "No se pudo registrar el historial del americano.";
        console.error(
          "[riviera-jugadores] sync tras finalizar americano incompleto:",
          result
        );
        setParticipacionSyncError(detail);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Error al registrar el historial.";
      console.error("[riviera-jugadores] sync tras finalizar americano:", err);
      setParticipacionSyncError(message);
    } finally {
      participacionSyncInFlightRef.current = false;
    }
  }, [options?.organizadorId, options?.sessionLabel]);

  const retryParticipacionSync = useCallback(() => {
    participacionSyncedRef.current = false;
    void runParticipacionSync();
  }, [runParticipacionSync]);

  useEffect(() => {
    participacionSyncedRef.current = false;
    setParticipacionSyncError(null);
    setHydrating(Boolean(resolvedTournamentId));
    setRemoteSyncReady(true);
  }, [resolvedTournamentId]);

  const adoptRankingCriterion = useCallback(
    (value: unknown) => {
      const next = normalizeAmericanoRankingCriterion(value);
      if (next === rankingCriterionRef.current) return;
      rankingCriterionRef.current = next;
      setRankingCriterion(next);
      if (resolvedTournamentId) {
        cacheAmericanoRankingCriterion(resolvedTournamentId, next);
      }
    },
    [resolvedTournamentId]
  );

  /** Recoge cambios de criterio hechos desde otro dispositivo. */
  const syncRankingCriterionFromServer = useCallback(
    (snap: AmericanoDinamicoSnapshotV1 | null | undefined, epoch: number) => {
      if (!snap || criterionSavingRef.current) return;
      if (epoch !== criterionEpochRef.current) return;
      adoptRankingCriterion(snap.rankingCriterion);
    },
    [adoptRankingCriterion]
  );

  const refreshRankingCriterion = useCallback(async () => {
    if (!resolvedTournamentId) return;
    const epoch = criterionEpochRef.current;
    try {
      const remote = await fetchAmericanoDinamicoSnapshotRemote(
        resolvedTournamentId
      );
      syncRankingCriterionFromServer(remote, epoch);
    } catch (e) {
      console.warn("[americano-live] refreshRankingCriterion:", e);
    }
  }, [resolvedTournamentId, syncRankingCriterionFromServer]);

  const applySnapshot = useCallback(
    (snap: AmericanoDinamicoSnapshotV1) => {
      const criterion = normalizeAmericanoRankingCriterion(
        snap.rankingCriterion
      );
      rankingCriterionRef.current = criterion;
      setRankingCriterion(criterion);
      applyAmericanoSnapshotToState(
        snap,
        { setPlayers, setRounds, setCurrentRoundIndex, setPhase },
        { baseRosterRef, totalRoundsRef, courtsRef }
      );
      setTotalRounds(totalRoundsRef.current);
    },
    []
  );

  /** Caché local inmediata (mismo dispositivo). */
  useLayoutEffect(() => {
    rankingCriterionRef.current = DEFAULT_AMERICANO_RANKING_CRITERION;
    setRankingCriterion(DEFAULT_AMERICANO_RANKING_CRITERION);
    setRankingCriterionError(null);
    if (!resolvedTournamentId) return;
    const snap = loadAmericanoDinamicoSnapshot(resolvedTournamentId);
    if (!snap) return;
    applySnapshot(snap);
  }, [resolvedTournamentId, applySnapshot]);

  /** Supabase: fuente de verdad entre dispositivos. */
  useEffect(() => {
    if (!resolvedTournamentId) {
      setHydrating(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const { snapshot, remoteAvailable } =
          await loadAmericanoDinamicoSnapshotMerged(resolvedTournamentId);
        if (cancelled) return;
        if (snapshot) {
          applySnapshot(snapshot);
        }
        if (!remoteAvailable) {
          setRemoteSyncReady(false);
        }
      } catch (e) {
        console.warn("Americano: no se pudo sincronizar desde Supabase.", e);
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resolvedTournamentId, applySnapshot]);

  useEffect(() => {
    if (!resolvedTournamentId || phase === "finished") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshRankingCriterion();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [resolvedTournamentId, phase, refreshRankingCriterion]);

  useEffect(() => {
    roundsRef.current = rounds;
  }, [rounds]);
  useEffect(() => {
    currentRoundIndexRef.current = currentRoundIndex;
  }, [currentRoundIndex]);
  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  const removePlayer = (id: string) => {
    if (phase !== "registration") return;
    setPlayers((prev) => prev.filter((p) => p.id !== id));
  };

  const toggleExistingPlayer = (player: { id: string; name: string }) => {
    if (phase !== "registration") return;
    setPlayers((prev) => {
      const exists = prev.some((p) => p.id === player.id);
      if (exists) return prev.filter((p) => p.id !== player.id);
      return [
        ...prev,
        { id: player.id, name: player.name, stats: createEmptyStats() },
      ];
    });
  };

  /** Sync roster from ModernPlayerManager multi-select (preserves stats). */
  const syncRegistrationPlayers = (
    next: ReadonlyArray<{ id: string; name: string }>
  ) => {
    if (phase !== "registration") return;
    setPlayers((prev) => {
      const prevById = new Map(prev.map((p) => [p.id, p]));
      const seenIds = new Set<string>();
      const result: AmericanoPlayer[] = [];
      for (const p of next) {
        if (!p.id || seenIds.has(p.id)) continue;
        seenIds.add(p.id);
        result.push(
          prevById.get(p.id) ?? {
            id: p.id,
            name: p.name,
            stats: createEmptyStats(),
          }
        );
      }
      return result;
    });
  };

  const startTournament = useCallback(
    async (totalRounds: number, courts: number = 1): Promise<boolean> => {
      // Deduplicar jugadores antes de iniciar para proteger el generador de rondas
      const uniquePlayersMap = new Map<string, AmericanoPlayer>();
      for (const p of players) {
        if (p.id && !uniquePlayersMap.has(p.id)) {
          uniquePlayersMap.set(p.id, p);
        }
      }
      const uniquePlayers = Array.from(uniquePlayersMap.values());
      if (uniquePlayers.length < 4 || totalRounds < 1) return false;
      const safeCourts = Math.max(1, Math.floor(courts) || 1);

      const seededPlayers = uniquePlayers.map((p) => ({
        ...p,
        stats: createEmptyStats(),
      }));
      const seededBaseRoster = seededPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        stats: createEmptyStats(),
      }));

      const { partnerMatrix, rivalMatrix } = buildMatricesFromScoredRounds(
        seededPlayers,
        []
      );
      const r1 = generateAmericanoRound({
        allPlayers: seededPlayers,
        roundNumber: 1,
        totalRounds,
        courts: safeCourts,
        partnerMatrix,
        rivalMatrix,
        lastBenchPlayerIds: new Set(),
        priorRounds: [],
        scoredRounds: [],
      });

      const commit = (round: AmericanoRound) => {
        totalRoundsRef.current = totalRounds;
        courtsRef.current = safeCourts;
        baseRosterRef.current = seededBaseRoster;
        participacionSyncedRef.current = false;
        sesionIdRef.current =
          resolvedTournamentId ??
          (typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `americano-${Date.now()}`);
        setTotalRounds(totalRounds);
        setPlayers(seededPlayers);
        setRounds([round]);
        setCurrentRoundIndex(0);
        setPhase("playing");
      };

      if (!resolvedTournamentId) {
        // Sin id de torneo persistible (uso local-only, fuera del flujo
        // normal de la app) — no hay servidor al que empujar la ronda.
        commit(r1);
        return true;
      }

      if (criterionSavingRef.current) return false;
      setRoundSyncPending(true);
      setRoundSyncError(null);
      try {
        const result = await persistAmericanoNewRound({
          tournamentId: resolvedTournamentId,
          roundNumber: 1,
          round: buildAmericanoSnapshotRound(r1),
          ranking: [],
          phase: "playing",
          totalRounds,
          roster: seededBaseRoster.map((p) => ({ id: p.id, name: p.name })),
        });

        if (result.status === "created") {
          commit(r1);
          void refreshRankingCriterion();
          return true;
        }
        if (result.status === "exists") {
          // Otra pestaña/dispositivo ya inició este torneo — adoptamos la
          // ronda 1 autoritativa del servidor en vez de la generada aquí
          // (mismo principio que reconcileMatchScore para marcadores).
          commit(result.round as unknown as AmericanoRound);
          void refreshRankingCriterion();
          return true;
        }
        setRoundSyncError(
          "No se pudo iniciar el torneo. Verifica tu conexión e intenta de nuevo."
        );
        return false;
      } catch (e) {
        console.warn("[americano-live] startTournament:", e);
        setRoundSyncError(
          "No se pudo iniciar el torneo. Verifica tu conexión e intenta de nuevo."
        );
        return false;
      } finally {
        setRoundSyncPending(false);
      }
    },
    [players, resolvedTournamentId, refreshRankingCriterion]
  );

  const persistRebuiltState = useCallback((nextRounds: AmericanoRound[]) => {
    const template = rosterTemplateFromRef(baseRosterRef, playersRef.current);
    const rebuilt = rebuildStateFromRounds(nextRounds, template);
    setRounds(rebuilt.rounds);
    setPlayers(rebuilt.players);
  }, []);

  /**
   * Reconcilia el estado local con el resultado REAL del servidor cuando
   * apply_americano_live_match_score() devuelve conflicto (BLK-02) — evita
   * que el intento rechazado del usuario quede divergiendo en silencio del
   * valor ya guardado por otro dispositivo.
   */
  const reconcileMatchScore = useCallback(
    (matchId: string, scoreA: number, scoreB: number) => {
      const prevRounds = roundsRef.current;
      const nextRounds = prevRounds.map((round) => ({
        ...round,
        matches: round.matches.map((match) =>
          match.id === matchId ? { ...match, scoreA, scoreB } : match
        ),
      }));
      persistRebuiltState(nextRounds);
    },
    [persistRebuiltState]
  );

  const commitRoundScores = useCallback(
    (scores: { matchId: string; scoreA: number; scoreB: number }[]) => {
      if (phase !== "playing") return;
      const map = new Map(scores.map((s) => [s.matchId, s]));
      const idx = currentRoundIndexRef.current;
      const prevRounds = roundsRef.current;
      const nextRounds = prevRounds.map((round, roundIdx) => {
        if (roundIdx !== idx) return round;
        return {
          ...round,
          matches: round.matches.map((match) => {
            const s = map.get(match.id);
            return s
              ? { ...match, scoreA: s.scoreA, scoreB: s.scoreB }
              : match;
          }),
        };
      });
      persistRebuiltState(nextRounds);

      if (options?.organizadorId) {
        const round = nextRounds[idx];
        for (const m of round?.matches ?? []) {
          void aplicarRatingAmericanoPartido(options.organizadorId, m).catch(
            (e) => console.warn("[rating] americano:", e)
          );
        }
      }

      // Guardado atómico server-side por partido (BLK-02): dos dispositivos
      // guardando partidos distintos nunca se pisan entre sí. Si el servidor
      // reporta conflicto (mismo partido ya guardado con otro resultado por
      // otro dispositivo), se reconcilia el estado local con el valor real
      // del servidor en vez de dejarlo divergir en silencio.
      if (resolvedTournamentId) {
        for (const s of scores) {
          const previous = findMatchInRounds(prevRounds, s.matchId);
          const force = previous ? matchAlreadyHasScore(previous) : false;
          const epoch = criterionEpochRef.current;
          void persistAmericanoDinamicoMatchScore({
            tournamentId: resolvedTournamentId,
            matchId: s.matchId,
            scoreA: s.scoreA,
            scoreB: s.scoreB,
            force,
          })
            .then((result) => {
              if (result.status === "ok") {
                syncRankingCriterionFromServer(result.snapshot, epoch);
              } else if (result.status === "conflict") {
                console.warn(
                  "[americano-live] conflicto en partido, reconciliando con el servidor:",
                  s.matchId
                );
                reconcileMatchScore(s.matchId, result.scoreA, result.scoreB);
              }
            })
            .catch((e) => console.warn("[americano-live] commitRoundScores:", e));
        }
      }
    },
    [
      phase,
      persistRebuiltState,
      options?.organizadorId,
      resolvedTournamentId,
      reconcileMatchScore,
      syncRankingCriterionFromServer,
    ]
  );

  const submitScore = useCallback(
    (matchId: string, scoreA: number, scoreB: number) => {
      if (phase !== "playing") return;
      const idx = currentRoundIndexRef.current;
      const prevRounds = roundsRef.current;
      const nextRounds = prevRounds.map((round, roundIdx) => {
        if (roundIdx !== idx) return round;
        return {
          ...round,
          matches: round.matches.map((match) =>
            match.id === matchId ? { ...match, scoreA, scoreB } : match
          ),
        };
      });
      persistRebuiltState(nextRounds);

      if (options?.organizadorId) {
        const round = nextRounds[idx];
        const m = round?.matches.find((match) => match.id === matchId);
        if (m) {
          void aplicarRatingAmericanoPartido(options.organizadorId, m).catch(
            (e) => console.warn("[rating] americano:", e)
          );
        }
      }

      // Guardado atómico server-side por partido (BLK-02). Igual que en
      // commitRoundScores: si hay conflicto, reconcilia con el servidor.
      if (resolvedTournamentId) {
        const previous = findMatchInRounds(prevRounds, matchId);
        const force = previous ? matchAlreadyHasScore(previous) : false;
        const epoch = criterionEpochRef.current;
        void persistAmericanoDinamicoMatchScore({
          tournamentId: resolvedTournamentId,
          matchId,
          scoreA,
          scoreB,
          force,
        })
          .then((result) => {
            if (result.status === "ok") {
              syncRankingCriterionFromServer(result.snapshot, epoch);
            } else if (result.status === "conflict") {
              console.warn(
                "[americano-live] conflicto en partido, reconciliando con el servidor:",
                matchId
              );
              reconcileMatchScore(matchId, result.scoreA, result.scoreB);
            }
          })
          .catch((e) => console.warn("[americano-live] submitScore:", e));
      }
    },
    [
      phase,
      persistRebuiltState,
      options?.organizadorId,
      resolvedTournamentId,
      reconcileMatchScore,
      syncRankingCriterionFromServer,
    ]
  );

  const editScore = useCallback(
    async (
      roundIndex: number,
      matchId: string,
      rawScoreA: number,
      rawScoreB: number
    ): Promise<AmericanoEditScoreResult> => {
      const scoreA = parseAmericanoScore(rawScoreA);
      const scoreB = parseAmericanoScore(rawScoreB);
      if (scoreA == null || scoreB == null) {
        return {
          ok: false,
          error: "El marcador debe ser un número entero, finito y no negativo.",
        };
      }

      const prevRounds = roundsRef.current;
      const previous = findMatchInRounds(prevRounds, matchId);
      if (!previous || !prevRounds[roundIndex]) {
        return { ok: false, error: "No se encontró el partido." };
      }

      const hadScore = matchAlreadyHasScore(previous);
      const nextRounds = prevRounds.map((round, idx) => {
        if (idx !== roundIndex) return round;
        return {
          ...round,
          matches: round.matches.map((match) => {
            if (match.id !== matchId) return match;
            return {
              ...match,
              scoreA,
              scoreB,
              scoreRevision: hadScore
                ? {
                    previousScoreA: previous.scoreA as number,
                    previousScoreB: previous.scoreB as number,
                    editedAt: new Date().toISOString(),
                  }
                : match.scoreRevision,
            };
          }),
        };
      });

      // Sin torneo persistible no hay servidor que confirmar. El estado local
      // se reconstruye desde las rondas (no se acumula sobre el ranking previo).
      if (!resolvedTournamentId) {
        persistRebuiltState(nextRounds);
        return { ok: true };
      }

      try {
        const epoch = criterionEpochRef.current;
        const result = await persistAmericanoDinamicoMatchScore({
          tournamentId: resolvedTournamentId,
          matchId,
          scoreA,
          scoreB,
          // Corrección: force solo si ya había marcador. El RPC es idempotente
          // si el marcador coincide y rechaza un valor distinto sin force.
          force: hadScore,
        });

        if (result.status === "conflict") {
          const restored = roundsRef.current.map((round) => ({
            ...round,
            matches: round.matches.map((match) =>
              match.id === matchId
                ? {
                    ...match,
                    scoreA: result.scoreA,
                    scoreB: result.scoreB,
                    scoreRevision: undefined,
                  }
                : match
            ),
          }));
          persistRebuiltState(restored);
          return {
            ok: false,
            conflict: true,
            error:
              "Otro dispositivo guardó un marcador distinto. Se restauró el valor confirmado.",
          };
        }

        if (result.status !== "ok") {
          return {
            ok: false,
            error:
              result.status === "invalid"
                ? "El servidor rechazó el marcador."
                : result.status === "not_found"
                  ? "No se encontró el partido en el servidor."
                  : result.message || "No se pudo guardar la corrección.",
          };
        }

        syncRankingCriterionFromServer(result.snapshot, epoch);

        // Solo después de la confirmación del servidor. rebuildStateFromRounds
        // pone las estadísticas en cero y vuelve a aplicar cada marcador vigente.
        persistRebuiltState(nextRounds);

        // El RPC de rating compara el resultado registrado y, si cambió,
        // revierte y reaplica ese partido. No se vuelve a cerrar la carrera:
        // finalizeCareerEvent corre una sola vez al finalizar y repetirlo
        // acreditaría participaciones otra vez.
        if (options?.organizadorId) {
          const corrected = nextRounds[roundIndex]?.matches.find(
            (match) => match.id === matchId
          );
          if (corrected) {
            void aplicarRatingAmericanoPartido(
              options.organizadorId,
              corrected
            ).catch((e) => console.warn("[rating] americano edit:", e));
          }
        }

        return { ok: true };
      } catch (e) {
        console.warn("[americano-live] editScore:", e);
        return { ok: false, error: "No se pudo guardar la corrección." };
      }
    },
    [persistRebuiltState, resolvedTournamentId, options?.organizadorId, syncRankingCriterionFromServer]
  );

  const nextRound = useCallback(async (): Promise<boolean> => {
    if (phase !== "playing" || criterionSavingRef.current) return false;
    const prevRounds = roundsRef.current;
    const idx = currentRoundIndexRef.current;
    const cur = prevRounds[idx];
    if (!cur) return false;

    const allScores = cur.matches.every(
      (m) =>
        typeof m.scoreA === "number" &&
        typeof m.scoreB === "number" &&
        !Number.isNaN(m.scoreA) &&
        !Number.isNaN(m.scoreB) &&
        m.scoreA >= 0 &&
        m.scoreB >= 0
    );
    if (!allScores) return false;

    const total = totalRoundsRef.current;
    if (idx + 1 >= total) {
      const template = rosterTemplateFromRef(baseRosterRef, playersRef.current);
      const rebuilt = rebuildStateFromRounds(prevRounds, template);

      if (!resolvedTournamentId) {
        setPlayers(rebuilt.players);
        setRounds(rebuilt.rounds);
        setPhase("finished");
        return true;
      }

      setRoundSyncPending(true);
      setRoundSyncError(null);
      try {
        // Sella la última ronda en el servidor antes de marcar finished:
        // re-envía cada marcador (idempotente) y luego el blob completo para
        // que la vista pública no pierda los puntos del cierre.
        for (const match of cur.matches) {
          if (
            typeof match.scoreA !== "number" ||
            typeof match.scoreB !== "number"
          ) {
            continue;
          }
          const epoch = criterionEpochRef.current;
          const result = await persistAmericanoDinamicoMatchScore({
            tournamentId: resolvedTournamentId,
            matchId: match.id,
            scoreA: match.scoreA,
            scoreB: match.scoreB,
            force: false,
          });
          if (result.status === "ok") {
            syncRankingCriterionFromServer(result.snapshot, epoch);
          } else if (result.status === "conflict") {
            reconcileMatchScore(match.id, result.scoreA, result.scoreB);
            await refreshRankingCriterion();
          } else {
            console.warn(
              "[americano-live] flush final match score:",
              match.id,
              result
            );
          }
        }

        const roster = template.map((p) => ({ id: p.id, name: p.name }));
        const sealedRounds = roundsRef.current;
        const sealedRebuilt = rebuildStateFromRounds(sealedRounds, template);
        const sealedCriterion = rankingCriterionRef.current;
        const sealedRanking = computeAmericanoLiveRanking(
          template,
          sealedRebuilt.rounds,
          sealedCriterion
        );
        const ok = await persistAmericanoDinamicoSnapshot(
          resolvedTournamentId,
          {
            version: 1,
            savedAt: new Date().toISOString(),
            tournamentPhase: "finished",
            totalRounds: total,
            plannedCourts:
              courtsRef.current > 1 ? courtsRef.current : undefined,
            roster,
            rankingCriterion: sealedCriterion,
            ranking: sealedRanking.map((p) => ({
              id: p.id,
              name: p.name,
              stats: { ...p.stats },
            })),
            rounds: sealedRebuilt.rounds.map(buildAmericanoSnapshotRound),
          }
        );
        if (!ok) {
          setRoundSyncError(
            "No se pudo publicar el cierre del americano. Verifica tu conexión e intenta de nuevo."
          );
          return false;
        }

        setPlayers(sealedRebuilt.players);
        setRounds(sealedRebuilt.rounds);
        setPhase("finished");
        return true;
      } catch (e) {
        console.warn("[americano-live] finalize last round:", e);
        setRoundSyncError(
          "No se pudo publicar el cierre del americano. Verifica tu conexión e intenta de nuevo."
        );
        return false;
      } finally {
        setRoundSyncPending(false);
      }
    }

    const template = rosterTemplateFromRef(baseRosterRef, playersRef.current);
    const rebuilt = rebuildStateFromRounds(prevRounds, template);
    const scoredRounds = filterScoredAmericanoRounds(rebuilt.rounds);
    const { partnerMatrix, rivalMatrix } = buildMatricesFromScoredRounds(
      rebuilt.players,
      scoredRounds
    );

    const lastBenchIds = new Set(
      prevRounds[idx].benchPlayers.map((p) => p.id)
    );

    const nextRoundNumber = idx + 2;
    const newRound = generateAmericanoRound({
      allPlayers: rebuilt.players,
      roundNumber: nextRoundNumber,
      totalRounds: total,
      courts: courtsRef.current,
      partnerMatrix,
      rivalMatrix,
      lastBenchPlayerIds: lastBenchIds,
      priorRounds: rebuilt.rounds,
      scoredRounds,
    });

    const commit = (round: AmericanoRound) => {
      setPlayers(rebuilt.players);
      setRounds([...rebuilt.rounds, round]);
      setCurrentRoundIndex(idx + 1);
    };

    if (!resolvedTournamentId) {
      commit(newRound);
      return true;
    }

    setRoundSyncPending(true);
    setRoundSyncError(null);
    try {
      const result = await persistAmericanoNewRound({
        tournamentId: resolvedTournamentId,
        roundNumber: nextRoundNumber,
        round: buildAmericanoSnapshotRound(newRound),
        ranking: rebuilt.players.map((p) => ({
          id: p.id,
          name: p.name,
          stats: p.stats,
        })),
        phase: "playing",
        totalRounds: total,
      });

      if (result.status === "created") {
        commit(newRound);
        void refreshRankingCriterion();
        return true;
      }
      if (result.status === "exists") {
        // Otra pestaña ya generó esta ronda -- adoptamos la del servidor en
        // vez de la generada aquí, para no divergir del bracket real.
        commit(result.round as unknown as AmericanoRound);
        void refreshRankingCriterion();
        return true;
      }
      setRoundSyncError(
        "No se pudo guardar la siguiente ronda. Verifica tu conexión e intenta de nuevo."
      );
      return false;
    } catch (e) {
      console.warn("[americano-live] nextRound:", e);
      setRoundSyncError(
        "No se pudo guardar la siguiente ronda. Verifica tu conexión e intenta de nuevo."
      );
      return false;
    } finally {
      setRoundSyncPending(false);
    }
  }, [
    phase,
    resolvedTournamentId,
    reconcileMatchScore,
    refreshRankingCriterion,
    syncRankingCriterionFromServer,
  ]);

  /**
   * Regenera la ronda actual si aún no tiene marcadores (corrige banca /
   * emparejamientos sin borrar rondas ya jugadas).
   */
  const regenerateCurrentRound = useCallback(async (): Promise<boolean> => {
    if (phase !== "playing") return false;
    const idx = currentRoundIndexRef.current;
    const cur = roundsRef.current[idx];
    if (!cur) return false;

    const hasAnyScore = cur.matches.some(
      (m) =>
        (typeof m.scoreA === "number" && !Number.isNaN(m.scoreA)) ||
        (typeof m.scoreB === "number" && !Number.isNaN(m.scoreB))
    );
    if (hasAnyScore) return false;

    const template = rosterTemplateFromRef(baseRosterRef, playersRef.current);
    const priorRounds = roundsRef.current.slice(0, idx);
    const rebuilt = rebuildStateFromRounds(priorRounds, template);
    const scoredRounds = filterScoredAmericanoRounds(rebuilt.rounds);
    const { partnerMatrix, rivalMatrix } = buildMatricesFromScoredRounds(
      rebuilt.players,
      scoredRounds
    );
    const lastBenchIds =
      idx > 0
        ? new Set(priorRounds[idx - 1]!.benchPlayers.map((p) => p.id))
        : new Set<string>();

    const regenerated = generateAmericanoRound({
      allPlayers: rebuilt.players,
      roundNumber: cur.roundNumber,
      totalRounds: totalRoundsRef.current,
      courts: courtsRef.current,
      partnerMatrix,
      rivalMatrix,
      lastBenchPlayerIds: lastBenchIds,
      priorRounds: rebuilt.rounds,
      scoredRounds,
    });

    const nextRounds = [...rebuilt.rounds, regenerated];
    setPlayers(rebuilt.players);
    setRounds(nextRounds);

    if (!resolvedTournamentId) return true;

    setRoundSyncPending(true);
    setRoundSyncError(null);
    try {
      const roster = template.map((p) => ({ id: p.id, name: p.name }));
      const ok = await persistAmericanoDinamicoSnapshot(resolvedTournamentId, {
        version: 1,
        savedAt: new Date().toISOString(),
        tournamentPhase: "playing",
        totalRounds: totalRoundsRef.current,
        plannedCourts: courtsRef.current,
        roster,
        ranking: rebuilt.players.map((p) => ({
          id: p.id,
          name: p.name,
          stats: { ...p.stats },
        })),
        rounds: nextRounds.map(buildAmericanoSnapshotRound),
      });
      if (!ok) {
        setRoundSyncError(
          "No se pudo guardar el nuevo emparejamiento. Verifica tu conexión."
        );
        return false;
      }
      return true;
    } catch (e) {
      console.warn("[americano-live] regenerateCurrentRound:", e);
      setRoundSyncError(
        "No se pudo guardar el nuevo emparejamiento. Verifica tu conexión."
      );
      return false;
    } finally {
      setRoundSyncPending(false);
    }
  }, [phase, resolvedTournamentId]);

  /**
   * Mete a un jugador del banquillo como pareja de otro en la ronda actual
   * (solo si aún no hay marcadores). El compañero anterior pasa a descansar.
   */
  const seatBenchWithPartner = useCallback(
    async (benchPlayerId: string, stayPlayerId: string): Promise<boolean> => {
      if (phase !== "playing") return false;
      const idx = currentRoundIndexRef.current;
      const cur = roundsRef.current[idx];
      if (!cur) return false;

      const hasAnyScore = cur.matches.some(
        (m) =>
          (typeof m.scoreA === "number" && !Number.isNaN(m.scoreA)) ||
          (typeof m.scoreB === "number" && !Number.isNaN(m.scoreB))
      );
      if (hasAnyScore) return false;

      let patched: AmericanoRound;
      try {
        patched = seatBenchPlayerWithPartner(cur, benchPlayerId, stayPlayerId);
      } catch (e) {
        console.warn("[americano-live] seatBenchWithPartner:", e);
        return false;
      }

      const priorRounds = roundsRef.current.slice(0, idx);
      const nextRounds = [...priorRounds, patched];
      const template = rosterTemplateFromRef(baseRosterRef, playersRef.current);
      const rebuilt = rebuildStateFromRounds(nextRounds, template);
      setPlayers(rebuilt.players);
      setRounds(rebuilt.rounds);

      if (!resolvedTournamentId) return true;

      setRoundSyncPending(true);
      setRoundSyncError(null);
      try {
        const roster = template.map((p) => ({ id: p.id, name: p.name }));
        const ok = await persistAmericanoDinamicoSnapshot(resolvedTournamentId, {
          version: 1,
          savedAt: new Date().toISOString(),
          tournamentPhase: "playing",
          totalRounds: totalRoundsRef.current,
          plannedCourts: courtsRef.current,
          roster,
          ranking: rebuilt.players.map((p) => ({
            id: p.id,
            name: p.name,
            stats: { ...p.stats },
          })),
          rounds: rebuilt.rounds.map(buildAmericanoSnapshotRound),
        });
        if (!ok) {
          setRoundSyncError(
            "No se pudo guardar el cambio de pareja. Verifica tu conexión."
          );
          return false;
        }
        return true;
      } catch (e) {
        console.warn("[americano-live] seatBenchWithPartner persist:", e);
        setRoundSyncError(
          "No se pudo guardar el cambio de pareja. Verifica tu conexión."
        );
        return false;
      } finally {
        setRoundSyncPending(false);
      }
    },
    [phase, resolvedTournamentId]
  );

  /**
   * Reiniciar el americano a fase registro: borra rondas/marcadores, CONSERVA
   * el roster inscrito. SOLO permitido mientras NO ha finalizado (participaciones
   * /ROMC se escriben al finalizar). NO toca la tabla `tournaments`
   * (is_started/is_finished los ajusta el componente de pantalla).
   */
  const resetTournament = useCallback(async (): Promise<boolean> => {
    if (phase === "finished") return false;

    const preservedPlayers = rosterTemplateFromRef(
      baseRosterRef,
      playersRef.current
    ).map((p) => ({
      id: p.id,
      name: p.name,
      stats: createEmptyStats(),
    }));
    const plannedCourts =
      courtsRef.current > 1 ? courtsRef.current : undefined;

    setPlayers(preservedPlayers);
    setRounds([]);
    setCurrentRoundIndex(0);
    setPhase("registration");
    setTotalRounds(0);
    baseRosterRef.current = [];
    totalRoundsRef.current = 0;
    courtsRef.current = 1;
    roundsRef.current = [];
    playersRef.current = preservedPlayers;
    participacionSyncedRef.current = false;
    setParticipacionSyncError(null);
    setRoundSyncPending(false);
    setRoundSyncError(null);

    if (!resolvedTournamentId) return true;
    try {
      await resetAmericanoDinamicoRemote(resolvedTournamentId, {
        roster: preservedPlayers.map((p) => ({ id: p.id, name: p.name })),
        plannedCourts,
      });
    } catch (e) {
      console.warn("[americano-live] no se pudo reiniciar el snapshot remoto:", e);
    }
    return true;
  }, [phase, resolvedTournamentId]);

  const updateTotalRounds = useCallback(
    (next: number) => {
      if (phase !== "playing") return;
      const minRounds = Math.max(1, roundsRef.current.length);
      const safe = Math.min(
        99,
        Math.max(minRounds, Math.floor(Number(next)) || minRounds)
      );
      if (safe === totalRoundsRef.current) return;
      totalRoundsRef.current = safe;
      setTotalRounds(safe);
    },
    [phase]
  );

  /** Cambia el criterio solo tras confirmación del servidor. */
  const updateRankingCriterion = useCallback(
    async (next: AmericanoRankingCriterion): Promise<boolean> => {
      if (phase === "finished" || criterionSavingRef.current) return false;
      if (roundSyncPending) return false;
      setRankingCriterionError(null);
      if (next === rankingCriterionRef.current) return true;
      if (!resolvedTournamentId) {
        adoptRankingCriterion(next);
        return true;
      }

      criterionSavingRef.current = true;
      criterionEpochRef.current += 1;
      setRankingCriterionPending(true);
      try {
        const result = await persistAmericanoRankingCriterion(
          resolvedTournamentId,
          next
        );
        if (result.status === "error") {
          setRankingCriterionError(result.message);
          return false;
        }
        adoptRankingCriterion(result.criterion);
        if (result.status === "locked") {
          setRankingCriterionError(
            "Este americano ya finalizó; el criterio de ganador quedó fijo."
          );
          return false;
        }
        return true;
      } finally {
        criterionSavingRef.current = false;
        criterionEpochRef.current += 1;
        setRankingCriterionPending(false);
      }
    },
    [phase, roundSyncPending, resolvedTournamentId, adoptRankingCriterion]
  );

  const applyFichaNames = useCallback(
    (namesById: Record<string, string | null | undefined>) => {
      const applied = applyLiveNamesToAmericano(
        playersRef.current,
        roundsRef.current,
        namesById
      );
      let rosterChanged = false;
      if (baseRosterRef.current.length > 0) {
        const nextRoster = baseRosterRef.current.map((player) => {
          const live = namesById[player.id]?.trim();
          if (!live || live === player.name) return player;
          rosterChanged = true;
          return { ...player, name: live };
        });
        if (rosterChanged) baseRosterRef.current = nextRoster;
      }
      if (!applied.changed && !rosterChanged) return;
      setPlayers(applied.changed ? applied.players : playersRef.current.map((p) => ({ ...p })));
      if (applied.changed) setRounds(applied.rounds);
    },
    []
  );

  const ranking = useMemo(() => {
    if (phase === "registration") return [];
    const roster = rosterTemplateFromRef(baseRosterRef, players);
    if (roster.length === 0) return [];
    return computeAmericanoLiveRanking(roster, rounds, rankingCriterion);
  }, [phase, rounds, players, rankingCriterion]);

  const rosterForUi = useMemo(
    () => rosterTemplateFromRef(baseRosterRef, players),
    [players]
  );

  const currentRound = useMemo(
    () => (phase === "playing" ? rounds[currentRoundIndex] ?? null : null),
    [phase, rounds, currentRoundIndex]
  );

  useEffect(() => {
    if (phase !== "finished") return;
    void runParticipacionSync();
  }, [phase, options?.organizadorId, players.length, runParticipacionSync]);

  return {
    players,
    rounds,
    currentRoundIndex,
    phase,
    totalRounds,
    hydrating,
    remoteSyncReady,
    participacionSyncError,
    retryParticipacionSync,
    roundSyncPending,
    roundSyncError,
    removePlayer,
    toggleExistingPlayer,
    syncRegistrationPlayers,
    startTournament,
    commitRoundScores,
    submitScore,
    editScore,
    nextRound,
    regenerateCurrentRound,
    seatBenchWithPartner,
    resetTournament,
    updateTotalRounds,
    rankingCriterion,
    rankingCriterionPending,
    rankingCriterionError,
    updateRankingCriterion,
    ranking,
    rosterForUi,
    applyFichaNames,
    currentRound,
  };
}
