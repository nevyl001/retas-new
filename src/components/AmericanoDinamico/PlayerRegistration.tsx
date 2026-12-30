import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useClubModeEyebrow,
} from "../../club-experience";
import type { AmericanoPlayer } from "../../lib/db/types";
import { computeAmericanoLayoutMetrics } from "../../lib/americanoGenerator";
import {
  updateTournament,
  type Player,
  type Tournament,
} from "../../lib/database";
import {
  buildRegistrationPrepSnapshot,
  readRegistrationPlannedCourts,
  readRegistrationPlannedRounds,
} from "../../lib/americanoDinamicoStorage";
import {
  loadAmericanoDinamicoSnapshotMerged,
  persistAmericanoDinamicoSnapshot,
} from "../../lib/americanoDinamicoSync";
import {
  buildRosterFromConvocatoriaEntries,
  dedupeAmericanoRoster,
  mergeConvocatoriaIntoRoster,
  sameConvocatoriaRoster,
} from "../../lib/retaAbierta/convocatoriaRosterSync";
import {
  fetchOpenGameRegistrationConfig,
  listOpenGameRegistrationEntries,
} from "../../lib/retaAbierta/retaAbiertaService";
import { useRetaAbiertaRealtime } from "../../lib/retaAbierta/useRetaAbiertaRealtime";
import type { ConvocatoriaLiveSnapshot } from "../reta-abierta/ConvocatoriaWhatsAppPanel";
import { RetaAbiertaOrganizerPanel } from "../reta-abierta/RetaAbiertaOrganizerPanel";
import { RetaConfigPanel } from "../reta/RetaConfigPanel";
import { ModernPlayerManager } from "../ModernPlayerManager";
import {
  QuickModeConvocatoriaGate,
  QuickModeEventHeader,
  QuickModePrepWorkspace,
  QuickModePrimaryCta,
  QuickModeStepper,
  type QuickModeStep,
  type QuickModeStepStatus,
} from "../platform/quickMode";
import { Button, Input } from "../ui";
import "./PlayerRegistration.css";

type PrepStepId = "jugadores" | "config" | "listo";

interface PlayerRegistrationProps {
  players: AmericanoPlayer[];
  availablePlayers: Player[];
  availablePlayersLoading?: boolean;
  availablePlayersError?: string | null;
  onRefreshAvailablePlayers?: () => Promise<void> | void;
  onSyncPlayers: (next: ReadonlyArray<{ id: string; name: string }>) => void;
  onStartTournament: (
    totalRounds: number,
    courts: number
  ) => Promise<boolean> | void;
  /** FC-01 (Fase C1): mensaje si el servidor no confirmó el inicio del torneo. */
  startTournamentError?: string | null;
  /** Torneo persistido: mismos detalles (lugar, horario…) que Reta / RR. */
  tournament: Tournament | null;
  onTournamentPatched?: (tournament: Tournament) => void;
  eventTitle?: string;
  eventSubtitle?: string | null;
  eyebrow?: string | null;
  userId?: string | null;
  /** Selector de cómo se define al ganador (paso de configuración). */
  criterionPanel?: React.ReactNode;
  /** Mismo selector integrado en los datos de la reta. */
  criterionSummary?: React.ReactNode;
  criterionSaving?: boolean;
}

function stepStatus(
  id: PrepStepId,
  active: PrepStepId,
  complete: boolean
): QuickModeStepStatus {
  if (active === id) return "active";
  if (complete) return "complete";
  return "pending";
}

function convStatusLabel(status: string | undefined): string {
  switch (status) {
    case "open":
      return "Abierta";
    case "paused":
      return "Pausada";
    case "closed":
      return "Cerrada";
    case "draft":
      return "Borrador";
    default:
      return "Sin abrir";
  }
}

