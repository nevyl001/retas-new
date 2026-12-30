import React from "react";
import {
  useClubModeEyebrow,
} from "../../club-experience";
import { useMobileViewport } from "../../hooks/useMobileViewport";
import {
  resolveAmericanoNextAction,
  resolveAmericanoStatusLabel,
  resolveAmericanoSummary,
  type AmericanoMobileTabId,
} from "../../lib/modePresentation/americanoNextAction";
import { useAmericanoDinamico } from "../../hooks/useAmericanoDinamico";
import { PlayerRegistration } from "./PlayerRegistration";
import { AmericanoRoundsPanel } from "./AmericanoRoundsPanel";
import { LiveRanking } from "./LiveRanking";
import { AmericanoRankingCriterionPanel } from "./AmericanoRankingCriterionPanel";
import { RoundHistory } from "./RoundHistory";
import {
  getPlayers,
  getTournamentById,
  updateTournament,
  type Player,
  type Tournament,
} from "../../lib/database";
import {
  persistAmericanoDinamicoSnapshot,
  persistAmericanoDinamicoMetadata,
} from "../../lib/americanoDinamicoSync";
import { useLivePlayerProfiles } from "../../hooks/useLivePlayerProfiles";
import { useUser } from "../../contexts/UserContext";
import { PublicAmericanoPodiumCard } from "../public/PublicAmericanoPodiumCard";
import { JugadorAvatar } from "../jugadores/JugadorAvatar";
import "../jugadores/riviera-jugadores.css";
import { navigateToAppHome } from "../../lib/appRouting";
import {
  buildAmericanoDinamicoSnapshot,
  buildRegistrationPrepSnapshot,
  clearAmericanoDinamicoSnapshot,
  loadAmericanoDinamicoSnapshot,
  readRegistrationPlannedCourts,
  readRegistrationPlannedRounds,
  markTournamentAsAmericano,
  persistAmericanoActiveTournamentId,
  resolveAmericanoTournamentId,
  saveAmericanoDinamicoSnapshot,
} from "../../lib/americanoDinamicoStorage";
import { ModeHeader } from "../platform/ModeHeader";
import {
  ModeEventHeader,
  ModeSectionPanel,
  ModeSectionTabs,
} from "../platform";
import { PublicShareSection } from "../platform/PublicShareSection";
import { RetaConfigPanel } from "../reta/RetaConfigPanel";
import { Button, Input, Modal } from "../ui";
import { LoadingProgressHint } from "../ui/LoadingProgressHint";
import { AmericanoModeShell } from "./AmericanoModeShell";
import { closeOpenGameRegistration } from "../../lib/retaAbierta/retaAbiertaService";
import "../public/riviera-public-americano.css";
import "./AmericanoDinamicoScreen.css";

interface AmericanoDinamicoScreenProps {
  userId?: string | null;
  tournamentId?: string | null;
  onTournamentStatusChange?: (updates: {
    is_started?: boolean;
    is_finished?: boolean;
    courts?: number;
  }) => void;
}

