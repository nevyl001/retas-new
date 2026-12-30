import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAmericanoLivePublic,
  getTournamentByIdPublic,
  type FetchAmericanoLivePublicResult,
} from "../lib/database";
import type {
  AmericanoDinamicoSnapshotV1,
  AmericanoSnapshotRound,
} from "../lib/americanoDinamicoStorage";
import { loadAmericanoDinamicoSnapshot } from "../lib/americanoDinamicoStorage";
import {
  rebuildAmericanoFromSnapshot,
  resolveAmericanoRankingFromSnapshot,
  rosterFromAmericanoSnapshot,
} from "../lib/americanoSnapshotRoster";
import { computeAmericanoLiveStatsMap } from "../lib/americanoLiveStandings";
import {
  buildAmericanoPublicMatchHistoryByPlayerId,
  type AmericanoPublicMatchHistoryEntry,
} from "../lib/buildAmericanoPublicMatchHistory";
import type { UnifiedStandingStats } from "../lib/unifiedStandings";
import { americanoRoundPhaseCaption } from "../lib/americanoPhaseLabels";
import { sortByMatchCourt } from "../lib/matchCourt";
import { AMERICANO_PUBLIC_POLL_INTERVAL_MS } from "../lib/americano/publicPoll";
import {
  formatTenantDocumentTitle,
  getPodiumFinalAriaLabel,
  PublicEventNeutralLoading,
  PublicScopedBrandGate,
  useClubExperience,
  useOrganizerDisplayName,
} from "../club-experience";
import { isPubDsV2Enabled } from "../config/peds";
import { isAmericanoPublicInitialLoadPending } from "../lib/americano/americanoPublicLoadState";
import { useAmericanoLiveRealtime } from "../hooks/useAmericanoLiveRealtime";
import { useLivePlayerProfiles } from "../hooks/useLivePlayerProfiles";
import {
  livePlayerLabel,
  mergePublicPlayerNames,
} from "../lib/americano/livePlayerIdentity";
import {
  americanoInPlayRoundIndex,
  americanoRoundIsInPlay,
} from "../lib/americano/publicRoundFocus";
import { useVisiblePolling } from "../hooks/useVisiblePolling";
import {
  formatPublicEventFechaHorarioLine,
  getPublicEventScheduleStatus,
  resolvePublicEventLugar,
  resolvePublicMatchStatusVariant,
} from "../lib/public/eventScheduleStatus";
import { PublicTorneoExpressShell } from "./torneo-express/public/PublicTorneoExpressShell";
import { StatusBadge } from "./platform/StatusBadge";
import { PublicHero } from "./public/peds";
import { resolvePlayerAvatars } from "../lib/rivieraJugadores/publicPlayerAvatars";
import { PublicAmericanoMatchCard } from "./public/PublicAmericanoMatchCard";
import "./public/public-duel-match.css";
import { PublicAmericanoPodiumCard } from "./public/PublicAmericanoPodiumCard";
import { PublicAmericanoStandingsSection } from "./public/PublicAmericanoStandingsSection";
import { normalizeAmericanoRankingCriterion } from "../lib/americano/rankingCriterion";
import { PublicAmericanoPlayerPerformance } from "./public/PublicAmericanoPlayerPerformance";
import {
  PublicRivieraCelebrateBrand,
  PublicRivieraCelebrateClosing,
} from "./public/PublicRivieraCelebrateBrand";
import { buildAmericanoPodiumCelebration } from "../lib/americano/americanoPodiumCopy";
import "./public/riviera-public-americano.css";

interface PublicAmericanoViewProps {
  tournamentId: string;
}

const AmericanoPublicHeader: React.FC<{
  tournamentName: string | null;
  tournamentDescription: string | null;
  statusLabel: string;
  fechaHorario?: string | null;
  lugar?: string | null;
  nivel?: string | null;
}> = ({
  tournamentName,
  tournamentDescription,
  statusLabel,
  fechaHorario = null,
  lugar = null,
  nivel = null,
}) => {
  return (
    <header className="te-public-header te-public-header--americano te-pub-fade-in">
      <div className="te-public-header__brand">
        {/* Marca: PublicTorneoExpressShell (te-public-brand-bar) */}
        <p className="te-public-header__kicker">Americano · {statusLabel}</p>
        <h1 className="te-public-header__title te-public-header__title--event">
          {tournamentName || "Torneo Americano"}
        </h1>
        <div className="te-public-header__line" aria-hidden />
        <div className="te-public-header__meta">
          {tournamentDescription ? (
            <span className="te-public-header__categoria-pill te-public-header__categoria-pill--desc">
              {tournamentDescription}
            </span>
          ) : null}
          {nivel ? (
            <span className="te-public-header__categoria-pill">{nivel}</span>
          ) : null}
          {fechaHorario ? (
            <span className="te-public-header__subtitle">{fechaHorario}</span>
          ) : null}
          {lugar ? (
            <span className="te-public-header__subtitle">{lugar}</span>
          ) : null}
        </div>
      </div>
    </header>
  );
};