function scrollToConvocatoriaStrip() {
  document
    .getElementById("americano-convocatoria-inline")
    ?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export const PlayerRegistration: React.FC<PlayerRegistrationProps> = ({
  players,
  availablePlayers,
  availablePlayersLoading = false,
  availablePlayersError = null,
  onRefreshAvailablePlayers,
  onSyncPlayers,
  onStartTournament,
  startTournamentError = null,
  tournament,
  onTournamentPatched,
  eventTitle = "Americano",
  eventSubtitle = "Parejas rotativas y ranking por puntos. Prepara el registro e inicia.",
  eyebrow,
  userId,
  criterionPanel,
  criterionSummary,
  criterionSaving = false,
}) => {
  const club = useClubModeEyebrow();
  const clubLabel = eyebrow?.trim() || club;

  const [step, setStep] = useState<PrepStepId>("jugadores");
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [convTouched, setConvTouched] = useState(false);
  const [wantConvocatoria, setWantConvocatoria] = useState(false);
  const [convIsLive, setConvIsLive] = useState(false);
  const [convCapacity, setConvCapacity] = useState(0);
  const [convLine, setConvLine] = useState("Sin abrir · —");
  const [roundsDraft, setRoundsDraft] = useState<number | "">(3);
  const [courtsDraft, setCourtsDraft] = useState(2);
  const [starting, setStarting] = useState(false);
  const [savingCourts, setSavingCourts] = useState(false);
  const [savingRounds, setSavingRounds] = useState(false);
  const playersRef = useRef(players);
  playersRef.current = players;
  const convConfirmedIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const fromTournament = Math.max(
      1,
      Math.floor(Number(tournament?.courts)) || 2
    );
    const fromSnapshot = tournament?.id
      ? readRegistrationPlannedCourts(tournament.id)
      : 0;
    setCourtsDraft(fromSnapshot > 0 ? fromSnapshot : fromTournament);
  }, [tournament?.courts, tournament?.id]);

  useEffect(() => {
    if (!tournament?.id) return;
    const fromLocalRounds = readRegistrationPlannedRounds(tournament.id);
    if (fromLocalRounds > 0) {
      setRoundsDraft(fromLocalRounds);
    }
    const fromLocalCourts = readRegistrationPlannedCourts(tournament.id);
    if (fromLocalCourts > 0) {
      setCourtsDraft(fromLocalCourts);
    }
    let cancelled = false;
    void (async () => {
      const { snapshot } = await loadAmericanoDinamicoSnapshotMerged(
        tournament.id
      );
      if (cancelled) return;
      const fromMergedRounds =
        snapshot?.totalRounds && snapshot.totalRounds > 0
          ? snapshot.totalRounds
          : readRegistrationPlannedRounds(tournament.id);
      if (fromMergedRounds > 0) {
        setRoundsDraft(fromMergedRounds);
      }
      const fromMergedCourts =
        snapshot?.plannedCourts && snapshot.plannedCourts > 0
          ? snapshot.plannedCourts
          : readRegistrationPlannedCourts(tournament.id);
      if (fromMergedCourts > 0) {
        setCourtsDraft(fromMergedCourts);
      } else {
        setCourtsDraft(
          Math.max(1, Math.floor(Number(tournament?.courts)) || 2)
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tournament?.id, tournament?.courts]);

  const courts = Math.max(1, Math.floor(Number(courtsDraft)) || 1);
  const totalRounds =
    roundsDraft === "" ? 3 : Math.max(1, Math.floor(Number(roundsDraft)) || 1);

  const persistCourts = useCallback(
    async (next: number) => {
      const safe = Math.max(1, Math.floor(next) || 1);
      setCourtsDraft(safe);
      if (!tournament?.id) return;
      setSavingCourts(true);
      try {
        await updateTournament(tournament.id, { courts: safe });
        onTournamentPatched?.({ ...tournament, courts: safe });
        const snapshot = buildRegistrationPrepSnapshot(tournament.id, players, {
          plannedCourts: safe,
        });
        await persistAmericanoDinamicoSnapshot(tournament.id, snapshot);
      } catch {
        /* la UI ya muestra el draft; al iniciar se vuelve a persistir */
      } finally {
        setSavingCourts(false);
      }
    },
    [tournament, onTournamentPatched, players]
  );

  const persistRounds = useCallback(
    async (next: number | "") => {
      const safe =
        next === "" ? 3 : Math.max(1, Math.floor(Number(next)) || 1);
      setRoundsDraft(safe);
      if (!tournament?.id) return;
      setSavingRounds(true);
      try {
        const snapshot = buildRegistrationPrepSnapshot(tournament.id, players, {
          totalRounds: safe,
        });
        await persistAmericanoDinamicoSnapshot(tournament.id, snapshot);
      } catch {
        /* la UI ya muestra el draft; al iniciar se vuelve a persistir */
      } finally {
        setSavingRounds(false);
      }
    },
    [tournament?.id, players]
  );

  const selectedPlayers = useMemo<Player[]>(() => {
    const byId = new Map(availablePlayers.map((p) => [p.id, p]));
    const byRivieraId = new Map(
      availablePlayers
        .filter((p) => (p as { riviera_id?: string | null }).riviera_id)
        .map((p) => [(p as { riviera_id?: string | null }).riviera_id!, p])
    );
    const byNormName = new Map<string, Player>();
    const nameCounts = new Map<string, number>();
    availablePlayers.forEach((p) => {
      const n = p.name.trim().toLowerCase();
      nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
      if (!byNormName.has(n)) byNormName.set(n, p);
    });

    const seenKeys = new Set<string>();
    const out: Player[] = [];

    for (const p of players) {
      const pRivieraId = (p as { riviera_id?: string | null }).riviera_id?.trim();
      const match =
        byId.get(p.id) ??
        (pRivieraId ? byRivieraId.get(pRivieraId) : undefined) ??
        (nameCounts.get(p.name.trim().toLowerCase()) === 1
          ? byNormName.get(p.name.trim().toLowerCase())
          : undefined);

      const resolved = match ?? {
        id: p.id,
        name: p.name,
        email: "",
        created_at: "",
      };

      const key = (resolved as { riviera_id?: string | null }).riviera_id
        ? `riv:${(resolved as { riviera_id?: string | null }).riviera_id}`
        : `id:${resolved.id}`;

      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        out.push(resolved);
      }
    }

    return out;
  }, [players, availablePlayers]);

  const handlePlayerSelect = useCallback(
    (next: Player[]) => {
      const deduped = dedupeAmericanoRoster(
        next.map((p) => ({ id: p.id, name: p.name })),
        availablePlayers
      );
      onSyncPlayers(deduped);
    },
    [onSyncPlayers, availablePlayers]
  );

  const refreshConvSummary = useCallback(async () => {
    if (!tournament?.id) {
      setConvLine("Sin abrir · —");
      setConvIsLive(false);
      setConvCapacity(0);
      return;
    }
    try {
      const cfg = await fetchOpenGameRegistrationConfig(
        "americano",
        tournament.id
      );
      if (!cfg) {
        setConvLine("Sin abrir · —");
        setConvIsLive(false);
        setConvCapacity(0);
        return;
      }
      const entries = await listOpenGameRegistrationEntries(
        "americano",
        tournament.id
      );
      const confirmedEntries = entries.filter((e) => e.status === "confirmed");
      const confirmed = confirmedEntries.length;
      const capacity = cfg.capacity ?? 8;
      const live =
        Boolean(cfg.public_slug) ||
        (Boolean(cfg.enabled) && cfg.status !== "draft");
      setConvCapacity(capacity);
      setConvIsLive(live);
      if (live) setWantConvocatoria(true);
      setConvLine(
        `${convStatusLabel(cfg.status)} · ${confirmed} de ${capacity} confirmados`
      );
      if (cfg.status === "open" || confirmed > 0) setConvTouched(true);

      if (!availablePlayersLoading) {
        const roster =
          confirmedEntries.length > 0
            ? await buildRosterFromConvocatoriaEntries(
                confirmedEntries,
                availablePlayers
              )
            : [];
        const current = playersRef.current;
        const previous = convConfirmedIdsRef.current;
        if (roster.length > 0 || (previous && previous.size > 0)) {
          // Los jugadores sumados a mano se conservan: solo cambian los de la
          // convocatoria (nuevos confirmados / cancelados).
          const merged = mergeConvocatoriaIntoRoster(
            current,
            previous,
            roster,
            availablePlayers
          );
          convConfirmedIdsRef.current = new Set(roster.map((p) => p.id));
          if (!sameConvocatoriaRoster(merged, current)) {
            onSyncPlayers(merged);
          }
        }
      }
    } catch {
      setConvLine("Gestionar convocatoria");
    }
  }, [
    tournament?.id,
    availablePlayers,
    availablePlayersLoading,
    onSyncPlayers,
  ]);

  const onConvocatoriaOrFocusRefresh = useCallback(() => {
    void onRefreshAvailablePlayers?.();
    void refreshConvSummary();
  }, [onRefreshAvailablePlayers, refreshConvSummary]);

  useRetaAbiertaRealtime({
    tournamentId: tournament?.id ?? null,
    enabled: Boolean(tournament?.id),
    onUpdate: onConvocatoriaOrFocusRefresh,
  });

  useEffect(() => {
    void refreshConvSummary();
  }, [refreshConvSummary]);

  const onConvLiveChange = useCallback(
    (snap: ConvocatoriaLiveSnapshot) => {
      if (snap.isLive || snap.confirmed > 0) setConvTouched(true);
      if (snap.isLive) {
        setConvIsLive(true);
        setWantConvocatoria(true);
      } else if (!snap.publicSlug) {
        setConvIsLive(false);
      }
      if (!snap.isLive && !snap.publicSlug) {
        setConvLine("Sin abrir · —");
        setConvCapacity(0);
        return;
      }
      setConvCapacity(snap.capacity);
      setConvLine(
        `${convStatusLabel(snap.status ?? undefined)} · ${snap.confirmed} de ${snap.capacity} confirmados`
      );
      void refreshConvSummary();
    },
    [refreshConvSummary]
  );

  /** Con convocatoria, el cupo planificado define partidos/descansos (no solo confirmados). */
  const layoutPlayerCount =
    convCapacity >= 4 ? convCapacity : players.length;
  const { maxMatches, benchPerRound } = computeAmericanoLayoutMetrics(
    layoutPlayerCount,
    courts
  );

  const jugadoresOk = players.length >= 4;
  const configOk = totalRounds >= 1 && courts >= 1;
  const canStart = jugadoresOk && configOk;
  const ctaHint = startTournamentError
    ? startTournamentError
    : !jugadoresOk
    ? players.length === 0
      ? "Selecciona al menos 4 jugadores"
      : `Faltan ${4 - players.length} jugador${4 - players.length === 1 ? "" : "es"}`
    : `${totalRounds} rondas · ${courts} cancha${courts === 1 ? "" : "s"}`;

  const goConvocatoria = () => {
    setWantConvocatoria(true);
    setConvTouched(true);
    setMobileSummaryOpen(false);
    window.requestAnimationFrame(() => scrollToConvocatoriaStrip());
  };

  const steps: QuickModeStep[] = useMemo(
    () => [
      {
        id: "jugadores",
        label: "Jugadores",
        status: stepStatus("jugadores", step, jugadoresOk),
        count: String(players.length),
      },
      {
        id: "config",
        label: "Rondas y canchas",
        status: stepStatus("config", step, configOk),
        count: configOk ? `${totalRounds}·${courts}` : "—",
      },
      {
        id: "listo",
        label: "Listo",
        status: stepStatus("listo", step, canStart),
        count: canStart ? "OK" : "Pendiente",
      },
    ],
    [step, jugadoresOk, players.length, canStart, configOk, totalRounds, courts]
  );

  const workbenchTitle =
    step === "jugadores"
      ? "Jugadores"
      : step === "config"
        ? "Rondas y canchas"
        : "Listo para iniciar";

  const workbenchBody =
    step === "jugadores" ? (
      <div className="americano-registration__db">
        <p className="americano-registration__format-note" role="note">
          Formato americano equilibrado: las parejas se rotan automáticamente.
          El ranking solo muestra posiciones; no forma partidos.
        </p>
        <p className="americano-registration__hint">
          Toca una tarjeta para sumar o quitar del roster. Mínimo 4 jugadores.
        </p>
        <div
          className="americano-registration__roster"
          aria-label="Jugadores registrados en esta reta"
        >
          <h3 className="americano-registration__roster-title">
            Registrados en esta reta{" "}
            <span>
              ({selectedPlayers.length}
              {selectedPlayers.length < 4 ? " · mínimo 4" : ""})
            </span>
          </h3>
          {selectedPlayers.length === 0 ? (
            <p className="americano-registration__hint">
              Aún no has sumado jugadores. Toca una tarjeta de abajo.
            </p>
          ) : (
            <ul className="americano-registration__roster-list">
              {selectedPlayers.map((player) => (
                <li
                  key={player.id}
                  className="americano-registration__roster-chip"
                >
                  <span>{player.name}</span>
                  <button
                    type="button"
                    className="americano-registration__roster-remove"
                    aria-label={`Quitar a ${player.name}`}
                    onClick={() => {
                      const toRemoveRid = (player as { riviera_id?: string | null }).riviera_id;
                      handlePlayerSelect(
                        selectedPlayers.filter(
                          (p) =>
                            p.id !== player.id &&
                            (!toRemoveRid ||
                              (p as { riviera_id?: string | null }).riviera_id !== toRemoveRid)
                        )
                      );
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ModernPlayerManager
          players={availablePlayers}
          loading={availablePlayersLoading}
          error={availablePlayersError}
          onRefreshPlayers={onRefreshAvailablePlayers}
          selectedPlayers={selectedPlayers}
          onPlayerSelect={handlePlayerSelect}
          allowMultipleSelection={true}
          userId={userId ?? undefined}
        />
      </div>
    ) : step === "config" ? (
      <div className="americano-registration__config">
        <p className="americano-registration__format-note" role="note">
          Define cuántas rondas se juegan y en cuántas canchas. Esto se usa al
          iniciar la reta.
        </p>

        <div className="americano-registration__config-grid">
          <label className="americano-registration__config-card">
            <span className="americano-registration__config-label">Rondas</span>
            <div className="americano-registration__stepper">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Menos rondas"
                disabled={totalRounds <= 1 || savingRounds}
                onClick={() => void persistRounds(totalRounds - 1)}
              >
                −
              </Button>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                value={roundsDraft}
                aria-label="Número de rondas"
                disabled={savingRounds}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw.trim() === "") {
                    setRoundsDraft("");
                    return;
                  }
                  const n = Number(raw);
                  if (!Number.isFinite(n)) return;
                  setRoundsDraft(Math.max(1, Math.trunc(n)));
                }}
                onBlur={() => {
                  void persistRounds(roundsDraft);
                }}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Más rondas"
                disabled={savingRounds}
                onClick={() => void persistRounds(totalRounds + 1)}
              >
                +
              </Button>
            </div>
          </label>

          <label className="americano-registration__config-card">
            <span className="americano-registration__config-label">Canchas</span>
            <div className="americano-registration__stepper">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Menos canchas"
                disabled={courts <= 1 || savingCourts}
                onClick={() => void persistCourts(courts - 1)}
              >
                −
              </Button>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                value={courtsDraft}
                aria-label="Número de canchas"
                disabled={savingCourts}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isFinite(n)) return;
                  setCourtsDraft(Math.max(1, Math.trunc(n)));
                }}
                onBlur={() => {
                  void persistCourts(courtsDraft);
                }}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="Más canchas"
                disabled={savingCourts}
                onClick={() => void persistCourts(courts + 1)}
              >
                +
              </Button>
            </div>
          </label>
        </div>

        <p className="americano-registration__courts-hint" role="note">
          Partidos/ronda: {maxMatches} · Descansan: {benchPerRound}. Las canchas
          rotan entre rondas.
        </p>

        {criterionPanel}

        <div className="americano-registration__config-actions">
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              void persistRounds(roundsDraft);
              void persistCourts(courts);
              setStep(jugadoresOk ? "listo" : "jugadores");
            }}
          >
            {jugadoresOk ? "Continuar →" : "Ir a jugadores"}
          </Button>
        </div>
      </div>
    ) : (
      <ul className="qm-ws__ready-check">
        <li className={jugadoresOk ? "is-ok" : "is-miss"}>
          <span className="qm-ws__ready-mark" aria-hidden>
            {jugadoresOk ? "OK" : "!"}
          </span>
          <span className="qm-ws__ready-copy">
            {jugadoresOk
              ? `${players.length} jugadores listos`
              : "Mínimo 4 jugadores"}
          </span>
          {!jugadoresOk ? (
            <button
              type="button"
              className="qm-ws__text-btn"
              onClick={() => setStep("jugadores")}
            >
              Ir a Jugadores
            </button>
          ) : null}
        </li>
        <li className={configOk ? "is-ok" : "is-miss"}>
          <span className="qm-ws__ready-mark" aria-hidden>
            {configOk ? "OK" : "!"}
          </span>
          <span className="qm-ws__ready-copy">
            {configOk
              ? `${totalRounds} rondas · ${courts} cancha${courts === 1 ? "" : "s"}`
              : "Define rondas y canchas"}
          </span>
          <button
            type="button"
            className="qm-ws__text-btn"
            onClick={() => setStep("config")}
          >
            Editar rondas y canchas
          </button>
        </li>
        <li className={convTouched ? "is-ok" : "is-soft"}>
          <span className="qm-ws__ready-mark" aria-hidden>
            {convTouched ? "OK" : "·"}
          </span>
          <span className="qm-ws__ready-copy">
            {convTouched ? convLine : "Convocatoria sin revisar"}
          </span>
          <button
            type="button"
            className="qm-ws__text-btn"
            onClick={goConvocatoria}
          >
            Ir a convocatoria
          </button>
        </li>
      </ul>
    );

  const ctaProps = {
    variant: "sidebar" as const,
    label: "Iniciar reta",
    loadingLabel: "Calculando partidos…",
    disabled: !canStart || starting || criterionSaving,
    loading: starting,
    hint: ctaHint,
    onClick: () => {
      if (starting || !canStart) return;
      setStarting(true);
      // Deja pintar el estado de carga antes del cálculo síncrono.
      // FC-01 (Fase C1): onStartTournament ahora espera confirmación del
      // servidor antes de resolver -- el loading debe cubrir esa espera
      // también, no solo el cálculo local de la ronda.
      window.setTimeout(() => {
        void Promise.resolve(onStartTournament(totalRounds, courts)).finally(
          () => setStarting(false)
        );
      }, 40);
    },
  };

  const sidebarPanel = (
    <div className="qm-ws-panel">
      <section className="qm-ws-panel__block">
        <h3 className="qm-ws-panel__label">Progreso</h3>
        <ul className="qm-ws-panel__progress">
          <li className={jugadoresOk ? "is-ok" : ""}>Jugadores (min. 4)</li>
          <li className={configOk ? "is-ok" : ""}>
            <button
              type="button"
              className="qm-ws-panel__progress-link"
              onClick={() => setStep("config")}
            >
              Rondas y canchas
            </button>
          </li>
          <li className={convTouched ? "is-ok" : ""}>Convocatoria</li>
          <li className={canStart ? "is-ok" : ""}>Listo para iniciar</li>
        </ul>
      </section>

      <section className="qm-ws-panel__block">
        <h3 className="qm-ws-panel__label">Convocatoria</h3>
        <p className="qm-ws-panel__conv-line">{convLine}</p>
        <button
          type="button"
          className="qm-ws__text-btn"
          onClick={goConvocatoria}
        >
          Ir a convocatoria
        </button>
      </section>

      <section className="qm-ws-panel__block qm-ws-panel__cta-desktop">
        <QuickModePrimaryCta {...ctaProps} />
      </section>
    </div>
  );

  const detailsPanel = (
    <section
      id="americano-detalles-inline"
      className="qm-ws__details-inline"
      aria-label="Detalles de la reta"
    >
      {tournament ? (
        <RetaConfigPanel
          tournament={tournament}
          matches={[]}
          pairsCount={0}
          showChampionship={false}
          subtitle="Nombre, horario y sede del americano."
          onSaved={(t) => {
            onTournamentPatched?.(t);
          }}
        />
      ) : (
        <div className="reta-config-panel reta-config-panel--inline">
          <header className="reta-config-panel__toolbar">
            <div className="reta-config-panel__toolbar-copy">
              <h2 className="reta-config-panel__title">Detalles de la reta</h2>
              <p className="reta-config-panel__subtitle">Cargando datos…</p>
            </div>
          </header>
        </div>
      )}

      <div className="americano-registration__rounds-bar americano-registration__rounds-bar--link">
        <p className="americano-registration__courts-hint" role="note">
          Rondas y canchas: <strong>{totalRounds}</strong> ·{" "}
          <strong>{courts}</strong>
          {savingCourts ? " (guardando…)" : ""}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setStep("config");
            setMobileSummaryOpen(false);
          }}
        >
          Editar rondas y canchas
        </Button>
      </div>

      {step !== "config" ? criterionSummary : null}

      {tournament ? (
        <div id="americano-convocatoria-inline">
          <QuickModeConvocatoriaGate
            open={wantConvocatoria}
            live={convIsLive}
            panelId="americano-convocatoria-panel"
            onToggle={() => {
              setWantConvocatoria((v) => {
                const next = !v;
                if (next) setConvTouched(true);
                return next;
              });
            }}
          >
            {wantConvocatoria ? (
              <RetaAbiertaOrganizerPanel
                tournament={tournament}
                modeOverride="americano"
                embedded
                onLiveChange={onConvLiveChange}
              />
            ) : null}
          </QuickModeConvocatoriaGate>
        </div>
      ) : null}
    </section>
  );

  return (
    <section className="americano-registration americano-registration--workspace">
      <QuickModePrepWorkspace
        className={`qm-ws--wide${mobileSummaryOpen ? " is-summary-open" : ""}`}
        header={
          <QuickModeEventHeader
            club={clubLabel}
            title={eventTitle}
            modality="Americano"
            statusLabel="Pendiente"
            centerMetrics={[
              { label: "Jugadores", value: players.length },
              { label: "Partidos/ronda", value: maxMatches },
              { label: "Canchas", value: courts },
              { label: "Descansan", value: benchPerRound },
            ]}
            rightMeta={[
              { label: "Rondas", value: totalRounds },
              { label: "Formato", value: "Rotativo" },
            ]}
          />
        }
        details={detailsPanel}
        stepper={
          <QuickModeStepper
            steps={steps}
            activeId={step}
            onChange={(id) => setStep(id as PrepStepId)}
          />
        }
        workbench={
          <>
            <div className="qm-ws__workbench-head">
              <h2 className="qm-ws__workbench-title">{workbenchTitle}</h2>
              <button
                type="button"
                className="qm-ws__text-btn qm-ws__summary-toggle"
                onClick={() => setMobileSummaryOpen((v) => !v)}
                aria-expanded={mobileSummaryOpen}
              >
                {mobileSummaryOpen ? "Ocultar resumen" : "Resumen"}
              </button>
            </div>
            <div className="qm-ws__workbench-body">{workbenchBody}</div>
          </>
        }
        sidebar={sidebarPanel}
        stickyCta={<QuickModePrimaryCta {...ctaProps} />}
      />
    </section>
  );
};
