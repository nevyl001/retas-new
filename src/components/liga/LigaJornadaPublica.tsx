import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildJornadaParejaMatchBreakdowns,
  computeJornadaPublicStats,
} from "../../lib/liga/jornadaStats";
import { computeRankingIndividualAcumuladoHasta } from "../../lib/liga/rankingIndividualAcumulado";
import {
  resolveGranFinalCelebrateSides,
  resolveThirdPlaceCelebrateSide,
  shouldCelebrateLigaCampeonato,
  shouldShowLigaTemporadaHonores,
  statsParejaJornadaVictoria,
  statsParejaLigaSeason,
} from "../../lib/liga/jornadaCelebrate";
import {
  formatEquipoNombre,
  formatJornadaParejaNombre,
  getPartidoPublicScoreboard,
  partidoMatchWinnerSide,
  partidoRotativoEsEmpate,
} from "../../lib/liga/publicDisplay";
import {
  findLigaGranFinalPartido,
  isLigaThirdPlacePartido,
  jornadaHasLigaGranFinal,
  ligaGranFinalHeroMeta,
  ligaPlayoffsMatchLabel,
} from "../../lib/liga/ligaGranFinalPublic";
import { jornadaHoraInicioLabel } from "../../lib/liga/programacion";
import {
  jornadaPublicTemporalEstado,
  partidoPublicTemporalEstado,
  pickDefaultPublicRonda,
  rondaPublicTemporalEstado,
} from "../../lib/liga/jornadaTemporal";
import type { LigaDetalle, LigaJornada, LigaJornadaPareja, LigaPartido } from "../../lib/liga/types";
import { isEquiposModalidad, isFlexLeague, isParejasFijasPlayoffs } from "../../lib/liga/ligaModalidad";
import { FlexPublicJornada } from "./flex-public/FlexPublicJornada";
import { LIGA_PUBLIC_POLL_INTERVAL_MS } from "../../lib/liga/publicPoll";
import { resolveLigaJugadorPublicProfiles } from "../../lib/liga/publicParejaAvatars";
import { getLigaById } from "../../services/ligaService";
import { ClubExperienceScope, PublicEventBrandIdentity, PublicEventNeutralLoading, PublicScopedBrandGate, useClubExperience, useOrganizerDisplayName } from "../../club-experience";
import { isPubDsV2Enabled } from "../../config/peds";
import { useLigaRealtime } from "../../hooks/useLigaRealtime";
import { useVisiblePolling } from "../../hooks/useVisiblePolling";
import type { PublicRetaWinnerAvatar } from "../public/PublicRetaWinnerSection";
import { PublicModeShell } from "../platform/PublicModeShell";
import { StatusBadge } from "../platform/StatusBadge";
import { PublicHero } from "../public/peds";
import { LigaParejaVictoriaCelebrate } from "./LigaParejaVictoriaCelebrate";
import {
  LigaTemporadaHonores,
  winnersToHonoresPlayers,
} from "./LigaTemporadaHonores";
import { LigaMotionValue } from "./LigaMotionValue";
import {
  parejaPlayerNames,
} from "./LigaPublicParejaFaces";
import { LigaJornadaMatchCardFinal } from "./jornada-public/LigaJornadaMatchCardFinal";
import { LigaJornadaMatchCardPending } from "./jornada-public/LigaJornadaMatchCardPending";
import { LigaJornadaPublicRoundSelector } from "./jornada-public/LigaJornadaPublicRoundSelector";
import { LigaAjusteNota } from "./LigaAjusteNota";
import { LigaJornadaStandingsRow } from "./jornada-public/LigaJornadaStandingsRow";
import "./jornada-public/liga-jornada-public-round-selector.css";
import { PublicSplitVsPairHalf } from "../public/split-vs";
import {
  useFlipReorder,
  useInViewOnce,
  useLigaPublicEnterOnce,
} from "../../lib/liga/ligaPublicMotion";
import "./liga-pareja-victoria-celebrate.css";
import "./liga-public-pantalla.css";
import "./liga-public-premium-2026.css";
import "./liga-public-motion.css";
import "./jornada-public/liga-jornada-public-match.css";
import "../jugadores/riviera-jugadores.css";

function jornadaEstadoLabel(estado: LigaJornada["estado"]): string {
  if (estado === "completed") return "Finalizada";
  if (estado === "in_progress") return "En curso";
  return "Próxima";
}

function jornadaEstadoBadgeVariant(
  estado: LigaJornada["estado"]
): "live" | "muted" | "pending" {
  if (estado === "in_progress") return "live";
  if (estado === "completed") return "muted";
  return "pending";
}