function applyFetchResult(
  prev: FetchAmericanoLivePublicResult | null,
  next: FetchAmericanoLivePublicResult
): FetchAmericanoLivePublicResult {
  if (next.status === "ok") return next;
  if (next.status === "missing_column") return next;
  if (next.status === "fetch_error") {
    if (prev?.status === "ok") return prev;
    return next;
  }
  if (next.status === "empty") {
    if (prev?.status === "ok") return prev;
    return next;
  }
  return next;
}

export const PublicAmericanoView: React.FC<PublicAmericanoViewProps> = ({
  tournamentId,
}) => {
  const [snapshot, setSnapshot] = useState<AmericanoDinamicoSnapshotV1 | null>(
    null
  );
  const [fetchStatus, setFetchStatus] =
    useState<FetchAmericanoLivePublicResult | null>(null);
  const [tournamentName, setTournamentName] = useState<string | null>(null);
  const [tournamentDescription, setTournamentDescription] = useState<
    string | null
  >(null);
  const [tournamentFinished, setTournamentFinished] = useState(false);
  const [tournamentStarted, setTournamentStarted] = useState(false);
  const [programadoEn, setProgramadoEn] = useState<string | null>(null);
  const [programadoHasta, setProgramadoHasta] = useState<string | null>(null);
  const [lugarPublico, setLugarPublico] = useState<string | null>(null);
  const [nivelPublico, setNivelPublico] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState(() => new Date());
  const [organizadorId, setOrganizadorId] = useState<string | null>(null);
  const [podiumAvatars, setPodiumAvatars] = useState<
    Record<string, string | null>
  >({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const lastMergedFetchRef =
    useRef<FetchAmericanoLivePublicResult | null>(null);
  const cancelledRef = useRef(false);
  const organizerNameForTitle = useOrganizerDisplayName(organizadorId ?? undefined);

  useEffect(() => {
    cancelledRef.current = false;
    lastMergedFetchRef.current = null;
    setFetchStatus(null);
    setSnapshot(null);
    setTournamentName(null);
    setTournamentDescription(null);
    setTournamentFinished(false);
    setTournamentStarted(false);
    setOrganizadorId(null);
    setLoadError(null);
    return () => {
      cancelledRef.current = true;
    };
  }, [tournamentId]);

  useEffect(() => {
    const defaultTitle = formatTenantDocumentTitle(
      null,
      organizerNameForTitle,
      "Americano en vivo"
    );
    document.title = formatTenantDocumentTitle(
      tournamentName,
      organizerNameForTitle,
      "Americano en vivo"
    );
    return () => {
      document.title = defaultTitle;
    };
  }, [tournamentName, organizerNameForTitle]);

  // Metadatos del torneo (nombre, descripción, flags, org): una sola vez por id.
  // Los polls posteriores solo recargan americano_live.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const tournament = await getTournamentByIdPublic(tournamentId).catch(
          () => null
        );
        if (cancelled || cancelledRef.current) return;
        if (tournament?.name) setTournamentName(tournament.name);
        const desc =
          typeof tournament?.description === "string"
            ? tournament.description.trim()
            : "";
        setTournamentDescription(desc || null);
        setTournamentFinished(!!tournament?.is_finished);
        setTournamentStarted(!!tournament?.is_started);
        setProgramadoEn(
          typeof tournament?.programado_en === "string" &&
            tournament.programado_en.trim()
            ? tournament.programado_en.trim()
            : null
        );
        setProgramadoHasta(
          typeof tournament?.programado_hasta === "string" &&
            tournament.programado_hasta.trim()
            ? tournament.programado_hasta.trim()
            : null
        );
        setLugarPublico(
          resolvePublicEventLugar({
            lugar: tournament?.lugar,
            mostrar_lugar: tournament?.mostrar_lugar,
          })
        );
        setNivelPublico(
          typeof tournament?.nivel === "string" && tournament.nivel.trim()
            ? tournament.nivel.trim()
            : null
        );
        setOrganizadorId(
          typeof tournament?.user_id === "string" ? tournament.user_id : null
        );
      } catch {
        /* metadatos opcionales; el live sigue funcionando */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tournamentId]);

  const loadLive = useCallback(async () => {
    try {
      setLoadError(null);
      const remote = await fetchAmericanoLivePublic(tournamentId);
      if (cancelledRef.current) return;

      const merged = applyFetchResult(lastMergedFetchRef.current, remote);
      lastMergedFetchRef.current = merged;
      setFetchStatus(merged);

      if (remote.status === "ok") {
        setSnapshot(remote.snapshot);
      } else if (merged.status === "ok") {
        // Mantener último snapshot válido ante respuestas vacías o errores puntuales.
      } else {
        let local: AmericanoDinamicoSnapshotV1 | null = null;
        try {
          local = loadAmericanoDinamicoSnapshot(tournamentId);
        } catch {
          local = null;
        }
        if (local) {
          setSnapshot(local);
        } else {
          setSnapshot(null);
        }
      }
    } catch (e) {
      if (cancelledRef.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(`No se pudo cargar: ${msg}`);
      let local: AmericanoDinamicoSnapshotV1 | null = null;
      try {
        local = loadAmericanoDinamicoSnapshot(tournamentId);
      } catch {
        local = null;
      }
      if (local) setSnapshot(local);
    }
  }, [tournamentId]);

  // Evita doble fetch si Realtime y el poll lento coinciden en el mismo instante.
  const lastLoadAtRef = useRef(0);
  const loadLiveDeduped = useCallback(() => {
    const now = Date.now();
    if (now - lastLoadAtRef.current < 2_000) return;
    lastLoadAtRef.current = now;
    void loadLive();
  }, [loadLive]);

  // Realtime es primario; el poll a 45s (visible) es solo respaldo lento.
  useVisiblePolling({
    callback: loadLiveDeduped,
    intervalMs: AMERICANO_PUBLIC_POLL_INTERVAL_MS,
  });

  useAmericanoLiveRealtime({
    tournamentId,
    onUpdate: loadLiveDeduped,
    enabled: true,
  });

  useEffect(() => {
    const id = window.setInterval(() => setClockNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const roundMatchesSorted = (round: AmericanoSnapshotRound) =>
    sortByMatchCourt(round.matches);

  const roundFullyScored = (round: AmericanoSnapshotRound) =>
    round.matches.length > 0 &&
    round.matches.every(
      (m) => typeof m.scoreA === "number" && typeof m.scoreB === "number"
    );

  const totalForPhaseLabels = (() => {
    if (!snapshot) return 0;
    if (snapshot.totalRounds != null && snapshot.totalRounds > 0) {
      return snapshot.totalRounds;
    }
    if (
      snapshot.tournamentPhase === "finished" &&
      snapshot.rounds.length > 0
    ) {
      return Math.max(...snapshot.rounds.map((r) => r.roundNumber));
    }
    return 0;
  })();

  const rankedRows = React.useMemo(
    () => (snapshot ? resolveAmericanoRankingFromSnapshot(snapshot) : []),
    [snapshot]
  );

  const liveStatsMap = useMemo(() => {
    if (!snapshot) {
      return new Map<string, UnifiedStandingStats>();
    }
    const roster = rosterFromAmericanoSnapshot(snapshot);
    const rebuilt = rebuildAmericanoFromSnapshot(snapshot);
    const fromRounds = computeAmericanoLiveStatsMap(
      roster,
      rebuilt?.rounds ?? []
    );
    // Alinea FAV/CON/PJ con el ranking resuelto cuando éste trae la última
    // ronda y el blob de rounds todavía no.
    const patched = new Map(fromRounds);
    for (const row of rankedRows) {
      const live = patched.get(row.id);
      const rowPj = row.stats.gamesPlayed ?? 0;
      if (!live) {
        patched.set(row.id, {
          pj: rowPj,
          pg: 0,
          pe: 0,
          pp: 0,
          ptsFav: row.stats.pointsFor,
          ptsCon: row.stats.pointsAgainst,
          puntos: 0,
        });
        continue;
      }
      if (rowPj > live.pj) {
        patched.set(row.id, {
          ...live,
          pj: rowPj,
          ptsFav: row.stats.pointsFor,
          ptsCon: row.stats.pointsAgainst,
        });
      }
    }
    return patched;
  }, [snapshot, rankedRows]);

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const selectedStanding = useMemo(() => {
    if (!selectedPlayerId) return null;
    const index = rankedRows.findIndex((r) => r.id === selectedPlayerId);
    if (index < 0) return null;
    return { row: rankedRows[index], position: index + 1 };
  }, [selectedPlayerId, rankedRows]);

  const showFinishedPodium =
    rankedRows.length > 0 &&
    !!snapshot &&
    (snapshot.tournamentPhase === "finished" || tournamentFinished);

  const podiumPlayers = React.useMemo(
    () => rankedRows.slice(0, 3),
    [rankedRows]
  );

  const podiumCelebration = React.useMemo(
    () => buildAmericanoPodiumCelebration(tournamentName),
    [tournamentName]
  );

  const snapshotPlayerEntries = React.useMemo(() => {
    if (!snapshot) return [];
    const seen = new Set<string>();
    const entries: { id: string; name: string }[] = [];
    const add = (id: string, name: string) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      entries.push({ id, name });
    };
    for (const round of snapshot.rounds) {
      for (const m of round.matches) {
        add(m.teamA[0].id, m.teamA[0].name);
        add(m.teamA[1].id, m.teamA[1].name);
        add(m.teamB[0].id, m.teamB[0].name);
        add(m.teamB[1].id, m.teamB[1].name);
      }
      for (const p of round.benchPlayers) {
        add(p.id, p.name);
      }
    }
    return entries;
  }, [snapshot]);

  const liveProfiles = useLivePlayerProfiles(
    organizadorId,
    snapshotPlayerEntries,
    { publicOnly: true }
  );
  const playerRatings = useMemo(() => {
    const ratings: Record<string, number> = {};
    for (const entry of snapshotPlayerEntries) {
      const rating = liveProfiles[entry.id]?.rating;
      if (rating != null && Number.isFinite(rating)) ratings[entry.id] = rating;
    }
    return ratings;
  }, [liveProfiles, snapshotPlayerEntries]);
  const playerFotos = useMemo(() => {
    const fotos: Record<string, string | null> = {};
    for (const entry of snapshotPlayerEntries) {
      fotos[entry.id] = liveProfiles[entry.id]?.fotoUrl ?? null;
    }
    return fotos;
  }, [liveProfiles, snapshotPlayerEntries]);
  const playerNames = useMemo(() => {
    const live: Record<string, string> = {};
    for (const entry of snapshotPlayerEntries) {
      const nombre = liveProfiles[entry.id]?.nombre?.trim();
      if (nombre) live[entry.id] = nombre;
    }
    const roster = snapshot?.roster?.length
      ? snapshot.roster
      : (snapshot?.ranking ?? []);
    return mergePublicPlayerNames({ roster, live });
  }, [snapshot, liveProfiles, snapshotPlayerEntries]);

  const matchHistoryByPlayerId = useMemo(() => {
    if (!snapshot || rankedRows.length === 0) {
      return new Map<string, AmericanoPublicMatchHistoryEntry[]>();
    }
    return buildAmericanoPublicMatchHistoryByPlayerId(
      rankedRows.map((r) => r.id),
      snapshot.rounds,
      playerNames
    );
  }, [snapshot, rankedRows, playerNames]);

  useEffect(() => {
    if (!organizadorId || podiumPlayers.length === 0) {
      setPodiumAvatars({});
      return;
    }
    // Reutilizar fotos ya resueltas del roster cuando existan.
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
    let cancelled = false;
    void resolvePlayerAvatars(
      organizadorId,
      podiumPlayers.map((p) => ({ id: p.id, name: p.name })),
      { publicOnly: true }
    ).then((map) => {
      if (!cancelled) setPodiumAvatars(map);
    });
    return () => {
      cancelled = true;
    };
  }, [organizadorId, podiumPlayers, playerFotos]);

  const eventScheduleStatus = getPublicEventScheduleStatus(
    {
      programado_en: programadoEn,
      programado_hasta: programadoHasta,
      is_finished: showFinishedPodium || tournamentFinished,
    },
    clockNow
  );
  const fechaHorarioLine = formatPublicEventFechaHorarioLine(
    programadoEn,
    programadoHasta
  );
  const heroMeta = "Americano";

  return (
    <PublicTorneoExpressShell
      className="te-public--americano te-public--americano-wide"
      organizadorId={organizadorId}
    >
      <AmericanoPublicBody
        organizadorId={organizadorId}
        fetchStatus={fetchStatus}
        snapshot={snapshot}
        loadError={loadError}
        tournamentName={tournamentName}
        tournamentDescription={tournamentDescription}
        tournamentFinished={tournamentFinished}
        tournamentStarted={tournamentStarted}
        nivelPublico={nivelPublico}
        lugarPublico={lugarPublico}
        eventScheduleStatus={eventScheduleStatus}
        fechaHorarioLine={fechaHorarioLine}
        heroMeta={heroMeta}
        rankedRows={rankedRows}
        showFinishedPodium={showFinishedPodium}
        podiumCelebration={podiumCelebration}
        podiumAvatars={podiumAvatars}
        playerRatings={playerRatings}
        playerFotos={playerFotos}
        playerNames={playerNames}
        liveStatsMap={liveStatsMap}
        matchHistoryByPlayerId={matchHistoryByPlayerId}
        selectedStanding={selectedStanding}
        onPlayerSelect={setSelectedPlayerId}
        totalForPhaseLabels={totalForPhaseLabels}
        roundMatchesSorted={roundMatchesSorted}
        roundFullyScored={roundFullyScored}
      />
    </PublicTorneoExpressShell>
  );
};

type AmericanoRankedRow = ReturnType<
  typeof resolveAmericanoRankingFromSnapshot
>[number];

type AmericanoPublicBodyProps = {
  organizadorId: string | null;
  fetchStatus: FetchAmericanoLivePublicResult | null;
  snapshot: AmericanoDinamicoSnapshotV1 | null;
  loadError: string | null;
  tournamentName: string | null;
  tournamentDescription: string | null;
  tournamentFinished: boolean;
  tournamentStarted: boolean;
  nivelPublico: string | null;
  lugarPublico: string | null;
  eventScheduleStatus: ReturnType<typeof getPublicEventScheduleStatus>;
  fechaHorarioLine: string | null;
  heroMeta: string;
  rankedRows: ReturnType<typeof resolveAmericanoRankingFromSnapshot>;
  showFinishedPodium: boolean;
  podiumCelebration: ReturnType<typeof buildAmericanoPodiumCelebration>;
  podiumAvatars: Record<string, string | null>;
  playerRatings: Record<string, number>;
  playerFotos: Record<string, string | null>;
  playerNames: Record<string, string>;
  liveStatsMap: Map<string, UnifiedStandingStats>;
  matchHistoryByPlayerId: Map<string, AmericanoPublicMatchHistoryEntry[]>;
  selectedStanding: { row: AmericanoRankedRow; position: number } | null;
  onPlayerSelect: (playerId: string | null) => void;
  totalForPhaseLabels: number;
  roundMatchesSorted: (round: AmericanoSnapshotRound) => AmericanoSnapshotRound["matches"];
  roundFullyScored: (round: AmericanoSnapshotRound) => boolean;
};

const AmericanoPublicBody: React.FC<AmericanoPublicBodyProps> = ({
  organizadorId,
  fetchStatus,
  snapshot,
  loadError,
  tournamentName,
  tournamentDescription,
  tournamentStarted,
  nivelPublico,
  lugarPublico,
  eventScheduleStatus,
  fechaHorarioLine,
  heroMeta,
  rankedRows,
  showFinishedPodium,
  podiumCelebration,
  podiumAvatars,
  playerRatings,
  playerFotos,
  playerNames,
  liveStatsMap,
  matchHistoryByPlayerId,
  selectedStanding,
  onPlayerSelect,
  totalForPhaseLabels,
  roundMatchesSorted,
  roundFullyScored,
}) => {
  const nameOf = (id: string, fallback: string) =>
    livePlayerLabel(playerNames, id, fallback);
  const { isClubBranded } = useClubExperience();
  const organizerName = useOrganizerDisplayName(organizadorId ?? undefined);
  const initialLoadPending = isAmericanoPublicInitialLoadPending(
    fetchStatus,
    snapshot
  );
  const rounds = snapshot?.rounds ?? [];
  const rankingCriterion = normalizeAmericanoRankingCriterion(
    snapshot?.rankingCriterion
  );
  const podiumStatLabel = (row: AmericanoRankedRow): string | null => {
    if (rankingCriterion === "pg_fav_dif") {
      const wins = liveStatsMap.get(row.id)?.pg ?? 0;
      return `${wins} ${wins === 1 ? "victoria" : "victorias"}`;
    }
    return Number.isFinite(row.stats.pointsFor)
      ? `${row.stats.pointsFor} pts`
      : null;
  };
  const inPlayRoundIndex = americanoInPlayRoundIndex(rounds);
  const [selectedRoundIndex, setSelectedRoundIndex] = useState(inPlayRoundIndex);
  const followedInPlayRef = useRef(inPlayRoundIndex);

  useEffect(() => {
    if (followedInPlayRef.current === inPlayRoundIndex) return;
    followedInPlayRef.current = inPlayRoundIndex;
    setSelectedRoundIndex(inPlayRoundIndex);
  }, [inPlayRoundIndex]);

  return (
    <PublicScopedBrandGate message="Cargando Americano…">
      {initialLoadPending ? (
        <PublicEventNeutralLoading message="Cargando marcador en vivo…" />
      ) : (
        <>
      {isPubDsV2Enabled ? (
        <PublicHero
          className="peds-hero--americano-compact"
          estado={
            <StatusBadge variant={eventScheduleStatus.tone}>
              {eventScheduleStatus.label}
            </StatusBadge>
          }
          nombreEvento={tournamentName || "Torneo Americano"}
          club={isClubBranded ? organizerName : undefined}
          descripcion={tournamentDescription || undefined}
          nivel={nivelPublico || undefined}
          fecha={fechaHorarioLine || undefined}
          lugar={lugarPublico || undefined}
          meta={heroMeta}
        />
      ) : (
        <AmericanoPublicHeader
          tournamentName={tournamentName}
          tournamentDescription={tournamentDescription}
          statusLabel={eventScheduleStatus.label}
          fechaHorario={fechaHorarioLine}
          lugar={lugarPublico}
          nivel={nivelPublico}
        />
      )}

      {loadError && (
        <div className="te-public-error te-public-error-block te-pub-fade-in">
          {loadError}
        </div>
      )}

      {!loadError &&
        fetchStatus?.status === "missing_column" &&
        !snapshot && (
          <div className="te-public-error te-public-error-block te-pub-fade-in">
            <p>
              <strong>
                No se puede mostrar el Americano en vivo desde internet.
              </strong>
            </p>
            <p className="te-public-empty">
              En móvil (y en cualquier otro dispositivo) esta pantalla solo lee
              datos guardados en <strong>Supabase</strong>, no el navegador del
              organizador.
            </p>
            <p className="te-public-empty">
              Falta la columna <code>americano_live</code> en la tabla{" "}
              <code>tournament_public_config</code> (Supabase). Añádela en el
              esquema y vuelve a abrir el Americano en el móvil del organizador
              unos segundos para que se publique el marcador.
            </p>
          </div>
        )}

      {!loadError &&
        fetchStatus?.status === "fetch_error" &&
        !snapshot && (
          <div className="te-public-error te-public-error-block te-pub-fade-in">
            <p>
              <strong>No se pudo leer la publicación.</strong>{" "}
              {fetchStatus.message}
            </p>
            <p className="te-public-empty">
              Revisa la URL del proyecto Supabase, la tabla{" "}
              <code>tournament_public_config</code> y las políticas RLS (debe
              permitir <code>SELECT</code> a <code>anon</code>).
            </p>
          </div>
        )}

      {!loadError &&
        fetchStatus?.status === "empty" &&
        !snapshot && (
          <section className="te-public-section te-pub-fade-in">
            <p className="te-public-empty">
              <strong>Aún no hay datos publicados</strong> para este torneo en
              internet.
            </p>
            <p className="te-public-empty">
              La vista pública <strong>no</strong> lee el mismo móvil u ordenador
              del organizador: solo muestra lo que esté guardado en la nube
              (Supabase).
            </p>
            {tournamentStarted ? (
              <p className="te-public-empty">
                Esta reta consta como <strong>iniciada</strong>, pero no hay
                marcador publicado. Si ya ejecutaste el torneo, revisa en
                Supabase la columna <code>americano_live</code> y en el
                dispositivo del organizador la consola por errores de{" "}
                <code>upsert</code> (sesión cerrada o permisos RLS).
              </p>
            ) : (
              <p className="te-public-empty">
                El organizador debe tener abierto el Americano de esta reta (URL
                con <code>?tournamentId=…</code>), pulsar{" "}
                <strong>Iniciar torneo</strong> y esperar unos segundos a que se
                suba el estado.
              </p>
            )}
          </section>
        )}

      {snapshot && (
        <>
          {snapshot.rounds.length > 0 && (() => {
            const roundIdx = Math.min(
              Math.max(selectedRoundIndex, 0),
              snapshot.rounds.length - 1
            );
            const round = snapshot.rounds[roundIdx]!;
            const roundInPlay = americanoRoundIsInPlay(snapshot.rounds, roundIdx);
            const matches = roundMatchesSorted(round);
            const phaseCaption = americanoRoundPhaseCaption(
              round,
              totalForPhaseLabels
            );
            const roundAllScored = roundFullyScored(round);
            const roundStatusLabel = roundAllScored
              ? "Completada"
              : roundInPlay
                ? "En juego"
                : phaseCaption || "Pendiente";
            const matchCount = matches.length;
            const courtsInRound = new Set(
              matches
                .map((m) => m.court)
                .filter((c) => c != null && String(c).trim() !== "")
                .map((c) => String(c))
            ).size;
            const courtsMeta = Math.max(1, courtsInRound || matchCount);
            const matchGridCountClass =
              matchCount === 1
                ? "te-pub-matches-grid--one te-pub-matches-grid--few"
                : matchCount === 2
                  ? "te-pub-matches-grid--two te-pub-matches-grid--few"
                  : matchCount === 3
                    ? "te-pub-matches-grid--three"
                    : "te-pub-matches-grid--many";
            const showRoundTabs = snapshot.rounds.length > 1;

            return (
              <section
                key={`${round.roundNumber}-${round.phase}-${roundIdx}`}
                className="te-public-section te-pub-fade-in am-pub-round-stage"
              >
                {showRoundTabs ? (
                  <>
                    <div
                      className="am-pub-round-nav"
                      role="tablist"
                      aria-label="Seleccionar ronda"
                    >
                      <h2 className="am-pub-round-head__title am-pub-round-head__title--sr-only">
                        Ronda {round.roundNumber}
                      </h2>
                      <div className="am-pub-round-nav__track">
                        {snapshot.rounds.map((item, index) => {
                          const itemDone = roundFullyScored(item);
                          const itemLive = americanoRoundIsInPlay(
                            snapshot.rounds,
                            index
                          );
                          const statusLabel = itemLive
                            ? "en juego"
                            : itemDone
                              ? "completada"
                              : "pendiente";
                          return (
                            <button
                              key={item.roundNumber}
                              type="button"
                              role="tab"
                              aria-selected={index === roundIdx}
                              aria-label={`Ronda ${item.roundNumber}, ${statusLabel}`}
                              className={[
                                "am-pub-round-nav__btn",
                                index === roundIdx ? "is-active" : "",
                                itemLive ? "is-live" : "",
                                itemDone ? "is-done" : "",
                                !itemLive && !itemDone ? "is-pending" : "",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              onClick={() => setSelectedRoundIndex(index)}
                            >
                              <span className="am-pub-round-nav__label">
                                Ronda {item.roundNumber}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <p className="am-pub-round-meta am-pub-round-meta--centered">
                      <span>{roundStatusLabel}</span>
                      <span aria-hidden>·</span>
                      <span>
                        {matchCount} partido{matchCount === 1 ? "" : "s"}
                      </span>
                      <span aria-hidden>·</span>
                      <span>
                        {courtsMeta} cancha{courtsMeta === 1 ? "" : "s"}
                      </span>
                    </p>
                  </>
                ) : (
                  <div className="am-pub-round-toolbar">
                    <div className="am-pub-round-head am-pub-round-head--inline">
                      <div className="am-pub-round-head__copy">
                        <h2 className="am-pub-round-head__title">
                          Ronda {round.roundNumber}
                        </h2>
                        <p className="am-pub-round-head__status">
                          {roundStatusLabel}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {round.benchPlayers.length > 0 && (
                  <p className="te-public-bench">
                    <strong>Descansan:</strong>{" "}
                    {round.benchPlayers
                      .map((p) => nameOf(p.id, p.name))
                      .join(", ")}
                  </p>
                )}

                <div
                  className={`te-pub-matches-grid te-pub-matches-grid--wide ${matchGridCountClass}`}
                >
                  {matches.map((m, matchIdx) => {
                    const played =
                      typeof m.scoreA === "number" &&
                      typeof m.scoreB === "number";
                    const matchScheduleStatus = played
                      ? "played"
                      : roundInPlay
                        ? "playing"
                        : resolvePublicMatchStatusVariant({
                            matchFinished: false,
                            eventPhase: eventScheduleStatus.phase,
                          });

                    return (
                      <PublicAmericanoMatchCard
                        key={m.id}
                        match={m}
                        live={roundInPlay && !played}
                        scheduleStatus={matchScheduleStatus}
                        index={matchIdx}
                        playerRatings={playerRatings}
                        playerFotos={playerFotos}
                        playerNames={playerNames}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })()}

          {showFinishedPodium && (
            <section
              className="te-public-section ro-pub-celebrate ro-pub-celebrate--podium am-pub-podium te-pub-fade-in"
              aria-label={getPodiumFinalAriaLabel(organizerName)}
            >
              <div className="ro-pub-celebrate__inner am-pub-podium__inner">
                <PublicRivieraCelebrateBrand
                  logoOnly
                  tagline={podiumCelebration.tagline}
                />
                <span className="ro-pub-celebrate__badge am-pub-podium__badge">
                  {podiumCelebration.statusBadge}
                </span>
                <h2 className="ro-pub-celebrate__headline am-pub-podium__headline">
                  {podiumCelebration.headline}
                </h2>
                <h3 className="te-public-podium__title am-pub-podium__title">
                  {podiumCelebration.title}
                </h3>
                <p className="ro-pub-celebrate__motivational am-pub-podium__message">
                  {podiumCelebration.message}
                </p>
                <div className="te-public-podium__grid am-pub-podium__grid">
                  {rankedRows[0] && (
                    <PublicAmericanoPodiumCard
                      portrait
                      rank={1}
                      name={nameOf(rankedRows[0].id, rankedRows[0].name)}
                      fotoUrl={podiumAvatars[rankedRows[0].id]}
                      statLabel={podiumStatLabel(rankedRows[0])}
                    />
                  )}
                  {rankedRows[1] && (
                    <PublicAmericanoPodiumCard
                      portrait
                      rank={2}
                      name={nameOf(rankedRows[1].id, rankedRows[1].name)}
                      fotoUrl={podiumAvatars[rankedRows[1].id]}
                      animationDelay="0.08s"
                      statLabel={podiumStatLabel(rankedRows[1])}
                    />
                  )}
                  {rankedRows[2] && (
                    <PublicAmericanoPodiumCard
                      portrait
                      rank={3}
                      name={nameOf(rankedRows[2].id, rankedRows[2].name)}
                      fotoUrl={podiumAvatars[rankedRows[2].id]}
                      animationDelay="0.12s"
                      statLabel={podiumStatLabel(rankedRows[2])}
                    />
                  )}
                </div>
                <PublicRivieraCelebrateClosing
                  torneoNombre={tournamentName ?? undefined}
                />
              </div>
            </section>
          )}

          {rankedRows.length > 0 && (
            <PublicAmericanoStandingsSection
              rows={rankedRows.map((row) => ({
                ...row,
                name: nameOf(row.id, row.name),
              }))}
              isFinished={showFinishedPodium}
              playerFotos={playerFotos}
              liveStatsMap={liveStatsMap}
              onPlayerSelect={onPlayerSelect}
              criterion={rankingCriterion}
            />
          )}
        </>
      )}

      {selectedStanding ? (
        <PublicAmericanoPlayerPerformance
          open
          onClose={() => onPlayerSelect(null)}
          playerName={nameOf(
            selectedStanding.row.id,
            selectedStanding.row.name
          )}
          position={selectedStanding.position}
          fotoUrl={playerFotos[selectedStanding.row.id]}
          eventName={tournamentName}
          clubName={isClubBranded ? organizerName : null}
          isFinished={showFinishedPodium}
          stats={liveStatsMap.get(selectedStanding.row.id) ?? null}
          gamesPlayed={selectedStanding.row.stats.gamesPlayed}
          pointsFor={selectedStanding.row.stats.pointsFor}
          pointsAgainst={selectedStanding.row.stats.pointsAgainst}
          history={matchHistoryByPlayerId.get(selectedStanding.row.id) ?? []}
        />
      ) : null}

      <footer className="te-public-sync-footer te-pub-fade-in" aria-live="polite">
        <p className="te-public-sync-footer__line">
          {snapshot?.savedAt ? (
            <>
              Actualización en tiempo real · Última actualización:{" "}
              {new Date(snapshot.savedAt).toLocaleString()}
            </>
          ) : (
            "Actualización en tiempo real"
          )}
        </p>
      </footer>
        </>
      )}
    </PublicScopedBrandGate>
  );
};

export default PublicAmericanoView;
