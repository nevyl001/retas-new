import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ClubExperienceScope,
  PublicEventBrandIdentity,
  PublicEventNeutralLoading,
  PublicScopedBrandGate,
  useOrganizerDisplayName,
} from "../../../club-experience";
import { isPubDsV2Enabled } from "../../../config/peds";
import { useLigaRealtime } from "../../../hooks/useLigaRealtime";
import { useVisiblePolling } from "../../../hooks/useVisiblePolling";
import { honorResolution, rankFlexSeason } from "../../../lib/liga/flex/season";
import { aplicarRatingsPendientesFlex } from "../../../lib/rivieraJugadores/aplicarRatingPartido";
import { rankFlexJornada } from "../../../lib/liga/flex/standings";
import { resolveCostoJornada } from "../../../lib/liga/flex/costoJornada";
import { flexPublicJornadaEstado } from "../../../lib/liga/flex/publicView";
import {
  LIGA_FLEX_PUBLIC_LIVE_POLL_INTERVAL_MS,
  LIGA_PUBLIC_POLL_INTERVAL_MS,
} from "../../../lib/liga/publicPoll";
import {
  flexPublicFocusRound,
  flexPublicLiveJornadaNumero,
  shouldFollowFlexPublicJornada,
} from "../../../lib/liga/flex/publicLiveFocus";
import { resolveLigaJugadorPublicProfiles } from "../../../lib/liga/publicParejaAvatars";
import type {
  LigaDetalle,
  LigaJornada,
  LigaJornadaPareja,
  LigaPartido,
} from "../../../lib/liga/types";
import { isFlexLeague } from "../../../lib/liga/ligaModalidad";
import {
  loadFlexLeague,
  type FlexBundle,
} from "../../../services/ligaFlexService";
import { resolveFlexJornadaCupo } from "../../../lib/liga/flex/cupo";
import { getLigaById, publicLigaUrl } from "../../../services/ligaService";
import { navigateLiga, publicLigaJornadaPath } from "../ligaNav";
import { PublicModeShell } from "../../platform/PublicModeShell";
import { StatusBadge } from "../../platform/StatusBadge";
import { PublicHero } from "../../public/peds";
import { buildPublicJugadorByRivieraIdPath } from "../../jugadores/jugadoresPublicNav";
import { RIVIERA_ISOTIPO_SRC } from "../../jugadores/JugadorPhotoFallback";
import { isPhotographicSplitVsFoto } from "../jornada-public/ligaJornadaMatchNames";
import {
  fechaCorta,
  FlexNeutralAvatar,
  horarioFlex,
  playerInitials,
  useFlexPublicTitle,
} from "./flexPublicUi";
import { FlexPublicLiveBoard } from "./FlexPublicLiveBoard";
import { FlexPublicConvocatoria } from "./FlexPublicConvocatoria";
import {
  FlexPublicWinnersClose,
  type FlexWinnersPodiumPlayer,
} from "./FlexPublicWinnersClose";
import { FlexPublicGeneralStandings } from "./FlexPublicGeneralStandings";
import "../liga-public-pantalla.css";
import "../liga-public-premium-2026.css";
import "./flex-public-jornada.css";
import "./flex-public-convocatoria.css";

type PublicProfile = {
  fotoUrl: string | null;
  rivieraId?: string | null;
  rating?: number | null;
};

export type FlexJornadaStandingRow = {
  jugadorId: string;
  posicion: number;
  puntos: number;
  partidos: number;
  ganados: number;
  gamesFavor: number;
  gamesContra: number;
};

/** Orden de la grilla: quien va sumando en la jornada queda arriba. */
export function orderParticipantsByJornadaStanding(
  ids: readonly string[],
  standingByPlayer: ReadonlyMap<string, { posicion: number }>
): string[] {
  return [...ids].sort((a, b) => {
    const left = standingByPlayer.get(a)?.posicion;
    const right = standingByPlayer.get(b)?.posicion;
    if (left != null && right != null && left !== right) return left - right;
    if (left != null) return -1;
    if (right != null) return 1;
    return 0;
  });
}

export type FlexRoundVisualState = "confirmada" | "actual" | "pendiente";

export type FlexRoundNavItem = {
  ronda: number;
  estado: FlexRoundVisualState;
  hasPartidos: boolean;
};

type FlexPublicViewTab = "jornada" | "general";

function readInitialFlexPublicTab(): FlexPublicViewTab {
  if (typeof window === "undefined") return "jornada";
  try {
    const param = new URLSearchParams(window.location.search).get("tab");
    return param === "general" ? "general" : "jornada";
  } catch {
    return "jornada";
  }
}

function syncFlexPublicTabQuery(nextTab: FlexPublicViewTab): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (nextTab === "general") {
      url.searchParams.set("tab", "general");
    } else {
      url.searchParams.delete("tab");
    }
    const nextRelative = `${url.pathname}${url.search}${url.hash}`;
    const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextRelative !== currentRelative) {
      window.history.replaceState(window.history.state, "", nextRelative);
    }
  } catch {
    // Entornos sin History API modificable mantienen el estado local sin error.
  }
}

function roundVisualStateLabel(estado: FlexRoundVisualState): string {
  if (estado === "confirmada") return "Confirmada";
  if (estado === "actual") return "Actual";
  return "Pendiente";
}