export const AmericanoDinamicoScreen: React.FC<AmericanoDinamicoScreenProps> = ({
  userId,
  tournamentId,
  onTournamentStatusChange,
}) => {
  const { user } = useUser();
  const modeEyebrow = useClubModeEyebrow();
  const isMobile = useMobileViewport(767);
  const [playingTab, setPlayingTab] = React.useState<AmericanoMobileTabId>("ronda");
  const resolvedTournamentId = resolveAmericanoTournamentId(tournamentId);
  const effectiveUserId = userId || user?.id || null;
  const [availablePlayers, setAvailablePlayers] = React.useState<Player[]>([]);
  const [playersPoolLoading, setPlayersPoolLoading] = React.useState(false);
  const [playersLoadError, setPlayersLoadError] = React.useState<string | null>(
    null
  );
  const [tournamentName, setTournamentName] = React.useState<string>("");
  const [tournamentDescription, setTournamentDescription] =
    React.useState<string>("");
  const [tournament, setTournament] = React.useState<Tournament | null>(null);
  const finishedPersistedRef = React.useRef(false);

  const {
    players,
    rounds,
    currentRoundIndex,
    phase,
    ranking,
    rosterForUi,
    applyFichaNames,
    currentRound,
    totalRounds,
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
    hydrating,
    remoteSyncReady,
    participacionSyncError,
    retryParticipacionSync,
    roundSyncPending,
    roundSyncError,
  } = useAmericanoDinamico(tournamentId ?? null, {
    organizadorId: effectiveUserId,
    sessionLabel: tournamentName || "Sesión",
  });

  React.useEffect(() => {
    if (!resolvedTournamentId) return;
    persistAmericanoActiveTournamentId(resolvedTournamentId);
    markTournamentAsAmericano(resolvedTournamentId);
  }, [resolvedTournamentId]);

  const publicAmericanoUrl = React.useMemo(
    () =>
      resolvedTournamentId && typeof window !== "undefined"
        ? `${window.location.origin}/public/americano/${resolvedTournamentId}`
        : "",
    [resolvedTournamentId]
  );

  React.useEffect(() => {
    if (!resolvedTournamentId) return;
    let cancelled = false;
    (async () => {
      try {
        const t = await getTournamentById(resolvedTournamentId);
        if (cancelled || !t) return;
        setTournament(t);
        setTournamentName(typeof t.name === "string" ? t.name.trim() : "");
        setTournamentDescription(
          typeof t.description === "string" ? t.description.trim() : ""
        );
      } catch {
        if (!cancelled) {
          setTournament(null);
          setTournamentName("");
          setTournamentDescription("");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [resolvedTournamentId]);

  const handleTournamentPatched = React.useCallback((t: Tournament) => {
    setTournament(t);
    setTournamentName(typeof t.name === "string" ? t.name.trim() : "");
    setTournamentDescription(
      typeof t.description === "string" ? t.description.trim() : ""
    );
  }, []);

  const refreshAvailablePlayers = React.useCallback(async () => {
    if (!effectiveUserId) {
      setAvailablePlayers([]);
      setPlayersPoolLoading(false);
      return;
    }
    setPlayersPoolLoading(true);
    try {
      setPlayersLoadError(null);
      const data = await getPlayers(
        effectiveUserId,
        resolvedTournamentId || undefined
      );
      setAvailablePlayers(data || []);
    } catch {
      setAvailablePlayers([]);
      setPlayersLoadError(
        "No se pudieron cargar los jugadores desde la base de datos."
      );
    } finally {
      setPlayersPoolLoading(false);
    }
  }, [effectiveUserId, resolvedTournamentId]);

  React.useEffect(() => {
    void refreshAvailablePlayers();
  }, [refreshAvailablePlayers]);

  /** Registro: guardar borrador en el mismo frame que la UI (F5 inmediato). */
  React.useLayoutEffect(() => {
    if (!resolvedTournamentId || phase !== "registration") return;
    if (players.length === 0) return;
    const draft = buildRegistrationPrepSnapshot(
      resolvedTournamentId,
      players
    );
    saveAmericanoDinamicoSnapshot(resolvedTournamentId, draft, {
      skipDispatch: true,
    });
  }, [resolvedTournamentId, phase, players]);

  /** Playing/finished: localStorage síncrono en cada commit (sin esperar 250 ms). */
  React.useLayoutEffect(() => {
    if (!resolvedTournamentId || rounds.length === 0) return;
    if (phase !== "playing" && phase !== "finished") return;
    const snap = buildAmericanoDinamicoSnapshot(
      ranking,
      rounds,
      phase,
      totalRounds,
      rosterForUi,
      rankingCriterion
    );
    saveAmericanoDinamicoSnapshot(resolvedTournamentId, snap, {
      skipDispatch: true,
    });
  }, [resolvedTournamentId, phase, rounds, ranking, totalRounds, rosterForUi, rankingCriterion]);

  /** Registro: borrador → local + Supabase. */
  React.useEffect(() => {
    if (!resolvedTournamentId || phase !== "registration") return;
    const t = window.setTimeout(() => {
      if (players.length === 0) {
        const existing = loadAmericanoDinamicoSnapshot(resolvedTournamentId);
        if (
          existing?.rounds?.length ||
          existing?.tournamentPhase === "playing" ||
          existing?.tournamentPhase === "finished"
        ) {
          return;
        }
        const plannedRounds = readRegistrationPlannedRounds(resolvedTournamentId);
        const plannedCourts = readRegistrationPlannedCourts(resolvedTournamentId);
        if (plannedRounds > 0 || plannedCourts > 0 || existing?.rankingCriterion) {
          const prepOnly = buildRegistrationPrepSnapshot(resolvedTournamentId, []);
          void persistAmericanoDinamicoSnapshot(resolvedTournamentId, prepOnly, {
            skipDispatch: true,
          });
          return;
        }
        clearAmericanoDinamicoSnapshot(resolvedTournamentId);
        return;
      }
      const draft = buildRegistrationPrepSnapshot(
        resolvedTournamentId,
        players
      );
      void persistAmericanoDinamicoSnapshot(resolvedTournamentId, draft, {
        skipDispatch: true,
      });
    }, 400);
    return () => window.clearTimeout(t);
  }, [resolvedTournamentId, phase, players]);

  /**
   * Playing/finished: local inmediato + metadata en Supabase (debounced).
   *
   * BLK-02: durante "playing"/"finished", `rounds` es propiedad EXCLUSIVA de
   * los guardados atómicos por partido (persistAmericanoDinamicoMatchScore,
   * ver useAmericanoDinamico.commitRoundScores) — este efecto ya
   * NO debe escribir `rounds` como parte de un blob completo, o volvería a
   * sobreescribir en silencio el resultado de un partido guardado por otro
   * dispositivo momentos antes. Solo persiste ranking/fase/totalRounds/roster.
   */
  React.useEffect(() => {
    if (!resolvedTournamentId || rounds.length === 0) return;
    if (phase !== "playing" && phase !== "finished") return;
    const t = window.setTimeout(() => {
      void persistAmericanoDinamicoMetadata({
        tournamentId: resolvedTournamentId,
        ranking,
        phase,
        totalRounds,
        roster: rosterForUi,
      });
    }, 450);
    return () => window.clearTimeout(t);
  }, [resolvedTournamentId, phase, rounds, ranking, totalRounds, rosterForUi]);

  const goBackToRetas = React.useCallback(() => {
    navigateToAppHome();
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  const handleStartTournament = React.useCallback(
    async (totalRounds: number, courts: number) => {
      const started = await startTournament(totalRounds, courts);
      if (!started) return false;
      finishedPersistedRef.current = false;
      if (!resolvedTournamentId) return true;
      try {
        const safeCourts = Math.max(1, Math.floor(courts) || 1);
        await updateTournament(resolvedTournamentId, {
          is_started: true,
          is_finished: false,
          courts: safeCourts,
        });
        await closeOpenGameRegistration("americano", resolvedTournamentId);
        onTournamentStatusChange?.({
          is_started: true,
          is_finished: false,
          courts: safeCourts,
        });
      } catch (e) {
        // Si falla persistencia, no bloqueamos el torneo local.
        console.warn("No se pudo marcar la reta como iniciada:", e);
      }
      return true;
    },
    [startTournament, resolvedTournamentId, onTournamentStatusChange]
  );

  React.useEffect(() => {
    if (phase !== "finished" || !resolvedTournamentId || finishedPersistedRef.current)
      return;
    let cancelled = false;
    (async () => {
      try {
        await updateTournament(resolvedTournamentId, {
          is_started: true,
          is_finished: true,
        });
        if (!cancelled) {
          finishedPersistedRef.current = true;
          onTournamentStatusChange?.({ is_started: true, is_finished: true });
        }
      } catch (e) {
        console.warn("No se pudo marcar la reta como finalizada:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, resolvedTournamentId, onTournamentStatusChange]);

  const podiumPlayers = React.useMemo(
    () => ranking.slice(0, 3),
    [ranking]
  );
  const [podiumAvatars, setPodiumAvatars] = React.useState<
    Record<string, string | null>
  >({});
  const [playerFotos, setPlayerFotos] = React.useState<
    Record<string, string | null>
  >({});

  const rosterAvatarEntries = React.useMemo(
    () => rosterForUi.map((p) => ({ id: p.id, name: p.name })),
    [rosterForUi]
  );
  const liveProfiles = useLivePlayerProfiles(
    effectiveUserId,
    rosterAvatarEntries
  );

  React.useEffect(() => {
    if (rosterAvatarEntries.length === 0) {
      setPlayerFotos({});
      return;
    }
    const fotos: Record<string, string | null> = {};
    const names: Record<string, string> = {};
    for (const entry of rosterAvatarEntries) {
      const profile = liveProfiles[entry.id];
      fotos[entry.id] = profile?.fotoUrl ?? null;
      const nombre = profile?.nombre?.trim();
      if (nombre) names[entry.id] = nombre;
    }
    setPlayerFotos((prev) => {
      const same =
        Object.keys(prev).length === rosterAvatarEntries.length &&
        rosterAvatarEntries.every((entry) => prev[entry.id] === fotos[entry.id]);
      return same ? prev : fotos;
    });
    if (Object.keys(names).length > 0) applyFichaNames(names);
  }, [applyFichaNames, liveProfiles, rosterAvatarEntries]);

  React.useEffect(() => {
    if (!effectiveUserId || podiumPlayers.length === 0 || phase !== "finished") {
      setPodiumAvatars({});
      return;
    }
    const fromRoster: Record<string, string | null> = {};
    let missing = false;
    for (const p of podiumPlayers) {
      if (Object.prototype.hasOwnProperty.call(playerFotos, p.id)) {
        fromRoster[p.id] = playerFotos[p.id];
      } else {
        missing = true;
        break;
      }
    }
    if (!missing) {
      setPodiumAvatars(fromRoster);
      return;
    }
    const fromLive: Record<string, string | null> = {};
    for (const p of podiumPlayers) {
      fromLive[p.id] = liveProfiles[p.id]?.fotoUrl ?? playerFotos[p.id] ?? null;
    }
    setPodiumAvatars(fromLive);
  }, [effectiveUserId, phase, podiumPlayers, playerFotos, liveProfiles]);

  const [resetting, setResetting] = React.useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = React.useState(false);

  const handleResetAmericano = React.useCallback(async () => {
    if (resetting) return;
    setResetting(true);
    setResetConfirmOpen(false);
    try {
      const ok = await resetTournament();
      if (!ok) return;
      finishedPersistedRef.current = false;
      if (resolvedTournamentId) {
        try {
          await updateTournament(resolvedTournamentId, {
            is_started: false,
            is_finished: false,
          });
          onTournamentStatusChange?.({ is_started: false, is_finished: false });
          // Sin esto, el panel de Detalles (RetaConfigPanel/deriveRetaEditPhase)
          // seguía viendo el `tournament` local con is_started:true tras el
          // reset -> fase "in_play" -> mostraba el aviso de canchas como si ya
          // hubiera partidos, cuando en realidad se volvió a "registro".
          setTournament((prev) =>
            prev ? { ...prev, is_started: false, is_finished: false } : prev
          );
        } catch (e) {
          console.warn(
            "No se pudo marcar la reta como no iniciada tras reiniciar:",
            e
          );
        }
      }
      await refreshAvailablePlayers();
    } finally {
      setResetting(false);
    }
  }, [
    resetting,
    resetTournament,
    resolvedTournamentId,
    onTournamentStatusChange,
    refreshAvailablePlayers,
  ]);

  const renderCriterionPanel = (variant: "inline" | "card") => (
    <AmericanoRankingCriterionPanel
      value={rankingCriterion}
      onChange={updateRankingCriterion}
      saving={rankingCriterionPending}
      disabled={hydrating || roundSyncPending}
      error={rankingCriterionError}
      locked={phase === "finished"}
      variant={variant}
      roster={rosterForUi}
      rounds={rounds}
    />
  );

  const liveRetaDetails = (
    <>
      {tournament ? (
        <div className="qm-ws__details-inline americano-live-details">
          <RetaConfigPanel
            tournament={tournament}
            matches={[]}
            pairsCount={0}
            showChampionship={false}
            summary="facts"
            subtitle="Si algo quedó mal, corrígelo aquí. Los partidos y marcadores no cambian."
            onSaved={handleTournamentPatched}
          />
        </div>
      ) : null}
      {renderCriterionPanel("card")}
    </>
  );

  const tournamentBanner =
    tournamentName || tournamentDescription ? (
      <ModeHeader
        className="americano-tournament-banner rv-mode-header"
        eyebrow={modeEyebrow || "Americano"}
        title={tournamentName || "Reta Pádel Americano"}
        subtitle={tournamentDescription || undefined}
      />
    ) : null;

  const syncWarning = !remoteSyncReady ? (
    <p className="americano-screen__error">
      Falta la columna <code>americano_live</code> en Supabase (
      <code>tournament_public_config</code>). Ejecuta{" "}
      <code>supabase/tournament-public-config-americano.sql</code>. Mientras tanto
      solo se guarda en este navegador.
    </p>
  ) : null;

  if (hydrating && phase === "registration" && players.length === 0) {
    return (
      <AmericanoModeShell showToolbar={false}>
        <div className="americano-screen__loading">
          <LoadingProgressHint active label="Cargando americano" />
        </div>
      </AmericanoModeShell>
    );
  }

  if (phase === "registration") {
    return (
      <AmericanoModeShell onBack={goBackToRetas}>
        {syncWarning}
        <PlayerRegistration
          players={players}
          availablePlayers={availablePlayers}
          availablePlayersLoading={playersPoolLoading}
          availablePlayersError={playersLoadError}
          onRefreshAvailablePlayers={refreshAvailablePlayers}
          onSyncPlayers={syncRegistrationPlayers}
          onStartTournament={handleStartTournament}
          startTournamentError={roundSyncError}
          tournament={tournament}
          onTournamentPatched={handleTournamentPatched}
          eyebrow={modeEyebrow}
          eventTitle={tournamentName || "Americano Dinámico"}
          eventSubtitle={
            tournamentDescription ||
            "Selecciona jugadores del registro y define rondas y canchas."
          }
          userId={effectiveUserId}
          criterionPanel={renderCriterionPanel("card")}
          criterionSummary={renderCriterionPanel("inline")}
          criterionSaving={rankingCriterionPending}
        />
      </AmericanoModeShell>
    );
  }

  if (phase === "playing") {
    const americanoStatus = resolveAmericanoStatusLabel({ phase });
    const americanoNextAction = resolveAmericanoNextAction({
      phase,
      playersCount: players.length,
      hasCurrentRound: Boolean(currentRound),
    });
    const americanoSummary = resolveAmericanoSummary({
      phase,
      playersCount: players.length,
      currentRound: currentRound?.roundNumber ?? 0,
      totalRounds,
    });
    const americanoTabs = [
      { id: "ronda", label: "Ronda" },
      { id: "partidos", label: "Partidos" },
      { id: "ranking", label: "Ranking" },
      { id: "jugadores", label: "Jugadores" },
    ];

    const jugadoresPanel = (
      <div className="americano-screen__jugadores-compact">
        <div className="americano-screen__jugadores-head">
          <h3 className="americano-screen__jugadores-title">Inscritos</h3>
          <p className="americano-screen__jugadores-count">
            {players.length} jugador{players.length === 1 ? "" : "es"} en el
            pádel americano
          </p>
        </div>
        <ul className="americano-screen__jugadores-list" aria-label="Inscritos">
          {rosterForUi.map((p, index) => (
            <li key={p.id} className="americano-screen__jugadores-item">
              <span className="americano-screen__jugadores-pos" aria-hidden>
                {index + 1}
              </span>
              <JugadorAvatar
                fotoUrl={playerFotos[p.id]}
                nombre={p.name}
                size="sm"
                className="americano-screen__jugadores-avatar"
              />
              <span className="americano-screen__jugadores-name" title={p.name}>{p.name}</span>
            </li>
          ))}
        </ul>
      </div>
    );

    const minRoundsEditable = Math.max(1, rounds.length);
    const roundsConfigPanel = (
      <div className="americano-screen__rounds-edit">
        <div className="americano-screen__rounds-edit-copy">
          <p className="americano-screen__rounds-edit-title">
            Rondas del americano
          </p>
          <p className="americano-screen__rounds-edit-hint">
            Vas en la ronda {currentRound?.roundNumber ?? rounds.length} de{" "}
            {totalRounds || "—"}. Si te equivocaste al configurar, corrige el
            total aquí (mínimo {minRoundsEditable}
            {rounds.length > 1 ? ", las ya jugadas no se borran" : ""}).
          </p>
        </div>
        <div className="americano-screen__rounds-edit-stepper" role="group" aria-label="Total de rondas">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="Menos rondas"
            disabled={totalRounds <= minRoundsEditable}
            onClick={() => updateTotalRounds(totalRounds - 1)}
          >
            −
          </Button>
          <Input
            type="number"
            inputMode="numeric"
            min={minRoundsEditable}
            max={99}
            value={totalRounds > 0 ? totalRounds : ""}
            aria-label="Número total de rondas"
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.trim() === "") return;
              const n = Number(raw);
              if (!Number.isFinite(n)) return;
              updateTotalRounds(n);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="Más rondas"
            disabled={totalRounds >= 99}
            onClick={() => updateTotalRounds(totalRounds + 1)}
          >
            +
          </Button>
        </div>
      </div>
    );

    const playingBody = isMobile ? (
      <div className="mode-mobile-shell mode-mobile-shell--tabbed americano-mobile-shell">
        <ModeEventHeader
          eyebrow={modeEyebrow || "Americano"}
          title={tournamentName || "Americano Dinámico"}
          modality="Americano dinámico"
          statusLabel={americanoStatus.label}
          statusVariant={americanoStatus.variant}
          summary={americanoSummary}
          omitTitle
          nextActionLabel={
            americanoNextAction && playingTab !== americanoNextAction.tabId
              ? americanoNextAction.label
              : undefined
          }
          onNextAction={
            americanoNextAction && playingTab !== americanoNextAction.tabId
              ? () => setPlayingTab(americanoNextAction.tabId)
              : undefined
          }
        />
        <ModeSectionTabs
          tabs={americanoTabs}
          activeId={playingTab}
          onChange={(id) => setPlayingTab(id as AmericanoMobileTabId)}
          ariaLabel="Secciones del americano"
        />
        <ModeSectionPanel id="ronda" activeId={playingTab}>
          <AmericanoRoundsPanel
            rounds={rounds}
            currentRoundIndex={currentRoundIndex}
            totalRounds={totalRounds}
            phase={phase}
            roster={rosterForUi}
            playerFotos={playerFotos}
            onCommitRound={commitRoundScores}
            onSaveMatch={submitScore}
            onRoundFinalized={() => void nextRound()}
            onRegenerateRound={() => void regenerateCurrentRound()}
            onSeatBenchWithPartner={(benchId, stayId) =>
              void seatBenchWithPartner(benchId, stayId)
            }
            roundSyncPending={roundSyncPending}
            roundSyncError={roundSyncError}
          />
          {roundsConfigPanel}
        </ModeSectionPanel>
        <ModeSectionPanel id="partidos" activeId={playingTab}>
          <RoundHistory
            rounds={rounds}
            totalRounds={totalRounds}
            phase={phase}
            playerFotos={playerFotos}
            onEditScore={editScore}
          />
        </ModeSectionPanel>
        <ModeSectionPanel id="ranking" activeId={playingTab}>
          <LiveRanking
            criterion={rankingCriterion}
            ranked={ranking}
            roster={rosterForUi}
            rounds={rounds}
            caption="Acumulado de todo el americano: suma cada cancha en cuanto guardas su marcador."
          />
        </ModeSectionPanel>
        <ModeSectionPanel id="jugadores" activeId={playingTab}>
          {jugadoresPanel}
        </ModeSectionPanel>
      </div>
    ) : (
      <div className="americano-playing">
        <div className="americano-playing__stage">
          {roundsConfigPanel}
          <AmericanoRoundsPanel
            rounds={rounds}
            currentRoundIndex={currentRoundIndex}
            totalRounds={totalRounds}
            phase={phase}
            roster={rosterForUi}
            playerFotos={playerFotos}
            onCommitRound={commitRoundScores}
            onSaveMatch={submitScore}
            onRoundFinalized={() => void nextRound()}
            onRegenerateRound={() => void regenerateCurrentRound()}
            onSeatBenchWithPartner={(benchId, stayId) =>
              void seatBenchWithPartner(benchId, stayId)
            }
            roundSyncPending={roundSyncPending}
            roundSyncError={roundSyncError}
          />
        </div>
        <div className="americano-playing__lower">
          <LiveRanking
            criterion={rankingCriterion}
            ranked={ranking}
            roster={rosterForUi}
            rounds={rounds}
            caption="Suma cada cancha en cuanto guardas su marcador."
          />
          <div className="americano-screen__block americano-playing__players">
            {jugadoresPanel}
          </div>
        </div>
        <div className="americano-screen__block americano-playing__history">
          <RoundHistory
            rounds={rounds}
            totalRounds={totalRounds}
            phase={phase}
            playerFotos={playerFotos}
            onEditScore={editScore}
          />
        </div>
      </div>
    );

    return (
      <AmericanoModeShell onBack={goBackToRetas}>
        <div className="qm-competition">
        {syncWarning}
        {tournamentBanner}
        {liveRetaDetails}
        {publicAmericanoUrl ? (
          <PublicShareSection
            publicUrl={publicAmericanoUrl}
            title="Enlace público"
            copyButtonLabel="Copiar enlace"
            copiedLabel="¡Copiado!"
            previewLabel="Ver vista pública"
            className="americano-share"
            infoLines={[
              "Comparte el enlace para ver marcador y emparejamientos en vivo.",
            ]}
          />
        ) : null}
        {playingBody}
        <div className="americano-screen__danger-zone">
          <div className="americano-screen__danger-copy">
            <p className="americano-screen__danger-title">¿Algo salió mal?</p>
            <p className="americano-screen__danger-hint">
              Reiniciar borra las rondas, partidos y marcadores de este
              americano, pero conserva los jugadores inscritos. No afecta el
              ranking global ni el historial de los jugadores.
            </p>
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={resetting}
            disabled={resetting}
            onClick={() => setResetConfirmOpen(true)}
          >
            {resetting ? "Reiniciando…" : "Reiniciar americano"}
          </Button>
        </div>
        <Modal
          open={resetConfirmOpen}
          onClose={() => {
            if (!resetting) setResetConfirmOpen(false);
          }}
          title="¿Reiniciar este Americano?"
          size="md"
          hideClose={resetting}
          footer={
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={resetting}
                onClick={() => setResetConfirmOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={resetting}
                disabled={resetting}
                onClick={() => void handleResetAmericano()}
              >
                Reiniciar Americano
              </Button>
            </>
          }
        >
          <p>
            Se eliminarán las rondas, partidos y marcadores registrados, pero
            los jugadores inscritos permanecerán seleccionados.
          </p>
          <p>
            Podrás agregar o quitar jugadores antes de comenzar nuevamente.
          </p>
          <p>Esta acción no se puede deshacer.</p>
        </Modal>
        </div>
      </AmericanoModeShell>
    );
  }

  return (
    <AmericanoModeShell onBack={goBackToRetas}>
      {tournamentBanner}
      {liveRetaDetails}
      {publicAmericanoUrl ? (
        <PublicShareSection
          publicUrl={publicAmericanoUrl}
          title="Enlace público"
          copyButtonLabel="Copiar enlace"
          copiedLabel="¡Copiado!"
          previewLabel="Ver vista pública"
          className="americano-share"
          infoLines={["Comparte el enlace para ver podio y ranking del americano."]}
        />
      ) : null}
      <p className="americano-screen__finished">Americano finalizado</p>
      {participacionSyncError && (
        <div className="americano-screen__error" role="alert">
          <p>
            El americano terminó, pero no se registró en el historial de
            jugadores: {participacionSyncError}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => retryParticipacionSync()}
          >
            Reintentar registro
          </Button>
        </div>
      )}
      {podiumPlayers.length > 0 && (
        <section className="americano-podium te-public-podium">
          <h3>Felicidades a los 3 primeros lugares</h3>
          <div className="te-public-podium__grid">
            {podiumPlayers[0] && (
              <PublicAmericanoPodiumCard
                rank={1}
                name={podiumPlayers[0].name}
                fotoUrl={podiumAvatars[podiumPlayers[0].id]}
              />
            )}
            {podiumPlayers[1] && (
              <PublicAmericanoPodiumCard
                rank={2}
                name={podiumPlayers[1].name}
                fotoUrl={podiumAvatars[podiumPlayers[1].id]}
                animationDelay="0.08s"
              />
            )}
            {podiumPlayers[2] && (
              <PublicAmericanoPodiumCard
                rank={3}
                name={podiumPlayers[2].name}
                fotoUrl={podiumAvatars[podiumPlayers[2].id]}
                animationDelay="0.12s"
              />
            )}
          </div>
        </section>
      )}
      <div className="americano-screen__block americano-screen__block--inscritos">
        <div className="americano-screen__jugadores-compact">
          <div className="americano-screen__jugadores-head">
            <h3 className="americano-screen__jugadores-title">Inscritos</h3>
            <p className="americano-screen__jugadores-count">
              {players.length} jugador{players.length === 1 ? "" : "es"} en el
              pádel americano
            </p>
          </div>
          <ul
            className="americano-screen__jugadores-list"
            aria-label="Inscritos"
          >
            {rosterForUi.map((p, index) => (
              <li key={p.id} className="americano-screen__jugadores-item">
                <span className="americano-screen__jugadores-pos" aria-hidden>
                  {index + 1}
                </span>
                <JugadorAvatar
                  fotoUrl={playerFotos[p.id]}
                  nombre={p.name}
                  size="sm"
                  className="americano-screen__jugadores-avatar"
                />
                <span className="americano-screen__jugadores-name" title={p.name}>{p.name}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <LiveRanking
        ranked={ranking}
        roster={rosterForUi}
        rounds={rounds}
        criterion={rankingCriterion}
      />
      <div className="americano-screen__block">
        <RoundHistory
          rounds={rounds}
          totalRounds={totalRounds}
          phase="finished"
          playerFotos={playerFotos}
          onEditScore={editScore}
        />
      </div>
    </AmericanoModeShell>
  );
};

export default AmericanoDinamicoScreen;
