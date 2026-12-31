import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ClubExperienceScope,
  PublicEventBrandIdentity,
  PublicScopedBrandGate,
} from "../../club-experience";
import { useLigaRealtime } from "../../hooks/useLigaRealtime";
import { useVisiblePolling } from "../../hooks/useVisiblePolling";
import {
  honorResolution,
  rankFlexSeason,
  type FlexAward,
} from "../../lib/liga/flex/season";
import {
  flexPointsSeries,
  flexPublicJornadaEstado,
} from "../../lib/liga/flex/publicView";
import { LIGA_PUBLIC_POLL_INTERVAL_MS } from "../../lib/liga/publicPoll";
import { resolveLigaJugadorPublicProfiles } from "../../lib/liga/publicParejaAvatars";
import type { LigaDetalle } from "../../lib/liga/types";
import {
  loadFlexLeague,
  type FlexBundle,
} from "../../services/ligaFlexService";
import { getLigaById, publicLigaJornadaUrl } from "../../services/ligaService";
import { PublicModeShell } from "../platform/PublicModeShell";
import { JugadorAvatar } from "../jugadores/JugadorAvatar";
import { buildPublicJugadorByRivieraIdPath } from "../jugadores/jugadoresPublicNav";
import { costoJornadaLabel, resolveCostoJornada } from "../../lib/liga/flex/costoJornada";
import { RIVIERA_ISOTIPO_SRC } from "../jugadores/JugadorPhotoFallback";
import { isPhotographicSplitVsFoto } from "./jornada-public/ligaJornadaMatchNames";
import {
  fechaCorta,
  playerInitials,
  useFlexPublicTitle,
} from "./flex-public/flexPublicUi";
import "./liga-public-pantalla.css";
import "../jugadores/riviera-jugadores.css";
import "./flex-public/flex-public-liga.css";

type PublicProfile = {
  fotoUrl: string | null;
  rivieraId?: string | null;
  rating?: number | null;
};

type SeasonMatchStats = {
  partidos: number;
  gamesFavor: number;
  gamesContra: number;
  diferencia: number;
};

type PodiumTier = "gold" | "silver" | "bronze";

const SEARCH_MIN_PLAYERS = 10;

function formatJornadaSchedule(
  fecha: string | null | undefined,
  horaInicio?: string | null,
  horaFin?: string | null
): string {
  if (!fecha) return "Fecha por confirmar";
  const dateLabel = fechaCorta(fecha);
  if (dateLabel === "Por programar") return "Fecha por confirmar";
  const hours = [horaInicio, horaFin].filter(Boolean).join(" – ");
  return hours ? `${dateLabel} · ${hours}` : dateLabel;
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function formatSignedDiff(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function finiteRating(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resolveCalendarDesktopCols(count: number): 5 | 7 {
  if (count > 0 && count % 7 === 0) return 7;
  return 5;
}

function tierForSlot(slot: 1 | 2 | 3): PodiumTier {
  if (slot === 1) return "gold";
  if (slot === 2) return "silver";
  return "bronze";
}

const PodiumPortrait: React.FC<{
  name: string;
  fotoUrl: string | null | undefined;
  tier: PodiumTier;
}> = ({ name, fotoUrl, tier }) => {
  const candidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl!.trim() : null;
  const [imgError, setImgError] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [candidate]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !candidate) return;
    if (img.complete && img.naturalWidth === 0) {
      setImgError(true);
    }
  }, [candidate]);

  const showPhoto = Boolean(candidate) && !imgError;

  return (
    <div
      className="flex-liga-top3__media"
      data-testid="flex-liga-podium-media"
    >
      {showPhoto ? (
        <img
          ref={imgRef}
          className="flex-liga-top3__photo"
          src={candidate!}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
        />
      ) : (
        <div
          className={`flex-liga-top3__fallback flex-liga-top3__fallback--${tier}`}
          data-testid="flex-liga-podium-fallback"
        >
          <span className="flex-liga-top3__fallback-glow" aria-hidden />
          <img
            className="flex-liga-top3__fallback-mark"
            src={RIVIERA_ISOTIPO_SRC}
            alt=""
            draggable={false}
            decoding="async"
          />
          <span className="flex-liga-top3__fallback-initials" aria-hidden>
            {playerInitials(name)}
          </span>
        </div>
      )}
    </div>
  );
};

export const LigaFlexPublica: React.FC<{ detalle: LigaDetalle }> = ({
  detalle,
}) => (
  <ClubExperienceScope
    organizadorId={detalle.organizador_id}
    pendingUntilOrganizador
  >
    <LigaFlexPublicaBody detalle={detalle} />
  </ClubExperienceScope>
);