function formatJornadaFechaPublica(fecha: string | null | undefined): string | null {
  if (!fecha) return null;
  return `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
}

interface LigaJornadaPublicaProps {
  ligaId: string;
  numero: number;
}

function rondaLabel(estado: string): string {
  if (estado === "live") return "En curso";
  if (estado === "done") return "Completada";
  return "Pendiente";
}

function partidoPublicEstadoLabel(
  estado: LigaPartido["estado"],
  opts?: { empate?: boolean }
): string {
  if (estado === "completed" && opts?.empate) return "Empate";
  if (estado === "completed") return "Final";
  if (estado === "in_progress") return "En juego";
  return "Pendiente";
}

function partidoPublicEstadoMod(
  estado: LigaPartido["estado"],
  opts?: { empate?: boolean }
): "pending" | "live" | "done" | "draw" {
  if (estado === "completed" && opts?.empate) return "draw";
  if (estado === "completed") return "done";
  if (estado === "in_progress") return "live";
  return "pending";
}

function scoreDisplay(
  partido: LigaPartido
): { s1: string; s2: string } {
  if (partido.estado !== "completed") {
    return { s1: "—", s2: "—" };
  }
  return {
    s1: String(partido.score_pareja1 ?? 0),
    s2: String(partido.score_pareja2 ?? 0),
  };
}

export const LigaJornadaPublica: React.FC<LigaJornadaPublicaProps> = ({
  ligaId,
  numero,
}) => {
  const [detalle, setDetalle] = useState<LigaDetalle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [parejaFotos, setParejaFotos] = useState<Record<string, string | null>>(
    {}
  );
  const [parejaRatings, setParejaRatings] = useState<
    Record<string, number | null>
  >({});
  const [selectedRonda, setSelectedRonda] = useState<number | null>(null);
  const organizerName = useOrganizerDisplayName(detalle?.organizador_id);
  const { isClubBranded } = useClubExperience();
  const cancelledRef = useRef(false);
  const userPickedRondaRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    userPickedRondaRef.current = false;
    setSelectedRonda(null);
    return () => {
      cancelledRef.current = true;
    };
  }, [ligaId, numero]);

  const load = useCallback(async () => {
    try {
      const d = await getLigaById(ligaId, true);
      if (cancelledRef.current) return;
      setDetalle(d);
      setLastRefresh(new Date());
      setError(null);
    } catch (e) {
      if (cancelledRef.current) return;
      setError(e instanceof Error ? e.message : "No disponible");
    } finally {
      if (!cancelledRef.current) setLoading(false);
    }
  }, [ligaId]);

  // Flex: FlexPublicJornada es dueño de poll/realtime (loadFlexLeague); evita stack.
  const flexOwned = Boolean(detalle && isFlexLeague(detalle.modalidad));

  useVisiblePolling({
    callback: load,
    intervalMs: LIGA_PUBLIC_POLL_INTERVAL_MS,
    enabled: !flexOwned,
  });

  // Realtime como actualización principal; el polling de arriba queda como respaldo.
  const jornadaIds = useMemo(
    () => (detalle?.jornadas ?? []).map((j) => j.id),
    [detalle]
  );
  useLigaRealtime({
    ligaId,
    jornadaIds,
    onUpdate: load,
    enabled: !flexOwned,
  });

  const jornada = useMemo(
    () => detalle?.jornadas.find((j) => j.numero === numero),
    [detalle, numero]
  );

  useEffect(() => {
    const organizadorId = detalle?.organizador_id;
    const parejas = jornada?.parejas;
    if (!organizadorId || !parejas?.length) {
      setParejaFotos({});
      setParejaRatings({});
      return;
    }

    const equiposMap = new Map(
      (detalle?.equipos ?? []).map((e) => [e.id, e] as const)
    );

    const entries = parejas.flatMap((p) => {
      const face = parejaPlayerNames(p, equiposMap);
      const list: { id: string; name: string }[] = [];
      if (face.id1) list.push({ id: face.id1, name: face.name1 });
      if (face.id2) list.push({ id: face.id2, name: face.name2 });
      return list;
    });

    let cancelled = false;
    // Misma resolución que clasificación pública: foto + rating Riviera (sin query extra).
    void resolveLigaJugadorPublicProfiles(organizadorId, entries).then(
      (profiles) => {
        if (cancelled) return;
        const fotos: Record<string, string | null> = {};
        const ratings: Record<string, number | null> = {};
        for (const entry of entries) {
          fotos[entry.id] = profiles[entry.id]?.fotoUrl ?? null;
          ratings[entry.id] = profiles[entry.id]?.rating ?? null;
        }
        setParejaFotos(fotos);
        setParejaRatings(ratings);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [detalle?.organizador_id, detalle?.equipos, jornada?.parejas]);

  const partidosByRonda = useMemo(() => {
    const map = new Map<number, LigaPartido[]>();
    for (const p of jornada?.partidos ?? []) {
      const list = map.get(p.ronda) ?? [];
      list.push(p);
      map.set(p.ronda, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([ronda, partidos]) => [
        ronda,
        [...partidos].sort((a, b) => {
          const byCancha = (a.cancha ?? 0) - (b.cancha ?? 0);
          if (byCancha !== 0) return byCancha;
          return a.id.localeCompare(b.id);
        }),
      ] as [number, LigaPartido[]]);
  }, [jornada]);

  const jornadaHoraRef = useMemo(
    () => jornadaHoraInicioLabel(jornada?.partidos ?? []),
    [jornada?.partidos]
  );

  const temporalCtx = useMemo(
    () => ({
      fechaJornada: jornada?.fecha ?? null,
      horaJornada: jornadaHoraRef,
      now: lastRefresh ?? new Date(),
    }),
    [jornada?.fecha, jornadaHoraRef, lastRefresh]
  );

  const rondaEstados = useMemo(() => {
    return partidosByRonda.map(([ronda, partidos]) => ({
      ronda,
      estado: rondaPublicTemporalEstado(partidos, temporalCtx),
    }));
  }, [partidosByRonda, temporalCtx]);

  const defaultRonda = useMemo(
    () => pickDefaultPublicRonda(rondaEstados),
    [rondaEstados]
  );

  useEffect(() => {
    if (defaultRonda == null) {
      setSelectedRonda(null);
      return;
    }
    const selectedStillValid =
      selectedRonda != null &&
      rondaEstados.some((item) => item.ronda === selectedRonda);
    if (userPickedRondaRef.current && selectedStillValid) return;
    setSelectedRonda(defaultRonda);
  }, [defaultRonda, rondaEstados, selectedRonda]);

  const visibleRondaEntry = useMemo(() => {
    if (selectedRonda == null) return null;
    return (
      partidosByRonda.find(([ronda]) => ronda === selectedRonda) ?? null
    );
  }, [partidosByRonda, selectedRonda]);

  const esParejasFijas = isEquiposModalidad(detalle?.modalidad ?? "individual_rotativo");
  const esParejasFijasPlayoffs = isParejasFijasPlayoffs(
    detalle?.modalidad ?? "individual_rotativo"
  );

  const jornadaStats = useMemo(
    () => computeJornadaPublicStats(jornada, { parejasFijas: esParejasFijas }),
    [jornada, esParejasFijas]
  );

  const rankingIndividualAcumulado = useMemo(
    () =>
      computeRankingIndividualAcumuladoHasta({
        jornadas: detalle?.jornadas ?? [],
        hastaNumero: jornada?.numero ?? numero,
        inscripciones: detalle?.inscripciones ?? [],
      }),
    [detalle?.jornadas, detalle?.inscripciones, jornada?.numero, numero]
  );

  const jornadaMatchBreakdowns = useMemo(
    () =>
      buildJornadaParejaMatchBreakdowns(jornada, {
        parejasFijas: esParejasFijas,
      }),
    [jornada, esParejasFijas]
  );

  const equiposById = useMemo(
    () => new Map((detalle?.equipos ?? []).map((e) => [e.id, e])),
    [detalle]
  );

  const todosPartidosCompletos =
    (jornada?.partidos?.length ?? 0) > 0 &&
    jornada!.partidos!.every((p) => p.estado === "completed");

  const nombreParejaGanadora = (parejaId: string, fallback: string) => {
    const pareja = jornada?.parejas?.find((p) => p.id === parejaId);
    return pareja
      ? formatJornadaParejaNombre(pareja, equiposById)
      : fallback;
  };

  const winnerAvatarsForPareja = (
    pareja: LigaJornadaPareja | undefined
  ): PublicRetaWinnerAvatar[] | undefined => {
    if (!pareja) return undefined;
    return [
      {
        name: pareja.jugador1?.nombre ?? "?",
        jugadorId: pareja.jugador1_id,
        fotoUrl: parejaFotos[pareja.jugador1_id] ?? undefined,
      },
      {
        name: pareja.jugador2?.nombre ?? "?",
        jugadorId: pareja.jugador2_id,
        fotoUrl: parejaFotos[pareja.jugador2_id] ?? undefined,
      },
    ];
  };

  const resolveParejaFace = (parejaId: string) => {
    const pareja = jornada?.parejas?.find((x) => x.id === parejaId);
    const names = parejaPlayerNames(pareja, equiposById);
    return {
      ...names,
      foto1: names.id1 ? parejaFotos[names.id1] ?? null : null,
      foto2: names.id2 ? parejaFotos[names.id2] ?? null : null,
      rating1: names.id1 ? parejaRatings[names.id1] ?? null : null,
      rating2: names.id2 ? parejaRatings[names.id2] ?? null : null,
    };
  };

  const motionReady = Boolean(detalle && jornada);
  const motionResetKey = `${ligaId}:${numero}`;
  const { enterActive, enterDone } = useLigaPublicEnterOnce(
    motionReady && esParejasFijas,
    motionResetKey
  );

  const rankingFlipKeys = useMemo(
    () => jornadaStats.rankingParejas.map((r) => r.parejaId),
    [jornadaStats.rankingParejas]
  );
  const rankingFlipRef = useFlipReorder(
    rankingFlipKeys,
    motionReady && esParejasFijas && enterDone
  );
  const [rankingRevealRef, rankingInView] = useInViewOnce<HTMLOListElement>(
    motionReady && esParejasFijas && enterDone,
    motionResetKey
  );
  const showTemporadaHonores = shouldShowLigaTemporadaHonores({
    esParejasFijas,
    partidos: jornada?.partidos,
  });
  const [celebrateRevealRef, celebrateInView] = useInViewOnce<HTMLDivElement>(
    motionReady &&
      (showTemporadaHonores ||
        (todosPartidosCompletos && Boolean(jornadaStats.ganadorPareja))) &&
      (esParejasFijas ? enterDone : true),
    motionResetKey
  );

  const celebratePlayRef = useRef<string | null>(null);
  const [celebratePlay, setCelebratePlay] = useState(false);
  useEffect(() => {
    setCelebratePlay(false);
  }, [motionResetKey]);
  useEffect(() => {
    if (!celebrateInView) return;
    const key = showTemporadaHonores
      ? `${motionResetKey}:honores`
      : jornadaStats.ganadorPareja
        ? `${motionResetKey}:${jornadaStats.ganadorPareja.parejaId}`
        : null;
    if (!key) return;
    if (celebratePlayRef.current === key) return;
    celebratePlayRef.current = key;
    setCelebratePlay(true);
  }, [
    celebrateInView,
    jornadaStats.ganadorPareja,
    motionResetKey,
    showTemporadaHonores,
  ]);

  if (loading && !detalle) {
    return (
      <ClubExperienceScope organizadorId={null} pendingUntilOrganizador>
        <PublicEventNeutralLoading message="Cargando jornada…" />
      </ClubExperienceScope>
    );
  }

  if (detalle && isFlexLeague(detalle.modalidad)) {
    return <FlexPublicJornada detalle={detalle} numero={numero} />;
  }

  if (!detalle || !jornada) {
    return (
      <ClubExperienceScope
        organizadorId={detalle?.organizador_id ?? null}
        pendingUntilOrganizador={!detalle?.organizador_id}
      >
        <PublicEventNeutralLoading
          message={error ?? "Jornada no encontrada"}
        />
      </ClubExperienceScope>
    );
  }

  const jornadaEstadoVisible = jornadaPublicTemporalEstado(jornada, {
    now: temporalCtx.now,
  });
  const jornadaEstadoText = jornadaEstadoLabel(jornadaEstadoVisible);
  const jornadaFechaText = formatJornadaFechaPublica(jornada.fecha);
  const jornadaHoraText = jornadaHoraRef;
  const jornadaFechaHorarioText = [jornadaFechaText, jornadaHoraText]
    .filter(Boolean)
    .join(" · ");
  const canchasDisponibles = Math.max(1, detalle.canchas_disponibles ?? 4);
  const totalPartidos = jornada.partidos?.length ?? 0;
  const esGranFinalJornada = jornadaHasLigaGranFinal(jornada.partidos);
  const granFinalPartido = findLigaGranFinalPartido(jornada.partidos);
  const thirdPlacePartido =
    jornada.partidos?.find(isLigaThirdPlacePartido) ?? null;
  const heroMetaText =
    totalPartidos > 0
      ? ligaGranFinalHeroMeta(jornada.partidos ?? [])
      : "Liga";
  const heroCategoria = esGranFinalJornada
    ? thirdPlacePartido
      ? "Gran Final · 3.er lugar"
      : "Gran Final"
    : `Jornada ${numero}`;

  const renderMatchCard = (
    partido: LigaPartido,
    duelLayout: boolean,
    matchIndex: number
  ) => {
    const { s1, s2 } = scoreDisplay(partido);
    const pending = partido.estado !== "completed";
    const esEmpate =
      !esParejasFijas && partidoRotativoEsEmpate(partido);
    const winner = esEmpate
      ? null
      : partidoMatchWinnerSide(partido, esParejasFijas);
    const p1Wins = winner === 1;
    const p2Wins = winner === 2;
    const side1 = resolveParejaFace(partido.pareja1_id);
    const side2 = resolveParejaFace(partido.pareja2_id);
    const canchaNum = partido.cancha ?? "?";
    const matchLabel = esParejasFijasPlayoffs
      ? ligaPlayoffsMatchLabel(partido)
      : null;
    const estadoVisible = partidoPublicTemporalEstado(partido, temporalCtx);
    const estadoMod = partidoPublicEstadoMod(estadoVisible, {
      empate: esEmpate,
    });
    const estadoText = partidoPublicEstadoLabel(estadoVisible, {
      empate: esEmpate,
    });
    const board = getPartidoPublicScoreboard(partido, esParejasFijas);
    const matchStyle = {
      ["--liga-match-i" as string]: matchIndex,
    } as React.CSSProperties;

    if (duelLayout) {
      const pairSide1 = {
        name1: side1.name1,
        name2: side1.name2,
        foto1: side1.foto1,
        foto2: side1.foto2,
        rating1: side1.rating1,
        rating2: side1.rating2,
      };
      const pairSide2 = {
        name1: side2.name1,
        name2: side2.name2,
        foto1: side2.foto1,
        foto2: side2.foto2,
        rating1: side2.rating1,
        rating2: side2.rating2,
      };
      const cardProps = {
        canchaNum,
        estadoMod,
        estadoText,
        side1: pairSide1,
        side2: pairSide2,
        board,
        p1Wins,
        p2Wins,
        matchStyle,
        scoreSummaryOnly: !esParejasFijas,
        matchLabel,
      };

      if (partido.estado === "completed") {
        return (
          <LigaJornadaMatchCardFinal key={partido.id} {...cardProps} />
        );
      }

      return (
        <LigaJornadaMatchCardPending
          key={partido.id}
          canchaNum={cardProps.canchaNum}
          estadoMod={cardProps.estadoMod}
          estadoText={cardProps.estadoText}
          side1={cardProps.side1}
          side2={cardProps.side2}
          matchStyle={cardProps.matchStyle}
          matchLabel={cardProps.matchLabel}
        />
      );
    }

    return (
      <article
        key={partido.id}
        className="liga-pantalla-match liga-pantalla-match--faces liga-pantalla-match--split-vs"
        style={matchStyle}
      >
        <header className="liga-pantalla-match__head">
          <span className="liga-pantalla-match__cancha">Cancha {canchaNum}</span>
        </header>
        <div className="liga-pantalla-match__board liga-pantalla-match__board--split-vs">
          <div
            className={`liga-pantalla-match__row liga-pantalla-match__row--face liga-pantalla-match__row--split-vs${
              p1Wins ? " liga-pantalla-match__row--win" : ""
            }`}
          >
            <PublicSplitVsPairHalf
              player1={{ name: side1.name1, foto: side1.foto1 }}
              player2={{ name: side1.name2, foto: side1.foto2 }}
              tone={p1Wins ? "win" : partido.estado === "completed" ? "loss" : "neutral"}
              showWinnerBadge={p1Wins}
              className="pub-split-vs-pair--compact"
            />
            <span
              className={`liga-pantalla-match__pts${
                pending ? " liga-pantalla-match__pts--pending" : ""
              }`}
            >
              <LigaMotionValue morphKey={s1} value={s1} />
            </span>
          </div>
          <div className="liga-pantalla-match__mid">
            <p className="liga-pantalla-match__vs">vs</p>
          </div>
          <div
            className={`liga-pantalla-match__row liga-pantalla-match__row--face liga-pantalla-match__row--split-vs${
              p2Wins ? " liga-pantalla-match__row--win" : ""
            }`}
          >
            <PublicSplitVsPairHalf
              player1={{ name: side2.name1, foto: side2.foto1 }}
              player2={{ name: side2.name2, foto: side2.foto2 }}
              tone={p2Wins ? "win" : partido.estado === "completed" ? "loss" : "neutral"}
              showWinnerBadge={p2Wins}
              className="pub-split-vs-pair--compact"
            />
            <span
              className={`liga-pantalla-match__pts${
                pending ? " liga-pantalla-match__pts--pending" : ""
              }`}
            >
              <LigaMotionValue morphKey={s2} value={s2} />
            </span>
          </div>
        </div>
      </article>
    );
  };

  return (
    <ClubExperienceScope
      organizadorId={detalle.organizador_id}
      pendingUntilOrganizador
    >
    <PublicScopedBrandGate message="Cargando jornada…">
    <div
      className={`liga-pantalla App--public-full-width ro-public-view ro-surface-dark liga-pantalla--jornada-fijas${
        enterActive ? " liga-pantalla--enter" : ""
      }`}
    >
      <div className="liga-pantalla__grain" aria-hidden />
      <PublicModeShell className="liga-pantalla__inner">
        {isPubDsV2Enabled ? (
          <PublicHero
            className="liga-pantalla-jornada-hero"
            logoClub={
              <PublicEventBrandIdentity className="peds-hero__club-identity" />
            }
            estado={
              <StatusBadge variant={jornadaEstadoBadgeVariant(jornadaEstadoVisible)}>
                {jornadaEstadoText}
              </StatusBadge>
            }
            nombreEvento={detalle.nombre}
            club={isClubBranded ? organizerName : undefined}
            categoria={heroCategoria}
            fecha={jornadaFechaHorarioText || undefined}
            meta={heroMetaText}
          />
        ) : (
          <header className="liga-pantalla__header">
            <h1 className="liga-pantalla__title">{detalle.nombre}</h1>
            <p className="liga-pantalla__subtitle">
              {heroCategoria}
              {jornadaFechaHorarioText ? ` · ${jornadaFechaHorarioText}` : ""}
              {" · "}
              {jornadaEstadoText}
            </p>
          </header>
        )}

        {/* Roster de parejas solo en el link completo de la liga (LigaDetallePublica).
            En jornada pública: solo partidos + tabla. */}

        <div className="liga-pantalla__layout liga-pantalla__layout--parejas">
          <div className="liga-pantalla__rondas">
            {totalPartidos === 0 ? (
              <p className="liga-pantalla__loading">
                Los partidos aparecerán cuando se inicie la jornada.
              </p>
            ) : esGranFinalJornada && granFinalPartido ? (
              <section
                className="liga-pantalla-ronda liga-pantalla-ronda--courts liga-pantalla-ronda--selected liga-pantalla-final-day"
                aria-label={
                  thirdPlacePartido
                    ? "Gran Final y 3.er / 4.º lugar"
                    : "Gran Final"
                }
              >
                <div className="liga-pantalla-ronda__head">
                  <h2 className="liga-pantalla-ronda__title">
                    {thirdPlacePartido
                      ? "Jornada final"
                      : "Gran Final"}
                  </h2>
                  <p className="liga-pantalla-ronda__meta">{heroMetaText}</p>
                </div>
                <div
                  className="liga-pantalla-ronda__matches liga-pantalla-ronda__matches--courts liga-pantalla-final-day__matches"
                  data-cols={thirdPlacePartido ? "2" : "1"}
                >
                  {renderMatchCard(granFinalPartido, true, 0)}
                  {thirdPlacePartido
                    ? renderMatchCard(thirdPlacePartido, true, 1)
                    : null}
                </div>
              </section>
            ) : (
              visibleRondaEntry
                ? (() => {
                    const [ronda, partidos] = visibleRondaEntry;
                    const meta = rondaEstados.find((x) => x.ronda === ronda);
                    const estado = meta?.estado ?? "pending";
                    const showRoundTabs = rondaEstados.length > 1;
                    const canchasEnRonda = new Set(
                      partidos
                        .map((p) => p.cancha)
                        .filter(
                          (c): c is number =>
                            typeof c === "number" && Number.isFinite(c)
                        )
                    ).size;
                    const canchasMeta = Math.max(
                      1,
                      canchasEnRonda || partidos.length
                    );
                    return (
                      <section
                        key={ronda}
                        id={
                          showRoundTabs
                            ? `liga-pub-ronda-panel-${ronda}`
                            : undefined
                        }
                        role={showRoundTabs ? "tabpanel" : undefined}
                        aria-labelledby={
                          showRoundTabs
                            ? `liga-pub-ronda-tab-${ronda}`
                            : undefined
                        }
                        className={`liga-pantalla-ronda liga-pantalla-ronda--courts liga-pantalla-ronda--selected${
                          estado === "live" ? " liga-pantalla-ronda--live" : ""
                        }${showRoundTabs ? " liga-pantalla-ronda--tabs-only" : ""}`}
                      >
                        {showRoundTabs ? (
                          <>
                            <h2 className="liga-pantalla-ronda__title sr-only">
                              Ronda {ronda}
                            </h2>
                            {selectedRonda != null ? (
                              <LigaJornadaPublicRoundSelector
                                rondas={rondaEstados}
                                selectedRonda={selectedRonda}
                                onSelect={(next) => {
                                  userPickedRondaRef.current = true;
                                  setSelectedRonda(next);
                                }}
                              />
                            ) : null}
                            <p className="liga-pantalla-ronda__meta liga-pantalla-ronda__meta--centered">
                              <span>{rondaLabel(estado)}</span>
                              <span aria-hidden>·</span>
                              <span>
                                {partidos.length} partido
                                {partidos.length === 1 ? "" : "s"}
                              </span>
                              <span aria-hidden>·</span>
                              <span>
                                {canchasMeta} cancha
                                {canchasMeta === 1 ? "" : "s"}
                              </span>
                            </p>
                          </>
                        ) : (
                          <div className="liga-pantalla-ronda__head">
                            <div className="liga-pantalla-ronda__heading">
                              <h2 className="liga-pantalla-ronda__title">
                                Ronda {ronda}
                              </h2>
                              <p className="liga-pantalla-ronda__meta">
                                {partidos.length} partido
                                {partidos.length === 1 ? "" : "s"}
                                {" · "}
                                {canchasMeta} cancha
                                {canchasMeta === 1 ? "" : "s"}
                              </p>
                            </div>
                            <span
                              className={`liga-pantalla-ronda__badge${
                                estado === "live"
                                  ? " liga-pantalla-ronda__badge--live"
                                  : estado === "done"
                                    ? " liga-pantalla-ronda__badge--done"
                                    : ""
                              }`}
                            >
                              {rondaLabel(estado)}
                            </span>
                          </div>
                        )}
                        <div
                          className="liga-pantalla-ronda__matches liga-pantalla-ronda__matches--courts"
                          data-cols={String(
                            Math.max(
                              1,
                              Math.min(canchasDisponibles, partidos.length)
                            )
                          )}
                        >
                          {partidos.map((partido, matchIndex) =>
                            renderMatchCard(partido, true, matchIndex)
                          )}
                        </div>
                      </section>
                    );
                  })()
                : null
            )}
          </div>

          <aside className="liga-pantalla-ranking liga-pantalla-ranking--parejas liga-pantalla-ranking--jornada-fijas">
            {esParejasFijas ? (
              <>
                <h2 className="liga-pantalla-ranking__title">
                  Ranking de la jornada
                </h2>
                <p className="liga-pantalla-ranking__hint">
                  {esParejasFijasPlayoffs
                    ? "PUNTAJE: Victoria 2-0 en sets → Diff games >2 = 3/0 · Diff 1–2 = 2/1. Empate 1-1 en sets → STB a 5 = 2/1. WO = 3/−1. Tabla: PTS → DIF (GF−GC) → enfrentamiento directo."
                    : "Puntos: 3 si gana en 2 sets, 2 si gana en super tie-break, 0 si pierde."}
                </p>
                {jornadaStats.rankingParejas.length === 0 ? (
                  <p className="liga-pantalla__loading">Sin parejas en jornada.</p>
                ) : (
                  <ol
                    ref={(node) => {
                      (
                        rankingFlipRef as React.MutableRefObject<HTMLElement | null>
                      ).current = node;
                      (
                        rankingRevealRef as React.MutableRefObject<HTMLOListElement | null>
                      ).current = node;
                    }}
                    className={`liga-pub-standings liga-pub-standings--jornada liga-motion-reveal${
                      rankingInView ? " is-inview" : ""
                    }`}
                    aria-label="Ranking de la jornada"
                  >
                    {jornadaStats.rankingParejas.map((row, rankIndex) => {
                      const face = resolveParejaFace(row.parejaId);
                      const matchLines =
                        jornadaMatchBreakdowns.get(row.parejaId) ?? [];
                      return (
                        <LigaJornadaStandingsRow
                          key={row.parejaId}
                          rankIndex={rankIndex}
                          posicion={row.posicion}
                          parejaId={row.parejaId}
                          name1={face.name1}
                          name2={face.name2}
                          foto1={face.foto1}
                          foto2={face.foto2}
                          puntos={row.puntos}
                          victorias={row.victorias}
                          derrotas={row.derrotas}
                          gamesFavor={row.games_favor}
                          gamesContra={row.games_contra}
                          matchLines={matchLines}
                          rankingInView={rankingInView}
                        />
                      );
                    })}
                  </ol>
                )}
              </>
            ) : (
              <>
                <h2 className="liga-pantalla-ranking__title">
                  Ranking de la jornada
                </h2>
                <p className="liga-pantalla-ranking__hint">
                  Parejas: solo esta jornada (PTS → DIF → G). Jugadores:
                  clasificación individual acumulada hasta esta jornada (se
                  actualiza con cada ronda cerrada).
                </p>
                <div className="liga-pantalla-ranking__dual liga-pantalla-ranking__dual--rotativo">
                  <div className="liga-pantalla-ranking__panel liga-pantalla-ranking__panel--parejas">
                    <header className="liga-pantalla-ranking__section-head">
                      <h3 className="liga-pantalla-ranking__section-title">
                        Parejas
                      </h3>
                    </header>
                    {jornadaStats.rankingParejas.length === 0 ? (
                      <p className="liga-pantalla__loading">Sin resultados aún.</p>
                    ) : (
                      <div className="liga-pantalla-ranking__scroll">
                        <table className="liga-pantalla-ranking__table--compact liga-pantalla-ranking__table--jornada-parejas">
                          <thead>
                            <tr>
                              <th scope="col">POS</th>
                              <th scope="col">Pareja</th>
                              <th scope="col" title="Partidos jugados">
                                PJ
                              </th>
                              <th scope="col" title="Partidos ganados">
                                PG
                              </th>
                              <th
                                scope="col"
                                className="liga-pantalla-ranking__col--pp"
                                title="Partidos perdidos"
                              >
                                PP
                              </th>
                              <th
                                scope="col"
                                className="liga-pantalla-ranking__col--gf"
                                title="Games / puntos a favor"
                              >
                                GF
                              </th>
                              <th
                                scope="col"
                                className="liga-pantalla-ranking__col--gc"
                                title="Games / puntos en contra"
                              >
                                GC
                              </th>
                              <th scope="col" title="Diferencia (GF − GC)">
                                DIF
                              </th>
                              <th scope="col">PTS</th>
                            </tr>
                          </thead>
                          <tbody>
                            {jornadaStats.rankingParejas.map((row) => {
                              const pj =
                                row.victorias + row.derrotas + row.empates;
                              const dif = row.games_favor - row.games_contra;
                              return (
                                <tr
                                  key={row.parejaId}
                                  className={
                                    row.parejaId ===
                                    jornadaStats.ganadorPareja?.parejaId
                                      ? "liga-pantalla-ranking-winner"
                                      : row.posicion <= 3
                                        ? "liga-pantalla-ranking-top"
                                        : undefined
                                  }
                                >
                                  <td className="liga-pantalla-ranking__rank">
                                    {row.posicion}
                                  </td>
                                  <td className="liga-pantalla-ranking__pair">
                                    {row.nombre}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat">
                                    {pj}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat">
                                    {row.victorias}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat liga-pantalla-ranking__col--pp">
                                    {row.derrotas}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat liga-pantalla-ranking__col--gf">
                                    {row.games_favor}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat liga-pantalla-ranking__col--gc">
                                    {row.games_contra}
                                  </td>
                                  <td className="liga-pantalla-ranking__stat">
                                    {dif > 0 ? `+${dif}` : dif}
                                  </td>
                                  <td className="liga-pantalla-ranking__pts">
                                    {row.puntos}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="liga-pantalla-ranking__panel">
                    <header className="liga-pantalla-ranking__section-head">
                      <h3 className="liga-pantalla-ranking__section-title">
                        Clasificación individual
                      </h3>
                      <p className="liga-pantalla-ranking__section-sub">
                        Acumulado hasta la Jornada {jornada?.numero ?? numero}
                      </p>
                    </header>
                    {rankingIndividualAcumulado.length === 0 ? (
                      <p className="liga-pantalla__loading">Sin resultados aún.</p>
                    ) : (
                      <table className="liga-pantalla-ranking__table--compact">
                        <thead>
                          <tr>
                            <th scope="col">POS</th>
                            <th scope="col">Jugador</th>
                            <th
                              scope="col"
                              title="Puntos de esta jornada (incluye rondas ya cerradas)"
                            >
                              Jor.
                            </th>
                            <th scope="col" title="Total acumulado hasta esta jornada">
                              PTS
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {rankingIndividualAcumulado.map((row) => (
                            <tr
                              key={row.jugadorId}
                              className={
                                row.posicion <= 3
                                  ? "liga-pantalla-ranking-top"
                                  : undefined
                              }
                            >
                              <td className="liga-pantalla-ranking__rank">
                                {row.posicion}
                              </td>
                              <td>
                                <span className="liga-pantalla-ranking__player-name">
                                  {row.nombre}
                                </span>
                                {row.puntosAjusteMotivo ? (
                                  <LigaAjusteNota motivo={row.puntosAjusteMotivo} />
                                ) : null}
                              </td>
                              <td className="liga-pantalla-ranking__stat">
                                {row.puntosJornada}
                              </td>
                              <td className="liga-pantalla-ranking__pts">
                                {row.puntos}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </>
            )}
          </aside>
        </div>

        {(() => {
          const gfSides = showTemporadaHonores
            ? resolveGranFinalCelebrateSides(jornada.partidos, esParejasFijas)
            : null;

          if (showTemporadaHonores && gfSides) {
            const buildResolvedSlot = (
              parejaId: string,
              placement: "campeones" | "subcampeones" | "tercer"
            ) => {
              const label = nombreParejaGanadora(parejaId, parejaId);
              const pareja = jornada.parejas?.find((p) => p.id === parejaId);
              const winners = winnerAvatarsForPareja(pareja);
              return {
                placement,
                status: "resolved" as const,
                pairLabel: label,
                players: winnersToHonoresPlayers(winners, label),
                stats: statsParejaLigaSeason({
                  parejaId,
                  jornadaActual: jornada,
                  jornadas: detalle.jornadas ?? [],
                  equipos: detalle.equipos ?? [],
                }),
              };
            };

            const thirdRes = resolveThirdPlaceCelebrateSide(
              jornada.partidos,
              esParejasFijas
            );
            const tercerSlot =
              thirdRes.status === "resolved"
                ? buildResolvedSlot(thirdRes.tercerId, "tercer")
                : ({ placement: "tercer" as const, status: "pending" as const });

            const participantes = (detalle.equipos ?? []).map((eq) =>
              formatEquipoNombre(eq)
            );

            return (
              <div
                ref={celebrateRevealRef}
                className={`liga-parejas-victorias-grid liga-parejas-victorias-grid--winner liga-parejas-victorias-grid--campeonato liga-motion-reveal${
                  !esParejasFijas || celebrateInView ? " is-inview" : ""
                }${
                  celebratePlay || !esParejasFijas ? " liga-celebrate--play" : ""
                }`}
                role="status"
              >
                <LigaTemporadaHonores
                  ligaNombre={detalle.nombre}
                  campeones={buildResolvedSlot(gfSides.campeonId, "campeones")}
                  subcampeones={buildResolvedSlot(
                    gfSides.subcampeonId,
                    "subcampeones"
                  )}
                  tercer={tercerSlot}
                  participantes={participantes}
                />
              </div>
            );
          }

          if (!todosPartidosCompletos) return null;

          const celebrateCampeonato = shouldCelebrateLigaCampeonato({
            esParejasFijas,
            partidos: jornada.partidos,
            jornadaNumero: numero,
            jornadas: detalle.jornadas ?? [],
          });
          // Sin Gran Final completed: celebrate de ganador de jornada (no podio).
          if (celebrateCampeonato) return null;

          const jornadaWinner = jornadaStats.ganadorPareja;
          if (!jornadaWinner) return null;

          return (
            <div
              ref={celebrateRevealRef}
              className={`liga-parejas-victorias-grid liga-parejas-victorias-grid--winner liga-motion-reveal${
                !esParejasFijas || celebrateInView ? " is-inview" : ""
              }${
                celebratePlay || !esParejasFijas ? " liga-celebrate--play" : ""
              }`}
              role="status"
            >
              <LigaParejaVictoriaCelebrate
                pairId={jornadaWinner.parejaId}
                pairLabel={nombreParejaGanadora(
                  jornadaWinner.parejaId,
                  jornadaWinner.nombre
                )}
                torneoNombre={detalle.nombre}
                jornadaNumero={numero}
                placement="jornada"
                matchLines={
                  jornadaMatchBreakdowns.get(jornadaWinner.parejaId) ?? []
                }
                stats={statsParejaJornadaVictoria(
                  jornadaWinner.parejaId,
                  jornada,
                  jornadaWinner
                )}
                winners={winnerAvatarsForPareja(
                  jornada.parejas?.find(
                    (p) => p.id === jornadaWinner.parejaId
                  )
                )}
              />
            </div>
          );
        })()}

        <footer className="liga-pantalla__footer">
          Actualización automática
          {lastRefresh
            ? ` · ${lastRefresh.toLocaleTimeString("es-MX", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}`
            : ""}
        </footer>
      </PublicModeShell>
    </div>
    </PublicScopedBrandGate>
    </ClubExperienceScope>
  );
};