export const FlexPublicPantallaPage: React.FC<{
  ligaId: string;
  numero: number;
}> = ({ ligaId, numero }) => {
  const [detalle, setDetalle] = useState<LigaDetalle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = React.useCallback(async () => {
    try {
      const next = await getLigaById(ligaId, true);
      setDetalle(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No disponible");
    }
  }, [ligaId]);
  useVisiblePolling({
    callback: load,
    intervalMs: LIGA_PUBLIC_POLL_INTERVAL_MS,
    enabled: !detalle,
  });

  if (!detalle) {
    return (
      <ClubExperienceScope organizadorId={null} pendingUntilOrganizador>
        <PublicEventNeutralLoading message={error ?? "Cargando jornada…"} />
      </ClubExperienceScope>
    );
  }
  if (!isFlexLeague(detalle.modalidad)) {
    return (
      <ClubExperienceScope organizadorId={detalle.organizador_id}>
        <PublicScopedBrandGate message="Cargando jornada…">
          <div className="liga-pantalla App--public-full-width ro-public-view ro-surface-dark">
            <PublicModeShell className="liga-pantalla__inner">
              <p className="liga-pantalla__loading">
                Esta vista es de Riviera Flex League.
              </p>
            </PublicModeShell>
          </div>
        </PublicScopedBrandGate>
      </ClubExperienceScope>
    );
  }
  return <FlexPublicJornada detalle={detalle} numero={numero} pantalla />;
};

export const FlexPublicJornada: React.FC<{
  detalle: LigaDetalle;
  numero: number;
  pantalla?: boolean;
}> = ({ detalle, numero, pantalla = false }) => (
  <ClubExperienceScope
    organizadorId={detalle.organizador_id}
    pendingUntilOrganizador
  >
    <FlexPublicJornadaBody
      detalle={detalle}
      numero={numero}
      pantalla={pantalla}
    />
  </ClubExperienceScope>
);

const FlexPublicJornadaBody: React.FC<{
  detalle: LigaDetalle;
  numero: number;
  pantalla: boolean;
}> = ({ detalle: initialDetalle, numero, pantalla }) => {
  const [freshDetalle, setFreshDetalle] = useState<LigaDetalle | null>(null);
  const detalle =
    freshDetalle?.id === initialDetalle.id ? freshDetalle : initialDetalle;
  const club = useOrganizerDisplayName(detalle.organizador_id);
  const jornada =
    detalle.jornadas.find((item) => item.numero === numero) ?? null;
  const [bundle, setBundle] = useState<FlexBundle | null>(null);
  const [profiles, setProfiles] = useState<Record<string, PublicProfile>>({});
  const [ratingGeneration, setRatingGeneration] = useState(0);
  const [round, setRound] = useState<{ ronda: number; focus: number | null } | null>(null);
  const [dataStale, setDataStale] = useState(false);
  const [activeTab, setActiveTab] = useState<FlexPublicViewTab>(readInitialFlexPublicTab);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const reloadSeq = useRef(0);
  const followLiveRef = useRef(false);
  const followArmedRef = useRef(false);

  const handleSelectTab = React.useCallback((nextTab: FlexPublicViewTab) => {
    setActiveTab(nextTab);
    syncFlexPublicTabQuery(nextTab);
  }, []);

  const handleTabsKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const nextTab: FlexPublicViewTab =
          activeTab === "jornada" ? "general" : "jornada";
        handleSelectTab(nextTab);
        const nextId =
          nextTab === "jornada" ? "flex-pub-tab-jornada" : "flex-pub-tab-general";
        document.getElementById(nextId)?.focus();
      }
    },
    [activeTab, handleSelectTab]
  );

  useFlexPublicTitle(
    jornada
      ? `Jornada ${jornada.numero} · ${detalle.nombre}`
      : `${detalle.nombre} · Riviera Flex League`
  );

  const reload = React.useCallback(async () => {
    const seq = ++reloadSeq.current;
    const [nextBundle, nextDetalle] = await Promise.allSettled([
      loadFlexLeague(detalle.id),
      getLigaById(detalle.id, true),
    ]);
    if (seq !== reloadSeq.current) return;
    if (nextBundle.status === "fulfilled") setBundle(nextBundle.value);
    if (nextDetalle.status === "fulfilled" && nextDetalle.value) {
      setFreshDetalle(nextDetalle.value);
    }
    setDataStale(
      nextBundle.status === "rejected" || nextDetalle.status === "rejected"
    );
  }, [detalle.id]);

  useVisiblePolling({
    callback: reload,
    intervalMs:
      jornada?.estado === "completed"
        ? LIGA_PUBLIC_POLL_INTERVAL_MS
        : LIGA_FLEX_PUBLIC_LIVE_POLL_INTERVAL_MS,
  });

  const jornadaIdsForRealtime = useMemo(
    () => detalle.jornadas.map((item) => item.id),
    [detalle.jornadas]
  );
  useLigaRealtime({
    ligaId: detalle.id,
    jornadaIds: jornadaIdsForRealtime,
    onUpdate: () => {
      void reload();
    },
    enabled: jornadaIdsForRealtime.length > 0,
  });

  useEffect(() => {
    if (!jornada || followArmedRef.current) return;
    followArmedRef.current = true;
    followLiveRef.current = jornada.estado !== "completed";
  }, [jornada]);

  useEffect(() => {
    if (!jornada) return;
    const liveNumero = flexPublicLiveJornadaNumero(detalle.jornadas);
    if (
      !shouldFollowFlexPublicJornada({
        followingLive: followLiveRef.current,
        viewedNumero: numero,
        liveNumero,
      })
    ) {
      return;
    }
    const base = publicLigaJornadaPath(detalle.id, liveNumero!);
    const path = pantalla ? `${base}/pantalla` : base;
    const search = typeof window !== "undefined" ? window.location.search : "";
    navigateLiga(`${path}${search}`);
  }, [detalle.id, detalle.jornadas, jornada, numero, pantalla]);

  useEffect(() => {
    void reload();
  }, [reload, jornada?.estado]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const player of detalle.jugadores) map.set(player.id, player.nombre);
    for (const row of detalle.inscripciones) {
      if (row.jugador?.nombre) map.set(row.jugador_id, row.jugador.nombre);
    }
    for (const pareja of jornada?.parejas ?? []) {
      if (pareja.jugador1?.nombre) {
        map.set(pareja.jugador1_id, pareja.jugador1.nombre);
      }
      if (pareja.jugador2?.nombre) {
        map.set(pareja.jugador2_id, pareja.jugador2.nombre);
      }
    }
    return map;
  }, [detalle, jornada]);

  const ids = useMemo(() => {
    const all = new Set(names.keys());
    if (jornada) {
      for (const id of bundle?.participantes[jornada.id] ?? []) all.add(id);
      for (const id of bundle?.reservas?.[jornada.id] ?? []) all.add(id);
    }
    return Array.from(all);
  }, [names, jornada, bundle?.participantes, bundle?.reservas]);
  const idsKey = useMemo(() => ids.slice().sort().join("|"), [ids]);
  useEffect(() => {
    if (!idsKey) {
      setProfiles({});
      return;
    }
    let active = true;
    const entries = idsKey.split("|").map((id) => ({
      id,
      name: names.get(id) ?? "Jugador",
    }));
    void resolveLigaJugadorPublicProfiles(
      detalle.organizador_id ?? "",
      entries,
      { publicOnly: true }
    ).then((next) => {
      if (active) setProfiles(next);
    });
    return () => {
      active = false;
    };
    // names se lee al montar el efecto; idsKey evita refetch por nueva Map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalle.organizador_id, idsKey, ratingGeneration]);

  useEffect(() => {
    const organizadorId = detalle.organizador_id;
    if (!organizadorId) return;
    let active = true;
    void aplicarRatingsPendientesFlex(detalle.id, organizadorId)
      .then((applied) => {
        if (active && applied) setRatingGeneration((current) => current + 1);
      })
      .catch((error) => {
        console.warn("[rating] flex pendientes:", error);
      });
    return () => {
      active = false;
    };
  }, [detalle.id, detalle.organizador_id]);

  const fallbackParticipantIds = useMemo(
    () =>
      Array.from(
        new Set(
          (jornada?.parejas ?? [])
            .flatMap((pareja) => [pareja.jugador1_id, pareja.jugador2_id])
            .filter((id): id is string => Boolean(id))
        )
      ),
    [jornada?.parejas]
  );

  const convocados = useMemo(() => {
    const fromBundle = jornada ? bundle?.participantes[jornada.id] ?? [] : [];
    return fromBundle.length > 0 ? fromBundle : fallbackParticipantIds;
  }, [bundle?.participantes, jornada, fallbackParticipantIds]);

  const provisionalRows = useMemo(
    () =>
      jornada
        ? computeFlexJornadaProvisionalStandings(jornada, names, convocados)
        : [],
    [jornada, names, convocados]
  );

  const official = jornada?.estado === "completed";
  const posiciones = useMemo(
    () =>
      jornada
        ? (bundle?.posiciones ?? [])
            .filter((row) => row.jornadaId === jornada.id)
            .sort((a, b) => a.posicion - b.posicion)
        : [],
    [bundle?.posiciones, jornada]
  );

  const matchTallies = useMemo(
    () => (jornada ? tallyScoredMatches(jornada) : new Map()),
    [jornada]
  );

  const standingRows: FlexJornadaStandingRow[] = useMemo(
    () =>
      official && posiciones.length > 0
        ? posiciones.map((row) => {
            const tally = matchTallies.get(row.jugadorId);
            return {
              jugadorId: row.jugadorId,
              posicion: row.posicion,
              puntos: row.puntos,
              partidos: row.partidos,
              ganados: tally?.ganados ?? 0,
              gamesFavor: row.gamesFavor,
              gamesContra: row.gamesContra,
            };
          })
        : provisionalRows,
    [official, posiciones, provisionalRows, matchTallies]
  );

  const standingByPlayer = useMemo(() => {
    const map = new Map<string, FlexJornadaStandingRow>();
    for (const row of standingRows) {
      map.set(row.jugadorId, row);
    }
    return map;
  }, [standingRows]);

  const orderedConvocados = useMemo(
    () => orderParticipantsByJornadaStanding(convocados, standingByPlayer),
    [convocados, standingByPlayer]
  );

  const seasonView = useMemo(() => {
    const numeroById = new Map(
      detalle.jornadas.map((item) => [item.id, item.numero])
    );
    const closed = new Set(
      detalle.jornadas
        .filter((item) => item.estado === "completed")
        .map((item) => item.id)
    );
    const awards = (bundle?.posiciones ?? [])
      .filter((row) => closed.has(row.jornadaId))
      .map((row) => ({
        jornadaNumero: numeroById.get(row.jornadaId) ?? 0,
        jugadorId: row.jugadorId,
        posicion: row.posicion,
        puntos: row.puntos,
      }))
      .filter((row) => row.jornadaNumero > 0);
    const season = rankFlexSeason({
      awards,
      resolution: honorResolution(bundle?.honores),
    });
    const rows = season.ok ? season.rows : [];
    const points = new Map<string, number>();
    for (const row of rows) points.set(row.jugadorId, row.puntos);
    return { ok: season.ok, rows, points };
  }, [bundle?.honores, bundle?.posiciones, detalle.jornadas]);

  const seasonRows = seasonView.rows;
  const seasonPoints = seasonView.points;
  const closedJornadasCount = useMemo(
    () => detalle.jornadas.filter((item) => item.estado === "completed").length,
    [detalle.jornadas]
  );

  const closeRows = useMemo(() => {
    if (!official) return [];
    return posiciones
      .filter((row) => row.posicion >= 1 && row.posicion <= 3)
      .sort((a, b) => a.posicion - b.posicion)
      .slice(0, 3);
  }, [official, posiciones]);

  if (!jornada) {
    return (
      <PublicScopedBrandGate message="Cargando jornada…">
        <div className="flex-pub-jornada liga-pantalla App--public-full-width ro-public-view ro-surface-dark liga-pantalla--jornada-fijas">
          <PublicModeShell className="liga-pantalla__inner">
            <p className="liga-pantalla__loading">
              Esa jornada no está en el calendario.
            </p>
            <a
              className="flex-pub-toolbar__back"
              href={publicLigaUrl(detalle.id)}
            >
              <svg
                className="flex-pub-toolbar__back-icon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
              <span>Volver a la liga</span>
            </a>
          </PublicModeShell>
        </div>
      </PublicScopedBrandGate>
    );
  }

  const flex = bundle?.jornadas.find((row) => row.jornadaId === jornada.id);
  const partidos = (jornada.partidos ?? [])
    .slice()
    .sort((a, b) => a.ronda - b.ronda || (a.cancha ?? 0) - (b.cancha ?? 0));

  const hasMatchActivity = partidos.some(
    (p) =>
      (p.score_pareja1 != null && p.score_pareja2 != null) ||
      p.estado === "in_progress" ||
      p.estado === "completed"
  );

  const status = flexPublicJornadaEstado({
    estado: jornada.estado,
    fecha: jornada.fecha,
    confirmada:
      flex?.programacionEstado === "confirmada" || partidos.length > 0,
    enJuego: hasMatchActivity,
  });

  const programmedRounds = Array.from(
    new Set(partidos.map((partido) => partido.ronda))
  ).sort((a, b) => a - b);

  const focusRound = flexPublicFocusRound(partidos);

  const visibleRound = pantalla
    ? focusRound
    : round != null &&
        round.focus === focusRound &&
        programmedRounds.includes(round.ronda)
      ? round.ronda
      : focusRound;

  const visibleMatches =
    visibleRound != null
      ? partidos.filter((partido) => partido.ronda === visibleRound)
      : partidos;

  const roundNavItems: FlexRoundNavItem[] = programmedRounds.map((ronda) => {
    const ofRound = partidos.filter((partido) => partido.ronda === ronda);
    const allScored =
      ofRound.length > 0 &&
      ofRound.every(
        (partido) =>
          partido.score_pareja1 != null && partido.score_pareja2 != null
      );
    if (allScored) {
      return { ronda, estado: "confirmada", hasPartidos: true };
    }
    if (ronda === focusRound) {
      return { ronda, estado: "actual", hasPartidos: true };
    }
    return { ronda, estado: "pendiente", hasPartidos: true };
  });

  const activeRoundMeta =
    roundNavItems.find((item) => item.ronda === visibleRound) ??
    roundNavItems[0] ??
    null;

  const uniqueCourts = new Set(
    visibleMatches
      .map((m) => m.cancha)
      .filter((c): c is number => typeof c === "number" && Number.isFinite(c))
  ).size;
  const canchasEnRonda = Math.max(
    1,
    uniqueCourts || visibleMatches.length || flex?.canchas || 3
  );

  const fecha = fechaCorta(jornada.fecha);
  const horario = horarioFlex(flex?.horaInicio, flex?.horaFin);
  const scoredMatchesCount = partidos.filter(
    (partido) =>
      partido.score_pareja1 != null && partido.score_pareja2 != null
  ).length;
  const completedRoundsCount = roundNavItems.filter(
    (item) => item.estado === "confirmada"
  ).length;

  const podiumPlayers: FlexWinnersPodiumPlayer[] = closeRows.map((row) => {
    const profile = profiles[row.jugadorId];
    const tally = matchTallies.get(row.jugadorId);
    const rowHasGames = row.gamesFavor > 0 || row.gamesContra > 0;
    const hasCompleteTally =
      tally != null &&
      tally.partidos > 0 &&
      (row.partidos === 0 || tally.partidos === row.partidos);
    const partidosCount =
      row.partidos > 0
        ? row.partidos
        : tally && tally.partidos > 0
          ? tally.partidos
          : null;
    const gamesFavor = rowHasGames
      ? row.gamesFavor
      : hasCompleteTally
        ? tally.gamesFavor
        : null;
    const gamesContra = rowHasGames
      ? row.gamesContra
      : hasCompleteTally
        ? tally.gamesContra
        : null;
    const diferencia =
      gamesFavor != null && gamesContra != null ? gamesFavor - gamesContra : null;
    return {
      jugadorId: row.jugadorId,
      posicion: row.posicion,
      nombre: names.get(row.jugadorId) ?? "Jugador",
      puntos: row.puntos,
      fotoUrl: profile?.fotoUrl ?? null,
      partidos: partidosCount,
      ganados: hasCompleteTally ? tally.ganados : null,
      perdidos: hasCompleteTally ? tally.perdidos : null,
      gamesFavor,
      gamesContra,
      diferencia,
      rating: finiteRating(profile?.rating),
    };
  });

  const convocatoriaAbierta = partidos.length === 0 && jornada.estado !== "completed";
  const whenLabel =
    fecha === "Por programar"
      ? "Fecha por confirmar"
      : horario === "Hora por definir"
        ? fecha
        : `${fecha} · ${horario}`;
  const convocatoriaPublica = partidos.length === 0 && !pantalla;

  if (convocatoriaPublica) {
    const maxJugadores = resolveFlexJornadaCupo({
      jornadaCupo: flex?.cupoMax,
      ligaCupo: bundle?.config.jugadoresMax,
      canchas: flex?.canchas ?? detalle.canchas_disponibles,
    });
    const minJugadores =
      bundle?.config.jugadoresMin != null
        ? Math.min(bundle.config.jugadoresMin, maxJugadores)
        : Math.min(12, maxJugadores);
    const roster = orderedConvocados.map((id) => {
      const profile = profiles[id];
      return {
        id,
        nombre: names.get(id) ?? "Jugador",
        rivieraId: profile?.rivieraId?.trim() || null,
        fotoUrl: profile?.fotoUrl ?? null,
        rating: profile?.rating ?? null,
      };
    });
    const reserveRoster = (bundle?.reservas?.[jornada.id] ?? []).map((id) => {
      const profile = profiles[id];
      return {
        id,
        nombre: names.get(id) ?? "Jugador",
        rivieraId: profile?.rivieraId?.trim() || null,
        fotoUrl: profile?.fotoUrl ?? null,
        rating: profile?.rating ?? null,
      };
    });
    return (
      <PublicScopedBrandGate message="Cargando convocatoria…">
        <div className="flex-pub-jornada flex-pub-jornada--convocatoria liga-pantalla App--public-full-width ro-public-view ro-surface-dark">
          <FlexPublicConvocatoria
            costoMxn={resolveCostoJornada(flex?.costoMxn, bundle?.config?.participacionJornadaMxn)}
            ligaNombre={detalle.nombre}
            club={club || ""}
            categoria={bundle?.config.categoria ?? null}
            jornadaNumero={jornada.numero}
            jornadaId={jornada.id}
            whenLabel={whenLabel}
            minJugadores={minJugadores}
            maxJugadores={maxJugadores}
            closed={
              jornada.estado !== "upcoming" || detalle.estado === "completed"
            }
            ligaHref={publicLigaUrl(detalle.id)}
            jornadaHref={
              publicLigaUrl(detalle.id) + `/jornada/${jornada.numero}`
            }
            brandIdentity={
              <PublicEventBrandIdentity className="flex-call__brand-identity" />
            }
            confirmados={roster}
            reservas={reserveRoster}
            onJoined={() => {
              void reload();
            }}
          />
        </div>
      </PublicScopedBrandGate>
    );
  }

  const badgeVariant =
    status.key === "finalizada"
      ? "muted"
      : status.key === "en_curso"
        ? "live"
        : "pending";

  if (pantalla) {
    return (
      <PublicScopedBrandGate message="Cargando jornada…">
        <FlexPublicLiveBoard
          club={club}
          leagueName={detalle.nombre}
          jornadaNumero={jornada.numero}
          fecha={fecha}
          horario={horario}
          statusLabel={status.label}
          totalRounds={programmedRounds.length}
          focusRound={focusRound}
          rounds={roundNavItems}
          partidos={partidos}
          parejas={jornada.parejas ?? []}
          names={names}
          profiles={profiles}
          convocados={orderedConvocados}
          standingRows={standingRows}
          seasonPoints={seasonPoints}
          official={official}
          jornadaHref={publicLigaUrl(detalle.id) + `/jornada/${jornada.numero}`}
          seasonAwards={(bundle?.posiciones ?? [])
            .filter((row) =>
              detalle.jornadas.some(
                (item) => item.id === row.jornadaId && item.estado === "completed"
              )
            )
            .map((row) => ({
              jornadaNumero:
                detalle.jornadas.find((item) => item.id === row.jornadaId)?.numero ?? 0,
              jugadorId: row.jugadorId,
              posicion: row.posicion,
              puntos: row.puntos,
            }))
            .filter((row) => row.jornadaNumero > 0)}
          seasonResolution={bundle?.honores ?? null}
          dataStale={dataStale}
        />
      </PublicScopedBrandGate>
    );
  }

  return (
    <PublicScopedBrandGate message="Cargando jornada…">
      <div
        className={`flex-pub-jornada liga-pantalla App--public-full-width ro-public-view ro-surface-dark liga-pantalla--jornada-fijas${
          pantalla ? " liga-pantalla--flex-screen" : ""
        }`}
      >
        <div className="liga-pantalla__grain" aria-hidden />
        <PublicModeShell className="liga-pantalla__inner">
          {/* 1 & 2. HEADER OFICIAL DEL CLUB Y RIVIERA OPEN + INFORMACIÓN DE LIGA Y JORNADA */}
          {isPubDsV2Enabled ? (
            <PublicHero
              className="liga-pantalla-jornada-hero"
              logoClub={
                <PublicEventBrandIdentity className="peds-hero__club-identity" />
              }
              estado={
                <StatusBadge variant={badgeVariant}>
                  {convocatoriaAbierta ? "Convocatoria" : status.label}
                </StatusBadge>
              }
              nombreEvento={detalle.nombre}
              club={club || undefined}
              categoria={`Jornada ${String(jornada.numero).padStart(2, "0")}`}
              fecha={convocatoriaAbierta ? whenLabel : fecha === "Por programar" ? "Por programar" : `${fecha} · ${horario}`}
              meta={
                pantalla && visibleRound
                  ? `Ronda ${String(visibleRound).padStart(2, "0")} · ${flex?.canchas ?? canchasEnRonda} canchas`
                  : convocatoriaAbierta
                    ? `${convocados.length} ${convocados.length === 1 ? "confirmado" : "confirmados"}`
                    : [
                        `${flex?.canchas ?? canchasEnRonda} canchas`,
                        programmedRounds.length > 0
                          ? `${programmedRounds.length} ${programmedRounds.length === 1 ? "ronda" : "rondas"}`
                          : null,
                        `${convocados.length} jugadores`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
              }
            />
          ) : (
            <header className="liga-pantalla__header">
              <h1 className="liga-pantalla__title">{detalle.nombre}</h1>
              <p className="liga-pantalla__subtitle">
                Jornada {String(jornada.numero).padStart(2, "0")} ·{" "}
                {status.label}
              </p>
            </header>
          )}

          <nav className="flex-pub-toolbar" aria-label="Navegación de la jornada">
            <div
              className="flex-pub-tabs"
              role="tablist"
              aria-label="Vistas de la jornada"
              onKeyDown={handleTabsKeyDown}
            >
              <button
                id="flex-pub-tab-jornada"
                type="button"
                role="tab"
                aria-selected={activeTab === "jornada"}
                aria-controls="flex-pub-panel-jornada"
                tabIndex={activeTab === "jornada" ? 0 : -1}
                className={`flex-pub-tabs__btn${
                  activeTab === "jornada" ? " is-active" : ""
                }`}
                onClick={() => handleSelectTab("jornada")}
              >
                <span className="flex-pub-tabs__label">Jornada</span>
              </button>

              <button
                id="flex-pub-tab-general"
                type="button"
                role="tab"
                aria-selected={activeTab === "general"}
                aria-controls="flex-pub-panel-general"
                tabIndex={activeTab === "general" ? 0 : -1}
                className={`flex-pub-tabs__btn${
                  activeTab === "general" ? " is-active" : ""
                }`}
                onClick={() => handleSelectTab("general")}
              >
                <span className="flex-pub-tabs__label">
                  Clasificación General
                </span>
                {seasonRows.length > 0 ? (
                  <span className="flex-pub-tabs__count">
                    {seasonRows.length}
                  </span>
                ) : null}
              </button>
            </div>

            <a
              className="flex-pub-toolbar__back"
              href={publicLigaUrl(detalle.id)}
            >
              <svg
                className="flex-pub-toolbar__back-icon"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
              <span>Volver a la liga</span>
            </a>
          </nav>

          {activeTab === "jornada" ? (
          <div
            key="jornada"
            id="flex-pub-panel-jornada"
            role="tabpanel"
            aria-labelledby="flex-pub-tab-jornada"
            className="flex-pub-sections flex-pub-tabpanel"
          >
            {/* 3. RONDA ACTUAL Y PARTIDOS (PROTAGONISTAS) */}
            <section
              className="flex-pub-matches-section"
              aria-label={partidos.length === 0 ? "Convocatoria" : "Ronda actual y partidos"}
            >
              {partidos.length === 0 ? (
                <section className="flex-pub-call" aria-label="Convocatoria">
                  <p className="flex-pub-call__kicker">Convocatoria</p>
                  <h2 className="flex-pub-call__title">
                    Jornada {String(jornada.numero).padStart(2, "0")}
                  </h2>
                  <p className="flex-pub-call__when">{whenLabel}</p>
                  {club ? <p className="flex-pub-call__where">{club}</p> : null}
                  <p className="flex-pub-call__note">
                    Los lugares se confirman aquí. Cada jugador que se suma aparece en esta lista.
                  </p>
                </section>
              ) : (
                <>
                  <header className="flex-pub-rounds-header">
                    <div className="flex-pub-rounds-header__titles">
                      <div className="flex-pub-rounds-header__title-row">
                        <h2 className="flex-pub-rounds-header__title">
                          RONDA {String(visibleRound ?? 1).padStart(2, "0")}
                        </h2>
                        {activeRoundMeta &&
                        activeRoundMeta.estado !== "confirmada" ? (
                          <span
                            className={`flex-pub-round-status-badge flex-pub-round-status-badge--${activeRoundMeta.estado}`}
                          >
                            <span
                              className="flex-pub-round-status-badge__dot"
                              aria-hidden
                            />
                            {roundVisualStateLabel(activeRoundMeta.estado)}
                          </span>
                        ) : null}
                      </div>
                      <p className="flex-pub-rounds-header__subtitle">
                        {canchasEnRonda}{" "}
                        {canchasEnRonda === 1 ? "CANCHA" : "CANCHAS"} ·{" "}
                        {visibleMatches.length}{" "}
                        {visibleMatches.length === 1 ? "PARTIDO" : "PARTIDOS"}
                      </p>
                    </div>

                    {!pantalla && roundNavItems.length > 1 ? (
                      <div className="flex-pub-rounds-header__right">
                        <nav
                          className="flex-pub-round-nav"
                          aria-label="Navegación de rondas"
                        >
                          {roundNavItems.map((item) => {
                            const selected = item.ronda === visibleRound;
                            return (
                              <button
                                key={item.ronda}
                                type="button"
                                disabled={!item.hasPartidos}
                                aria-pressed={selected}
                                className={`flex-pub-round-nav__btn${
                                  selected ? " is-selected" : ""
                                } is-${item.estado}`}
                                onClick={() => {
                                  if (item.hasPartidos) {
                                    setRound({ ronda: item.ronda, focus: focusRound });
                                  }
                                }}
                              >
                                <span>RONDA {item.ronda}</span>
                              </button>
                            );
                          })}
                        </nav>
                      </div>
                    ) : null}
                  </header>

                  <div
                    className={`flex-pub-matches-grid flex-pub-matches-grid--${resolveFlexCourtsGridVariant(
                      visibleMatches.length
                    )}`}
                    data-court-count={visibleMatches.length}
                    data-testid="flex-courts-grid"
                  >
                    {visibleMatches.map((partido, index) => (
                      <FlexMatchCard
                        key={partido.id}
                        partido={partido}
                        fallbackCourt={index + 1}
                        parejas={jornada.parejas ?? []}
                        names={names}
                        profiles={profiles}
                      />
                    ))}
                  </div>
                </>
              )}
            </section>

            {/* 4. CLASIFICACIÓN DE LA JORNADA (ANCHO COMPLETO CENTRADO) */}
            {standingRows.length > 0 ? (
              <section
                className="flex-pub-standings-section flex-pub-standings-section--jornada"
                aria-label="Clasificación de la jornada"
              >
                <header className="flex-pub-section-head">
                  <div className="flex-pub-section-head__titles">
                    <h2 className="flex-pub-section-head__title">
                      CLASIFICACIÓN DE LA JORNADA
                    </h2>
                    <p
                      className="flex-pub-section-head__subtitle"
                      title="PJ partidos jugados, PG ganados, GF games a favor, GC games en contra. La posición sigue GF y, si empatan, la diferencia."
                    >
                      PJ · PG · GF · GC
                    </p>
                  </div>
                  <span
                    className={`flex-pub-round-status-badge ${
                      official
                        ? "flex-pub-round-status-badge--confirmada"
                        : "flex-pub-round-status-badge--actual"
                    }`}
                  >
                    <span
                      className="flex-pub-round-status-badge__dot"
                      aria-hidden
                    />
                    {official
                      ? "Resultados oficiales"
                      : "Clasificación provisional"}
                  </span>
                </header>

                <div className="flex-pub-standings-card">
                  <div className="flex-pub-standings-table-wrap">
                    <table className="flex-pub-standings-table flex-pub-standings-table--jornada">
                      <thead>
                        <tr>
                          <th className="is-pos">Pos</th>
                          <th className="is-player">Jugador</th>
                          <th className="is-num" title="Partidos jugados">PJ</th>
                          <th className="is-num" title="Partidos ganados">PG</th>
                          <th className="is-num" title="Games a favor">GF</th>
                          <th className="is-num" title="Games en contra">GC</th>
                          <th className="is-num" title="Diferencia">Dif</th>
                          <th className="is-num is-pts" title="Puntos">Pts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {standingRows.map((row) => {
                          const name = names.get(row.jugadorId) ?? "Jugador";
                          const profile = profiles[row.jugadorId];
                          const rivieraId = profile?.rivieraId?.trim() || null;
                          const profileHref = rivieraId
                            ? buildPublicJugadorByRivieraIdPath(rivieraId)
                            : null;
                          const rowClass =
                            row.posicion === 1
                              ? "is-leader"
                              : row.posicion === 2
                                ? "is-podium is-silver"
                                : row.posicion === 3
                                  ? "is-podium is-bronze"
                                  : undefined;

                          return (
                            <tr key={row.jugadorId} className={rowClass}>
                              <td className="is-pos">
                                <span
                                  className={`flex-pub-standings-pos${
                                    row.posicion === 1
                                      ? " flex-pub-standings-pos--gold"
                                      : row.posicion === 2
                                        ? " flex-pub-standings-pos--silver"
                                        : row.posicion === 3
                                          ? " flex-pub-standings-pos--bronze"
                                          : ""
                                  }`}
                                >
                                  #{row.posicion}
                                </span>
                              </td>
                              <td className="is-player">
                                <div className="flex-pub-standings-player">
                                  <FlexNeutralAvatar
                                    name={name}
                                    fotoUrl={profile?.fotoUrl}
                                    variant="table"
                                  />
                                  <div className="flex-pub-standings-player__info">
                                    <span className="flex-pub-standings-player__name">
                                      {profileHref ? (
                                        <a
                                          className="flex-pub-standings-player__link"
                                          href={profileHref}
                                        >
                                          {name}
                                        </a>
                                      ) : (
                                        name
                                      )}
                                    </span>
                                    {rivieraId ? (
                                      <span className="flex-pub-standings-player__id">
                                        <a href={profileHref!}>{rivieraId}</a>
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {row.partidos}
                                </span>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {row.ganados}
                                </span>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {row.gamesFavor}
                                </span>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {row.gamesContra}
                                </span>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {formatSigned(row.gamesFavor - row.gamesContra)}
                                </span>
                              </td>
                              <td className="is-num is-pts">
                                <span className="flex-pub-standings-pts">
                                  {row.puntos}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            ) : null}

            {/* 5. PARTICIPANTES — ACORDEÓN DISCRETO COLAPSADO POR DEFECTO */}
            <section
              className="flex-pub-participants-section flex-pub-participants-section--accordion"
              aria-label="Participantes"
            >
              <button
                type="button"
                className={`flex-pub-participants-toggle${
                  participantsOpen ? " is-open" : ""
                }`}
                aria-expanded={participantsOpen}
                aria-controls="flex-pub-participants-panel"
                onClick={() => setParticipantsOpen((open) => !open)}
              >
                <span className="flex-pub-participants-toggle__label">
                  {participantsOpen
                    ? `Ocultar participantes de la jornada (${convocados.length})`
                    : `Ver participantes de la jornada (${convocados.length})`}
                </span>
                <span
                  className="flex-pub-participants-toggle__chevron"
                  aria-hidden
                />
              </button>

              {participantsOpen ? (
                <div
                  id="flex-pub-participants-panel"
                  className="flex-pub-participants-panel"
                >
                  {convocados.length === 0 ? (
                    <div className="flex-pub-empty-card">
                      {convocatoriaAbierta
                        ? "Todavía no hay lugares confirmados."
                        : "Todavía no hay jugadores convocados."}
                    </div>
                  ) : (
                    <div className="flex-pub-participants-grid">
                      {orderedConvocados.map((id) => {
                        const name = names.get(id) ?? "Jugador";
                        const profile = profiles[id];
                        const standing = standingByPlayer.get(id);
                        const hasResult =
                          standing != null && standing.partidos > 0;
                        const rivieraId = profile?.rivieraId?.trim() || null;
                        const leaguePoints = seasonPoints.get(id) ?? 0;

                        return (
                          <article
                            key={id}
                            className={`flex-pub-participant-card${
                              standing?.posicion === 1 ? " is-leader" : ""
                            }`}
                          >
                            <FlexNeutralAvatar
                              name={name}
                              fotoUrl={profile?.fotoUrl}
                              variant="participant"
                            />

                            <div className="flex-pub-participant-card__center">
                              <p className="flex-pub-participant-card__name">
                                {name}
                              </p>
                              <p className="flex-pub-participant-card__id">
                                {rivieraId ? (
                                  <a
                                    href={buildPublicJugadorByRivieraIdPath(
                                      rivieraId
                                    )}
                                  >
                                    {rivieraId}
                                  </a>
                                ) : (
                                  "Sin Riviera ID"
                                )}
                              </p>
                              {hasResult ? (
                                <p
                                  className="flex-pub-participant-card__record"
                                  title="Partidos jugados, partidos ganados, games a favor y games en contra. La posición sigue los games a favor y, si empatan, la diferencia."
                                >
                                  {standing.partidos} PJ · {standing.ganados} PG ·{" "}
                                  {standing.gamesFavor}–{standing.gamesContra}
                                </p>
                              ) : null}
                            </div>

                            <div className="flex-pub-participant-card__right">
                              <span
                                className={`flex-pub-participant-card__pts-value${
                                  hasResult
                                    ? ""
                                    : " flex-pub-participant-card__pts-value--pending"
                                }`}
                              >
                                {hasResult ? standing.puntos : "—"}
                              </span>
                              <span className="flex-pub-participant-card__pts-label">
                                PTS JORNADA
                              </span>
                              <span
                                className={`flex-pub-participant-card__pts-status${
                                  hasResult
                                    ? " flex-pub-participant-card__pts-status--scored"
                                    : ""
                                }`}
                              >
                                {hasResult
                                  ? `${standing.posicion}º · ${
                                      official ? "Oficial" : "Provisional"
                                    }`
                                  : "Pendiente"}
                              </span>
                              <span className="flex-pub-participant-card__league">
                                {leaguePoints}
                                <small>PTS LIGA</small>
                              </span>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </section>

            {podiumPlayers.length > 0 ? (
              <FlexPublicWinnersClose
                leagueName={detalle.nombre}
                jornadaNumero={jornada.numero}
                fecha={fecha === "Por programar" ? null : fecha}
                club={club?.trim() || null}
                categoria={bundle?.config.categoria?.trim() || null}
                podium={podiumPlayers}
                totalPlayers={convocados.length > 0 ? convocados.length : null}
                scoredMatches={
                  scoredMatchesCount > 0 ? scoredMatchesCount : null
                }
                completedRounds={
                  completedRoundsCount > 0 ? completedRoundsCount : null
                }
                logo={
                  <PublicEventBrandIdentity
                    logoOnly
                    className="flex-pub-jornada-close__logo"
                  />
                }
              />
            ) : null}
          </div>
          ) : (
            <div
              key="general"
              id="flex-pub-panel-general"
              role="tabpanel"
              aria-labelledby="flex-pub-tab-general"
              className="flex-pub-sections flex-pub-tabpanel"
            >
              <FlexPublicGeneralStandings
                rows={seasonRows}
                names={names}
                profiles={profiles}
                closedJornadasCount={closedJornadasCount}
              />
            </div>
          )}
        </PublicModeShell>
      </div>
    </PublicScopedBrandGate>
  );
};

type FlexPairResolved = {
  id1: string;
  name1: string;
  foto1: string | null;
  rivieraId1: string | null;
  rating1: number | null;
  id2: string;
  name2: string;
  foto2: string | null;
  rivieraId2: string | null;
  rating2: number | null;
};

function resolvePairPlayers(
  pareja: LigaJornadaPareja | undefined,
  names: Map<string, string>,
  profiles: Record<string, PublicProfile>
): FlexPairResolved {
  const id1 = pareja?.jugador1_id ?? "";
  const id2 = pareja?.jugador2_id ?? "";
  return {
    id1,
    name1: pareja?.jugador1?.nombre || names.get(id1) || "Jugador",
    foto1: profiles[id1]?.fotoUrl ?? null,
    rivieraId1: profiles[id1]?.rivieraId?.trim() || null,
    rating1: finiteRating(profiles[id1]?.rating),
    id2,
    name2: pareja?.jugador2?.nombre || names.get(id2) || "Jugador",
    foto2: profiles[id2]?.fotoUrl ?? null,
    rivieraId2: profiles[id2]?.rivieraId?.trim() || null,
    rating2: finiteRating(profiles[id2]?.rating),
  };
}

export function resolveFlexCourtsGridVariant(
  courtsCount: number
): "1" | "2" | "4" | "multi" {
  if (courtsCount <= 1) return "1";
  if (courtsCount === 2) return "2";
  if (courtsCount === 4) return "4";
  return "multi";
}

type FlexMatchPlayerSlot = {
  key: string;
  name: string;
  foto: string | null;
  rating: number | null;
};

function FlexMatchPortraitCard({
  name,
  fotoUrl,
  rating,
}: {
  name: string;
  fotoUrl: string | null;
  rating: number | null;
}) {
  const candidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl!.trim() : null;
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [candidate]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !candidate) return;
    if (img.complete) {
      if (img.naturalWidth === 0) setFailed(true);
      else setLoaded(true);
    }
  }, [candidate]);

  const showPhoto = Boolean(candidate) && !failed && loaded;

  return (
    <div
      data-testid="flex-portrait-card"
      className={`flex-pub-portrait-card${
        showPhoto ? " is-photo" : " is-fallback"
      }`}
    >
      <div className="flex-pub-portrait-card__media" aria-hidden>
        <div className="flex-pub-portrait-card__fallback">
          <img
            data-testid="flex-portrait-club-mark"
            className="flex-pub-portrait-card__club-mark"
            src={RIVIERA_ISOTIPO_SRC}
            alt=""
            draggable={false}
            decoding="async"
          />
          <span className="flex-pub-portrait-card__initials">
            {playerInitials(name)}
          </span>
        </div>

        {candidate && !failed ? (
          <img
            data-testid="flex-portrait-photo"
            ref={imgRef}
            className={`flex-pub-portrait-card__photo${
              loaded ? " is-visible" : ""
            }`}
            src={candidate}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        ) : null}

        <span className="flex-pub-portrait-card__scrim" />
      </div>

      <div className="flex-pub-portrait-card__footer">
        <p className="flex-pub-portrait-card__name">{name}</p>
        {rating != null ? (
          <span className="flex-pub-portrait-card__rating">
            {rating.toFixed(2)}
          </span>
        ) : null}
      </div>

      <span className="flex-pub-portrait-card__ring" aria-hidden />
    </div>
  );
}

function FlexMatchTeamColumn({
  slots,
  align,
  isWin,
  isLoss,
  pairLabel,
}: {
  slots: readonly FlexMatchPlayerSlot[];
  align: "left" | "right";
  isWin: boolean;
  isLoss: boolean;
  pairLabel: string;
}) {
  return (
    <div
      className={`flex-pub-match-court__team flex-pub-match-court__team--${align}${
        isWin ? " is-win" : ""
      }${isLoss ? " is-loss" : ""}`}
      aria-label={pairLabel}
    >
      {slots.map((slot) => (
        <FlexMatchPortraitCard
          key={slot.key}
          name={slot.name}
          fotoUrl={slot.foto}
          rating={slot.rating}
        />
      ))}
    </div>
  );
}

function FlexMatchCard({
  partido,
  fallbackCourt,
  parejas,
  names,
  profiles,
}: {
  partido: LigaPartido;
  fallbackCourt: number;
  parejas: LigaJornadaPareja[];
  names: Map<string, string>;
  profiles: Record<string, PublicProfile>;
}) {
  const byId = new Map(parejas.map((pareja) => [pareja.id, pareja]));
  const left = partido.pareja1 ?? byId.get(partido.pareja1_id);
  const right = partido.pareja2 ?? byId.get(partido.pareja2_id);
  const pairA = resolvePairPlayers(left, names, profiles);
  const pairB = resolvePairPlayers(right, names, profiles);

  const hasScore =
    partido.score_pareja1 != null && partido.score_pareja2 != null;
  const s1 = hasScore ? (partido.score_pareja1 as number) : null;
  const s2 = hasScore ? (partido.score_pareja2 as number) : null;
  const tie = hasScore && s1 === s2;
  const p1Wins = hasScore && !tie && (s1 as number) > (s2 as number);
  const p2Wins = hasScore && !tie && (s2 as number) > (s1 as number);

  const estadoMod =
    partido.estado === "in_progress" && !hasScore
      ? "live"
      : hasScore
        ? "done"
        : "pending";
  const estadoText =
    estadoMod === "done"
      ? "Finalizado"
      : estadoMod === "live"
        ? "En juego"
        : "Pendiente";

  const courtNumber =
    typeof partido.cancha === "number" && Number.isFinite(partido.cancha)
      ? partido.cancha
      : fallbackCourt;
  const courtLabel = `CANCHA ${String(courtNumber).padStart(2, "0")}`;

  const pairASlots: FlexMatchPlayerSlot[] = [
    { key: "a1", name: pairA.name1, foto: pairA.foto1, rating: pairA.rating1 },
    { key: "a2", name: pairA.name2, foto: pairA.foto2, rating: pairA.rating2 },
  ];
  const pairBSlots: FlexMatchPlayerSlot[] = [
    { key: "b1", name: pairB.name1, foto: pairB.foto1, rating: pairB.rating1 },
    { key: "b2", name: pairB.name2, foto: pairB.foto2, rating: pairB.rating2 },
  ];

  return (
    <article
      className={`flex-pub-match-card${
        estadoMod === "live" ? " flex-pub-match-card--live" : ""
      }`}
    >
      <header className="flex-pub-match-card__head">
        <span className="flex-pub-match-card__court">{courtLabel}</span>
        <span
          className={`flex-pub-match-card__status flex-pub-match-card__status--${estadoMod}`}
        >
          <span className="flex-pub-match-card__status-dot" aria-hidden />
          {estadoText}
        </span>
      </header>

      <div className="flex-pub-match-court">
        <FlexMatchTeamColumn
          slots={pairASlots}
          align="left"
          isWin={p1Wins}
          isLoss={p2Wins}
          pairLabel="Pareja 1"
        />

        <div className="flex-pub-match-court__divider" aria-hidden>
          <span className="flex-pub-match-court__divider-line" />
          <span className="flex-pub-match-court__center-badge">VS</span>
        </div>

        <FlexMatchTeamColumn
          slots={pairBSlots}
          align="right"
          isWin={p2Wins}
          isLoss={p1Wins}
          pairLabel="Pareja 2"
        />
      </div>

      <footer className="flex-pub-match-card__foot">
        {hasScore ? (
          <div
            className="flex-pub-match-score"
            aria-label={`Resultado ${s1} a ${s2}`}
          >
            <div className="flex-pub-match-score__board">
              <span
                className={`flex-pub-match-score__num${p1Wins ? " is-win" : ""}`}
              >
                {s1}
              </span>
              <span className="flex-pub-match-score__sep" aria-hidden>
                –
              </span>
              <span
                className={`flex-pub-match-score__num${p2Wins ? " is-win" : ""}`}
              >
                {s2}
              </span>
            </div>
            <span className="flex-pub-match-score__result">
              {tie
                ? "Empate · Finalizado"
                : p1Wins
                  ? "Victoria Pareja 1"
                  : "Victoria Pareja 2"}
            </span>
          </div>
        ) : (
          <p
            className="flex-pub-match-score is-pending"
            aria-label="Partido por jugar"
          >
            Por jugar
          </p>
        )}
      </footer>
    </article>
  );
}

export function computeFlexJornadaProvisionalStandings(
  jornada: LigaJornada,
  names: Map<string, string>,
  convocados: string[]
): FlexJornadaStandingRow[] {
  const partidos = jornada.partidos ?? [];
  const scoredPartidos = partidos.filter(
    (partido) =>
      partido.score_pareja1 != null && partido.score_pareja2 != null
  );
  if (scoredPartidos.length === 0) return [];

  const parejas = new Map(
    (jornada.parejas ?? []).map((pareja) => [pareja.id, pareja])
  );
  const matches = scoredPartidos.map((partido) => {
    const left = partido.pareja1 ?? parejas.get(partido.pareja1_id);
    const right = partido.pareja2 ?? parejas.get(partido.pareja2_id);
    return {
      round: partido.ronda,
      pairA: [
        left?.jugador1_id ?? "",
        left?.jugador2_id ?? "",
      ] as [string, string],
      pairB: [
        right?.jugador1_id ?? "",
        right?.jugador2_id ?? "",
      ] as [string, string],
      scoreA: partido.score_pareja1,
      scoreB: partido.score_pareja2,
    };
  });

  const playedSet = new Set<string>();
  for (const match of matches) {
    for (const id of [...match.pairA, ...match.pairB]) {
      if (id) playedSet.add(id);
    }
  }

  const baseIds = convocados.length
    ? convocados
    : Array.from(
        new Set(
          (jornada.parejas ?? []).flatMap((pareja) => [
            pareja.jugador1_id,
            pareja.jugador2_id,
          ])
        )
      );
  const activeIds = baseIds.filter((id) => playedSet.has(id));
  for (const id of Array.from(playedSet)) {
    if (!activeIds.includes(id)) activeIds.push(id);
  }
  if (activeIds.length === 0) return [];

  const players = activeIds.map((id) => ({
    id,
    name: names.get(id) ?? "Jugador",
  }));

  const tallies = tallyScoredMatches(jornada);
  const direct = rankFlexJornada({ players, matches });
  if (direct.ok) {
    return direct.rows.map((row) =>
      withMatchTally(row, tallies.get(row.jugadorId))
    );
  }

  return [];
}

function withMatchTally(
  row: {
    jugadorId: string;
    posicion: number;
    puntos: number;
    partidos: number;
    gamesFavor: number;
    gamesContra: number;
  },
  tally: MatchTally | undefined
): FlexJornadaStandingRow {
  return {
    jugadorId: row.jugadorId,
    posicion: row.posicion,
    puntos: row.puntos,
    partidos: row.partidos,
    ganados: tally?.ganados ?? 0,
    gamesFavor: row.gamesFavor,
    gamesContra: row.gamesContra,
  };
}

type MatchTally = {
  partidos: number;
  ganados: number;
  perdidos: number;
  gamesFavor: number;
  gamesContra: number;
};

function tallyScoredMatches(jornada: LigaJornada): Map<string, MatchTally> {
  const map = new Map<string, MatchTally>();
  const parejas = new Map(
    (jornada.parejas ?? []).map((pareja) => [pareja.id, pareja])
  );
  for (const partido of jornada.partidos ?? []) {
    if (partido.score_pareja1 == null || partido.score_pareja2 == null) continue;
    const left = partido.pareja1 ?? parejas.get(partido.pareja1_id);
    const right = partido.pareja2 ?? parejas.get(partido.pareja2_id);
    const scoreA = partido.score_pareja1;
    const scoreB = partido.score_pareja2;
    const sides = [
      {
        ids: [left?.jugador1_id, left?.jugador2_id],
        favor: scoreA,
        contra: scoreB,
        won: scoreA > scoreB,
        lost: scoreA < scoreB,
      },
      {
        ids: [right?.jugador1_id, right?.jugador2_id],
        favor: scoreB,
        contra: scoreA,
        won: scoreB > scoreA,
        lost: scoreB < scoreA,
      },
    ];
    for (const side of sides) {
      for (const id of side.ids) {
        if (!id) continue;
        const current = map.get(id) ?? {
          partidos: 0,
          ganados: 0,
          perdidos: 0,
          gamesFavor: 0,
          gamesContra: 0,
        };
        current.partidos += 1;
        current.gamesFavor += side.favor;
        current.gamesContra += side.contra;
        if (side.won) current.ganados += 1;
        if (side.lost) current.perdidos += 1;
        map.set(id, current);
      }
    }
  }
  return map;
}

function finiteRating(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatSigned(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}