const LigaFlexPublicaBody: React.FC<{ detalle: LigaDetalle }> = ({
  detalle: initialDetalle,
}) => {
  const [freshDetalle, setFreshDetalle] = useState<LigaDetalle | null>(null);
  const detalle =
    freshDetalle?.id === initialDetalle.id ? freshDetalle : initialDetalle;
  const searchInputId = useId();
  const [bundle, setBundle] = useState<FlexBundle | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, PublicProfile>>({});
  const activeCalRef = useRef<HTMLElement | null>(null);
  const setActiveCalRef = React.useCallback((node: HTMLElement | null) => {
    activeCalRef.current = node;
  }, []);
  useFlexPublicTitle(`${detalle.nombre} · Riviera Flex League`);

  const reloadSeq = useRef(0);
  const reload = React.useCallback(async () => {
    const seq = ++reloadSeq.current;
    const [nextBundle, nextDetalle] = await Promise.allSettled([
      loadFlexLeague(detalle.id),
      getLigaById(detalle.id, true),
    ]);
    if (seq !== reloadSeq.current) return;
    if (nextBundle.status === "fulfilled") {
      setBundle(nextBundle.value);
      setError(null);
    } else {
      const reason = nextBundle.reason;
      setError(
        reason instanceof Error ? reason.message : "No se pudo cargar la liga."
      );
    }
    if (nextDetalle.status === "fulfilled" && nextDetalle.value) {
      setFreshDetalle(nextDetalle.value);
    }
  }, [detalle.id]);
  useVisiblePolling({
    callback: reload,
    intervalMs: LIGA_PUBLIC_POLL_INTERVAL_MS,
  });

  const jornadaIds = useMemo(
    () => (detalle.jornadas ?? []).map((j) => j.id),
    [detalle.jornadas]
  );
  useLigaRealtime({
    ligaId: detalle.id,
    jornadaIds,
    onUpdate: () => {
      void reload();
    },
    enabled: true,
  });

  const names = useMemo(() => namesOf(detalle), [detalle]);
  const rosterIdsKey = useMemo(
    () => Array.from(names.keys()).sort().join("|"),
    [names]
  );
  useEffect(() => {
    if (!rosterIdsKey) {
      setProfiles({});
      return;
    }
    let active = true;
    const entries = rosterIdsKey.split("|").map((id) => ({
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalle.organizador_id, rosterIdsKey]);

  useEffect(() => {
    if (!playerId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPlayerId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playerId]);

  const sortedJornadas = useMemo(
    () => detalle.jornadas.slice().sort((a, b) => a.numero - b.numero),
    [detalle.jornadas]
  );
  const completed = sortedJornadas.filter(
    (jornada) => jornada.estado === "completed"
  );
  const activeJornada = sortedJornadas.find(
    (jornada) => jornada.estado === "in_progress"
  );
  const nextJornada = sortedJornadas.find(
    (jornada) => jornada.estado !== "completed"
  );

  const totalJornadas =
    sortedJornadas.length || bundle?.config.jornadasPlaneadas || 12;
  const isSeasonFinished =
    detalle.estado === "completed" ||
    (sortedJornadas.length > 0 && completed.length === sortedJornadas.length);

  // Prioridad: 1) Jornada en curso, 2) Próxima jornada (si la temporada sigue abierta), 3) Última jornada finalizada
  const focusJornada = isSeasonFinished
    ? completed[completed.length - 1] ?? null
    : activeJornada ?? nextJornada ?? completed[completed.length - 1] ?? null;
  const focusFlex = bundle?.jornadas.find(
    (row) => row.jornadaId === focusJornada?.id
  );

  // En móvil centra suavemente la jornada activa/próxima dentro de la tira horizontal.
  useEffect(() => {
    if (typeof window === "undefined" || window.innerWidth >= 768) return;
    const el = activeCalRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({
        behavior: "auto",
        inline: "center",
        block: "nearest",
      });
    }
  }, [focusJornada?.id, sortedJornadas.length]);

  const awards = useMemo(
    () => officialAwards(detalle, bundle),
    [detalle, bundle]
  );
  const season = useMemo(
    () => rankFlexSeason({ awards, resolution: honorResolution(bundle?.honores) }),
    [awards, bundle?.honores]
  );

  // Agregación pura en cliente de los totales reales existentes en bundle.posiciones (jornadas cerradas)
  const seasonStatsByPlayer = useMemo(() => {
    const map = new Map<string, SeasonMatchStats>();
    if (!bundle?.posiciones?.length) return map;
    const closedIds = new Set(
      detalle.jornadas
        .filter((jornada) => jornada.estado === "completed")
        .map((jornada) => jornada.id)
    );
    for (const row of bundle.posiciones) {
      if (!closedIds.has(row.jornadaId)) continue;
      if (
        !Number.isFinite(row.partidos) ||
        !Number.isFinite(row.gamesFavor) ||
        !Number.isFinite(row.gamesContra)
      ) {
        continue;
      }
      const prev = map.get(row.jugadorId);
      const partidos = (prev?.partidos ?? 0) + row.partidos;
      const gamesFavor = (prev?.gamesFavor ?? 0) + row.gamesFavor;
      const gamesContra = (prev?.gamesContra ?? 0) + row.gamesContra;
      map.set(row.jugadorId, {
        partidos,
        gamesFavor,
        gamesContra,
        diferencia: gamesFavor - gamesContra,
      });
    }
    return map;
  }, [bundle?.posiciones, detalle.jornadas]);

  const selected =
    season.ok && playerId
      ? season.rows.find((row) => row.jugadorId === playerId) ?? null
      : null;
  const series = selected
    ? flexPointsSeries(
        awards,
        selected.jugadorId,
        completed.map((j) => j.numero)
      )
    : [];

  const estado = isSeasonFinished
    ? "Finalizada"
    : detalle.estado === "in_progress" ||
        activeJornada != null ||
        completed.length > 0
      ? "En curso"
      : "Próxima";
  const statusTone =
    estado === "Finalizada"
      ? "done"
      : estado === "En curso"
        ? "live"
        : "upcoming";

  const players = new Set<string>([
    ...detalle.inscripciones.map((row) => row.jugador_id),
    ...Object.values(bundle?.participantes ?? {}).flat(),
  ]);

  const categoriaLabel =
    (
      bundle?.config.categoria ||
      (detalle as { categoria?: string | null }).categoria ||
      ""
    ).trim() || null;

  const focusHasDate = Boolean(
    focusJornada?.fecha && fechaCorta(focusJornada.fecha) !== "Por programar"
  );
  const focusJornadaStateLabel = isSeasonFinished
    ? "Finalizada"
    : activeJornada
      ? "En curso"
      : focusHasDate
        ? "Próxima"
        : "Por confirmar";
  const focusJornadaTone = isSeasonFinished
    ? "done"
    : activeJornada
      ? "live"
      : focusHasDate
        ? "next"
        : "muted";

  const allSeasonRows = useMemo(
    () => (season.ok ? season.rows : []),
    [season]
  );
  const top3Rows = useMemo(() => allSeasonRows.slice(0, 3), [allSeasonRows]);
  const restRows = useMemo(() => allSeasonRows.slice(3), [allSeasonRows]);
  const maxPts = useMemo(
    () =>
      allSeasonRows.length > 0
        ? Math.max(...allSeasonRows.map((row) => row.puntos), 1)
        : 1,
    [allSeasonRows]
  );

  const showSearch = allSeasonRows.length > SEARCH_MIN_PLAYERS;
  const normalizedQuery = normalizeSearchText(searchQuery);
  const isFiltering = showSearch && normalizedQuery.length > 0;

  const visibleTableRows = useMemo(() => {
    if (!isFiltering) return restRows;
    return allSeasonRows.filter((row) => {
      const name = names.get(row.jugadorId) ?? "Jugador";
      const rivieraId = profiles[row.jugadorId]?.rivieraId ?? "";
      return (
        normalizeSearchText(name).includes(normalizedQuery) ||
        normalizeSearchText(rivieraId).includes(normalizedQuery)
      );
    });
  }, [isFiltering, restRows, allSeasonRows, names, profiles, normalizedQuery]);

  const officialChampionId = isSeasonFinished
    ? bundle?.honores?.campeonId ?? null
    : null;
  const calendarDesktopCols = resolveCalendarDesktopCols(sortedJornadas.length);

  return (
    <PublicScopedBrandGate message="Cargando liga…">
      <div className="flex-pub-liga liga-pantalla App--public-full-width ro-public-view ro-surface-dark">
        <PublicModeShell className="liga-pantalla__inner flex-liga-shell">
          {/* 1) ENCABEZADO EDITORIAL DE LA LIGA */}
          <header className="flex-liga-hero" aria-label="Encabezado de la liga">
            <div className="flex-liga-hero__topbar">
              <div className="flex-liga-hero__brand-wrap">
                <PublicEventBrandIdentity className="flex-liga-hero__brand" />
              </div>

              <span
                className={`flex-liga-status-badge flex-liga-status-badge--${statusTone}`}
              >
                <span className="flex-liga-status-badge__dot" aria-hidden />
                <span>{estado}</span>
              </span>
            </div>

            <div className="flex-liga-hero__main">
              <h1 className="flex-liga-hero__title">{detalle.nombre}</h1>
              {categoriaLabel ? (
                <p className="flex-liga-hero__category">{categoriaLabel}</p>
              ) : null}
              <p className="flex-liga-hero__meta">
                <span>
                  {players.size}{" "}
                  {players.size === 1 ? "jugador" : "jugadores"}
                </span>
                <span className="flex-liga-hero__meta-sep" aria-hidden>
                  ·
                </span>
                <span>
                  {completed.length} de {totalJornadas} jornadas completadas
                </span>
              </p>
            </div>
          </header>

          {/* 2) JORNADA ACTUAL O PRÓXIMA (BARRA COMPACTA OBSIDIAN) */}
          {focusJornada ? (
            <section
              className={`flex-liga-matchday flex-liga-matchday--${focusJornadaTone}`}
              aria-label="Jornada actual o próxima"
            >
              <div className="flex-liga-matchday__info">
                {focusJornadaTone !== "muted" ? (
                  <span
                    className={`flex-liga-matchday__badge flex-liga-matchday__badge--${focusJornadaTone}`}
                  >
                    {focusJornadaStateLabel}
                  </span>
                ) : null}
                <strong className="flex-liga-matchday__title">
                  Jornada {String(focusJornada.numero).padStart(2, "0")}
                </strong>
                <span className="flex-liga-matchday__sep" aria-hidden>
                  ·
                </span>
                <span className="flex-liga-matchday__schedule">
                  {isSeasonFinished && !focusJornada.fecha
                    ? "Temporada concluida"
                    : formatJornadaSchedule(
                        focusJornada.fecha,
                        focusFlex?.horaInicio,
                        focusFlex?.horaFin
                      )}
                </span>
                {bundle && focusJornada.estado === "upcoming" ? (
                  <span className="flex-liga-matchday__schedule">
                    Costo · {costoJornadaLabel(resolveCostoJornada(focusFlex?.costoMxn, bundle.config?.participacionJornadaMxn))}
                  </span>
                ) : null}
              </div>

              <a
                className="flex-liga-matchday__cta"
                href={publicLigaJornadaUrl(detalle.id, focusJornada.numero)}
              >
                <span>Ver jornada</span>
                <span aria-hidden>→</span>
              </a>
            </section>
          ) : null}

          {error ? <p className="flex-liga-empty">{error}</p> : null}

          {/* 3) CLASIFICACIÓN GENERAL CON PODIO TOP 3 EDITORIAL + TABLA #4+ */}
          <section
            className="flex-liga-standings"
            aria-label="Clasificación general"
          >
            <header className="flex-liga-section-head">
              <div className="flex-liga-section-head__titles">
                <p className="flex-liga-section-head__kicker">
                  Ranking oficial
                </p>
                <h2 className="flex-liga-section-head__title">
                  Líderes de la temporada
                </h2>
              </div>
              {allSeasonRows.length > 0 ? (
                <span className="flex-liga-section-head__meta">
                  {allSeasonRows.length} clasificados
                </span>
              ) : null}
            </header>

            {season.ok && allSeasonRows.length > 0 ? (
              <div
                className={`flex-liga-standings__layout${
                  restRows.length === 0
                    ? " flex-liga-standings__layout--only-top3"
                    : ""
                }`}
              >
                {/* A. Podio Top 3 (Orden 2º — 1º — 3º en escritorio, #1 full-width + #2/#3 abajo en móvil) */}
                <div className="flex-liga-top3-wrap">
                  <div
                    className={`flex-liga-top3 flex-liga-top3--count-${top3Rows.length}`}
                    role="list"
                    aria-label="Podio Top 3"
                    data-podium-count={top3Rows.length}
                  >
                    {top3Rows.map((row, idx) => {
                      const slot = (idx + 1) as 1 | 2 | 3;
                      const tier = tierForSlot(slot);
                      const name = names.get(row.jugadorId) ?? "Jugador";
                      const profile = profiles[row.jugadorId];
                      const rivieraId = profile?.rivieraId?.trim() || null;
                      const profileHref = rivieraId
                        ? buildPublicJugadorByRivieraIdPath(rivieraId)
                        : null;
                      const rating = finiteRating(profile?.rating);
                      const stats = seasonStatsByPlayer.get(row.jugadorId);
                      const isSelected = playerId === row.jugadorId;
                      const role =
                        row.posicion !== 1
                          ? null
                          : officialChampionId === row.jugadorId
                            ? "Campeón"
                            : !isSeasonFinished
                              ? "Líder actual"
                              : null;
                      const rankCode = String(row.posicion).padStart(2, "0");

                      return (
                        <article
                          key={row.jugadorId}
                          role="listitem"
                          className={`flex-liga-top3__card flex-liga-top3__card--slot-${slot} flex-liga-top3__card--${tier}${
                            isSelected ? " is-selected" : ""
                          }`}
                          data-testid={`flex-liga-podium-card-${slot}`}
                        >
                          <header className="flex-liga-top3__topbar">
                            <span className="flex-liga-top3__rank">
                              {rankCode}
                            </span>
                            {role ? (
                              <span className="flex-liga-top3__role">
                                {role}
                              </span>
                            ) : (
                              <span className="flex-liga-top3__slot-label">
                                {row.posicion === 2
                                  ? "2º lugar"
                                  : row.posicion === 3
                                    ? "3º lugar"
                                    : `#${row.posicion}`}
                              </span>
                            )}
                          </header>

                          <div className="flex-liga-top3__body">
                            <button
                              type="button"
                              className="flex-liga-top3__hit"
                              aria-label={`${name}, ${row.posicion}º lugar, ${row.puntos} puntos. Ver detalle`}
                              onClick={() => setPlayerId(row.jugadorId)}
                            >
                              <PodiumPortrait
                                name={name}
                                fotoUrl={profile?.fotoUrl}
                                tier={tier}
                              />

                              <div className="flex-liga-top3__info">
                                <div className="flex-liga-top3__identity">
                                  <h3 className="flex-liga-top3__name">
                                    {name}
                                  </h3>
                                  {rating != null ? (
                                    <span className="flex-liga-top3__rating">
                                      Nivel {rating.toFixed(2)}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="flex-liga-top3__metrics">
                                  <div className="flex-liga-top3__pts">
                                    <span className="flex-liga-top3__pts-value">
                                      {row.puntos}
                                    </span>
                                    <span className="flex-liga-top3__pts-unit">
                                      PTS
                                    </span>
                                  </div>
                                  <div className="flex-liga-top3__substats">
                                    <span>
                                      {row.jornadasJugadas}{" "}
                                      {row.jornadasJugadas === 1 ? "JJ" : "JJ"}
                                    </span>
                                    {stats ? (
                                      <>
                                        <span aria-hidden>·</span>
                                        <span>{stats.partidos} PJ</span>
                                        <span aria-hidden>·</span>
                                        <span>
                                          DIF{" "}
                                          {formatSignedDiff(stats.diferencia)}
                                        </span>
                                      </>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                            </button>

                            {profileHref && rivieraId ? (
                              <div className="flex-liga-top3__foot">
                                <a
                                  className="flex-liga-top3__profile-link"
                                  href={profileHref}
                                  aria-label={`Ver perfil público de ${name} (${rivieraId})`}
                                >
                                  <span>{rivieraId}</span>
                                  <span aria-hidden>↗</span>
                                </a>
                              </div>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  <div className="flex-liga-podium-note">
                    <div className="flex-liga-podium-note__rule" aria-hidden />
                    {isSeasonFinished ? (
                      <>
                        <p className="flex-liga-podium-note__title">
                          Una temporada. Una historia.
                        </p>
                        <p className="flex-liga-podium-note__body">
                          Gracias por competir, demostrar tu nivel y formar
                          parte de esta experiencia.
                        </p>
                        <p className="flex-liga-podium-note__line">
                          Nos vemos en la próxima temporada.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="flex-liga-podium-note__title">
                          La historia aún se escribe.
                        </p>
                        <p className="flex-liga-podium-note__body">
                          Todavía tienes la oportunidad de dar lo mejor de ti.
                          Cada jornada cuenta y tu constancia puede hacer la
                          diferencia.
                        </p>
                        <p className="flex-liga-podium-note__line">
                          Sigue compitiendo. Crea tu historia.
                        </p>
                      </>
                    )}
                    <p className="flex-liga-podium-note__sign">
                      Vive Riviera Open
                    </p>
                  </div>
                </div>

                {/* B. Tabla General de Posiciones (Posiciones #4 en adelante; buscador filtra #1–#N) */}
                {restRows.length > 0 ? (
                  <div
                    className="flex-liga-table-block"
                    aria-label="Posiciones 4 en adelante"
                    data-testid="flex-liga-table-block"
                  >
                    <div className="flex-liga-table-toolbar">
                      <div className="flex-liga-table-toolbar__titles">
                        <h3 className="flex-liga-table-toolbar__title">
                          Clasificación General
                        </h3>
                        <p className="flex-liga-table-toolbar__sub">
                          {isFiltering
                            ? `Mostrando ${visibleTableRows.length} de ${allSeasonRows.length} jugadores`
                            : `Posiciones #4 a #${allSeasonRows.length} · Puntos oficiales acumulados`}
                        </p>
                      </div>

                      {showSearch ? (
                        <div className="flex-liga-search">
                          <label
                            className="flex-liga-sr-only"
                            htmlFor={searchInputId}
                          >
                            Buscar jugador en la clasificación general
                          </label>
                          <input
                            id={searchInputId}
                            type="search"
                            className="flex-liga-search__input"
                            placeholder="Buscar jugador…"
                            value={searchQuery}
                            onChange={(event) =>
                              setSearchQuery(event.target.value)
                            }
                            autoComplete="off"
                          />
                          {searchQuery ? (
                            <button
                              type="button"
                              className="flex-liga-search__clear"
                              onClick={() => setSearchQuery("")}
                              aria-label="Limpiar búsqueda"
                            >
                              ×
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {visibleTableRows.length === 0 ? (
                      <p className="flex-liga-empty">
                        No se encontraron jugadores para &ldquo;
                        {searchQuery.trim()}&rdquo;.
                      </p>
                    ) : (
                      <div className="flex-liga-table">
                        <div className="flex-liga-table__head" aria-hidden>
                          <span className="flex-liga-table__col-pos">Pos</span>
                          <span className="flex-liga-table__col-player">
                            Jugador
                          </span>
                          <span
                            className="flex-liga-table__col-stat"
                            title="Jornadas jugadas"
                          >
                            JJ
                          </span>
                          <span
                            className="flex-liga-table__col-stat"
                            title="Partidos jugados"
                          >
                            PJ
                          </span>
                          <span
                            className="flex-liga-table__col-stat"
                            title="Games a favor"
                          >
                            GF
                          </span>
                          <span
                            className="flex-liga-table__col-stat"
                            title="Games en contra"
                          >
                            GC
                          </span>
                          <span
                            className="flex-liga-table__col-stat"
                            title="Diferencia de games"
                          >
                            DIF
                          </span>
                          <span className="flex-liga-table__col-pts">PTS</span>
                        </div>

                        <ol
                          className="flex-liga-table__list"
                          start={isFiltering ? 1 : 4}
                        >
                          {visibleTableRows.map((row) => {
                            const name = names.get(row.jugadorId) ?? "Jugador";
                            const profile = profiles[row.jugadorId];
                            const rivieraId =
                              profile?.rivieraId?.trim() || null;
                            const profileHref = rivieraId
                              ? buildPublicJugadorByRivieraIdPath(rivieraId)
                              : null;
                            const stats = seasonStatsByPlayer.get(
                              row.jugadorId
                            );
                            const isSelected = playerId === row.jugadorId;
                            const barPct = Math.max(
                              4,
                              Math.min(
                                100,
                                Math.round((row.puntos / maxPts) * 100)
                              )
                            );
                            const diffClass =
                              stats == null
                                ? ""
                                : stats.diferencia > 0
                                  ? " is-pos-diff"
                                  : stats.diferencia < 0
                                    ? " is-neg-diff"
                                    : "";

                            return (
                              <li
                                key={row.jugadorId}
                                className="flex-liga-table__item"
                              >
                                <div
                                  className={`flex-liga-row${
                                    isSelected ? " is-selected" : ""
                                  }`}
                                >
                                  <button
                                    type="button"
                                    className="flex-liga-row__hit"
                                    onClick={() => setPlayerId(row.jugadorId)}
                                  >
                                    <span className="flex-liga-row__pos">
                                      #{row.posicion}
                                    </span>

                                    <span className="flex-liga-row__player">
                                      <JugadorAvatar
                                        fotoUrl={profile?.fotoUrl}
                                        nombre={name}
                                        size="sm"
                                        className="flex-liga-row__avatar"
                                        alt=""
                                      />
                                      <span className="flex-liga-row__identity">
                                        <span className="flex-liga-row__name">
                                          {name}
                                        </span>
                                        <span className="flex-liga-row__mobile-stats">
                                          {row.jornadasJugadas} JJ
                                          {stats
                                            ? ` · ${stats.partidos} PJ · DIF ${formatSignedDiff(stats.diferencia)}`
                                            : ""}
                                        </span>
                                        {rivieraId && !profileHref ? (
                                          <span className="flex-liga-row__riviera-id">
                                            {rivieraId}
                                          </span>
                                        ) : null}
                                      </span>
                                    </span>

                                    <span className="flex-liga-row__stat">
                                      {row.jornadasJugadas}
                                    </span>
                                    <span className="flex-liga-row__stat">
                                      {stats ? stats.partidos : "—"}
                                    </span>
                                    <span className="flex-liga-row__stat">
                                      {stats ? stats.gamesFavor : "—"}
                                    </span>
                                    <span className="flex-liga-row__stat">
                                      {stats ? stats.gamesContra : "—"}
                                    </span>
                                    <span
                                      className={`flex-liga-row__stat flex-liga-row__diff${diffClass}`}
                                    >
                                      {stats
                                        ? formatSignedDiff(stats.diferencia)
                                        : "—"}
                                    </span>

                                    <span className="flex-liga-row__pts-cell">
                                      <span className="flex-liga-row__pts">
                                        <strong>{row.puntos}</strong>
                                        <small>PTS</small>
                                      </span>
                                      <span
                                        className="flex-liga-row__bar"
                                        aria-hidden
                                      >
                                        <span
                                          className="flex-liga-row__bar-fill"
                                          style={{ width: `${barPct}%` }}
                                        />
                                      </span>
                                    </span>
                                  </button>

                                  {profileHref && rivieraId ? (
                                    <a
                                      className="flex-liga-row__profile-link"
                                      href={profileHref}
                                      aria-label={`Ver perfil público de ${name} (${rivieraId})`}
                                    >
                                      {rivieraId}
                                    </a>
                                  ) : null}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="flex-liga-empty">
                {season.ok
                  ? "Todavía no hay jornadas cerradas con puntos oficiales."
                  : "La clasificación oficial está en espera de un desempate registrado."}
              </p>
            )}
          </section>

          {/* 4) CALENDARIO DE TEMPORADA (GRID SIMÉTRICO EN ESCRITORIO / SNAP HORIZONTAL EN MÓVIL) */}
          <section
            className="flex-liga-calendar"
            aria-label="Calendario de temporada"
          >
            <header className="flex-liga-section-head">
              <div className="flex-liga-section-head__titles">
                <h2 className="flex-liga-section-head__title">
                  Calendario de temporada
                </h2>
                <p className="flex-liga-calendar__summary">
                  {completed.length} de {totalJornadas} jornadas cerradas
                  {focusJornada
                    ? ` · Jornada ${String(focusJornada.numero).padStart(2, "0")}`
                    : ""}
                </p>
              </div>
              <div
                className="flex-liga-calendar__legend"
                aria-label="Estados de jornada"
              >
                <span className="flex-liga-calendar__legend-item">
                  <span
                    className="flex-liga-cal-dot flex-liga-cal-dot--done"
                    aria-hidden
                  />
                  <span>Finalizada</span>
                </span>
                <span className="flex-liga-calendar__legend-item">
                  <span
                    className="flex-liga-cal-dot flex-liga-cal-dot--live"
                    aria-hidden
                  />
                  <span>Actual</span>
                </span>
                <span className="flex-liga-calendar__legend-item">
                  <span
                    className="flex-liga-cal-dot flex-liga-cal-dot--pending"
                    aria-hidden
                  />
                  <span>Pendiente</span>
                </span>
              </div>
            </header>

            <div
              className={`flex-liga-calendar__grid flex-liga-calendar__grid--cols-${calendarDesktopCols}`}
              data-desktop-cols={calendarDesktopCols}
              data-testid="flex-liga-calendar-grid"
            >
              {sortedJornadas.map((jornada) => {
                const flex = bundle?.jornadas.find(
                  (row) => row.jornadaId === jornada.id
                );
                const status = flexPublicJornadaEstado({
                  estado: jornada.estado,
                  fecha: jornada.fecha,
                  confirmada: flex?.programacionEstado === "confirmada",
                });
                const hasDate =
                  Boolean(jornada.fecha) &&
                  fechaCorta(jornada.fecha) !== "Por programar";
                const cardVariant =
                  status.key === "finalizada"
                    ? "done"
                    : status.key === "en_curso"
                      ? "live"
                      : status.key === "programada" && hasDate
                        ? "next"
                        : "pending";
                const statusLabel =
                  cardVariant === "done"
                    ? "Finalizada"
                    : cardVariant === "live"
                      ? "En curso"
                      : cardVariant === "next"
                        ? "Próxima"
                        : "Pendiente";
                const isFocusCard =
                  focusJornada != null &&
                  jornada.id === focusJornada.id &&
                  !isSeasonFinished;

                const hasContent =
                  cardVariant !== "pending" ||
                  hasDate ||
                  (jornada.partidos?.length ?? 0) > 0 ||
                  (bundle?.participantes?.[jornada.id]?.length ?? 0) > 0;

                const codeLabel = `J${String(jornada.numero).padStart(2, "0")}`;
                const cellInner = (
                  <>
                    <div className="flex-liga-cal-cell__top">
                      <span className="flex-liga-cal-cell__num">
                        {codeLabel}
                      </span>
                      {cardVariant === "done" ? (
                        <span
                          className="flex-liga-cal-check"
                          aria-hidden
                          title="Finalizada"
                        >
                          ✓
                        </span>
                      ) : (
                        <span
                          className={`flex-liga-cal-dot flex-liga-cal-dot--${
                            isFocusCard ? "live" : cardVariant
                          }`}
                          title={statusLabel}
                          aria-hidden
                        />
                      )}
                    </div>

                    <div className="flex-liga-cal-cell__bottom">
                      {isFocusCard && cardVariant !== "pending" ? (
                        <span className="flex-liga-cal-cell__actual">
                          Actual
                        </span>
                      ) : null}
                      <span
                        className={`flex-liga-cal-cell__status flex-liga-cal-cell__status--${cardVariant}`}
                      >
                        {hasDate ? fechaCorta(jornada.fecha) : statusLabel}
                      </span>
                    </div>
                  </>
                );

                const className = `flex-liga-cal-cell flex-liga-cal-cell--${cardVariant}${
                  isFocusCard && cardVariant !== "pending" ? " is-current" : ""
                }${!hasContent ? " is-disabled" : ""}`;

                if (!hasContent) {
                  return (
                    <div
                      key={jornada.id}
                      ref={isFocusCard ? setActiveCalRef : undefined}
                      className={className}
                      aria-label={`${codeLabel} · ${statusLabel}`}
                      title={`${codeLabel} · ${statusLabel}`}
                    >
                      {cellInner}
                    </div>
                  );
                }

                return (
                  <a
                    key={jornada.id}
                    ref={isFocusCard ? setActiveCalRef : undefined}
                    className={className}
                    href={publicLigaJornadaUrl(detalle.id, jornada.numero)}
                    aria-label={`${codeLabel} · ${statusLabel}${
                      hasDate ? ` · ${fechaCorta(jornada.fecha)}` : ""
                    }`}
                    title={`${codeLabel} · ${statusLabel}`}
                  >
                    {cellInner}
                  </a>
                );
              })}
            </div>
          </section>

          {/* DETALLE DE JUGADOR BAJO DEMANDA (MODAL / DRAWER CONTEXTUAL INTACTO) */}
          {selected ? (
            <div
              className="flex-liga-drawer-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={`Detalle de ${names.get(selected.jugadorId) ?? "Jugador"}`}
              onClick={() => setPlayerId(null)}
            >
              <div
                className="flex-liga-drawer"
                onClick={(event) => event.stopPropagation()}
              >
                <header className="flex-liga-drawer__head">
                  <div className="flex-liga-drawer__player">
                    <JugadorAvatar
                      fotoUrl={profiles[selected.jugadorId]?.fotoUrl}
                      nombre={names.get(selected.jugadorId) ?? "Jugador"}
                      size="lg"
                      className="flex-liga-drawer__avatar"
                      alt=""
                    />
                    <div className="flex-liga-drawer__identity">
                      <p className="flex-liga-drawer__kicker">
                        Ficha de temporada
                      </p>
                      <h3 className="flex-liga-drawer__name">
                        {names.get(selected.jugadorId) ?? "Jugador"}
                      </h3>
                      {profiles[selected.jugadorId]?.rivieraId ? (
                        <p className="flex-liga-drawer__riviera-id">
                          {profiles[selected.jugadorId]!.rivieraId}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="flex-liga-drawer__close"
                    aria-label="Cerrar detalle del jugador"
                    onClick={() => setPlayerId(null)}
                  >
                    ✕
                  </button>
                </header>

                <div className="flex-liga-drawer__kpis">
                  <div className="flex-liga-drawer__kpi flex-liga-drawer__kpi--accent">
                    <span className="flex-liga-drawer__kpi-label">
                      Posición actual
                    </span>
                    <strong className="flex-liga-drawer__kpi-val">
                      #{selected.posicion}
                    </strong>
                  </div>
                  <div className="flex-liga-drawer__kpi flex-liga-drawer__kpi--accent">
                    <span className="flex-liga-drawer__kpi-label">Puntos</span>
                    <strong className="flex-liga-drawer__kpi-val">
                      {selected.puntos} PTS
                    </strong>
                  </div>
                  <div className="flex-liga-drawer__kpi">
                    <span className="flex-liga-drawer__kpi-label">
                      Jornadas
                    </span>
                    <strong className="flex-liga-drawer__kpi-val">
                      {selected.jornadasJugadas}
                    </strong>
                  </div>
                </div>

                <div className="flex-liga-drawer__history">
                  <h4 className="flex-liga-drawer__history-title">
                    Detalle por jornada
                  </h4>
                  {series.length === 0 ? (
                    <p className="flex-liga-empty">
                      Este jugador todavía no tiene jornadas cerradas.
                    </p>
                  ) : (
                    <ol className="flex-liga-drawer__history-list">
                      {selected.historial.map((row) => (
                        <li
                          key={`${selected.jugadorId}-${row.jornadaNumero}`}
                          className="flex-liga-drawer__history-row"
                        >
                          <span className="flex-liga-drawer__history-jornada">
                            J{String(row.jornadaNumero).padStart(2, "0")}
                          </span>
                          <span className="flex-liga-drawer__history-pos">
                            Posición #{row.posicion}
                          </span>
                          <span className="flex-liga-drawer__history-pts">
                            {row.puntos}
                            <small>PTS</small>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                <footer className="flex-liga-drawer__footer">
                  <button
                    type="button"
                    className="flex-liga-drawer__btn-secondary"
                    onClick={() => setPlayerId(null)}
                  >
                    Cerrar
                  </button>
                  {profiles[selected.jugadorId]?.rivieraId ? (
                    <a
                      className="flex-liga-drawer__btn-primary"
                      href={buildPublicJugadorByRivieraIdPath(
                        profiles[selected.jugadorId]!.rivieraId!
                      )}
                    >
                      <span>Ver perfil</span>
                      <span aria-hidden>→</span>
                    </a>
                  ) : null}
                </footer>
              </div>
            </div>
          ) : null}
        </PublicModeShell>
      </div>
    </PublicScopedBrandGate>
  );
};

function officialAwards(
  detalle: LigaDetalle,
  bundle: FlexBundle | null
): FlexAward[] {
  const numeroById = new Map(
    detalle.jornadas.map((jornada) => [jornada.id, jornada.numero])
  );
  const closed = new Set(
    detalle.jornadas
      .filter((jornada) => jornada.estado === "completed")
      .map((jornada) => jornada.id)
  );
  return (bundle?.posiciones ?? [])
    .filter((row) => closed.has(row.jornadaId))
    .map((row) => ({
      jornadaNumero: numeroById.get(row.jornadaId) ?? 0,
      jugadorId: row.jugadorId,
      posicion: row.posicion,
      puntos: row.puntos,
    }))
    .filter((row) => row.jornadaNumero > 0);
}

function namesOf(detalle: LigaDetalle): Map<string, string> {
  const map = new Map<string, string>();
  for (const player of detalle.jugadores) map.set(player.id, player.nombre);
  for (const row of detalle.inscripciones) {
    if (row.jugador?.nombre) map.set(row.jugador_id, row.jugador.nombre);
  }
  for (const jornada of detalle.jornadas) {
    for (const pareja of jornada.parejas ?? []) {
      if (pareja.jugador1?.nombre)
        map.set(pareja.jugador1_id, pareja.jugador1.nombre);
      if (pareja.jugador2?.nombre)
        map.set(pareja.jugador2_id, pareja.jugador2.nombre);
    }
  }
  return map;
}
