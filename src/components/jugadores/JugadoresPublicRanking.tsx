import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ClubExperienceScope,
  PublicEventBrandIdentity,
  RIVIERA_CO_BRAND_ATTRIBUTION,
  useClubExperience,
  useOrganizerDisplayName,
} from "../../club-experience";
import {
  JUGADOR_CATEGORIA_LABELS,
  JUGADOR_CATEGORIA_SHORT_LABELS,
  JUGADOR_CATEGORIAS_ORDER,
} from "../../lib/rivieraJugadores/constants";
import { RIVIERA_RANKING_PUBLIC_POLL_INTERVAL_MS } from "../../lib/rivieraJugadores/publicPoll";
import { listInternalClubJugadoresRanking } from "../../lib/rivieraJugadores/rivieraJugadoresService";
import { resolveOrganizerDisplayName } from "../../lib/organizer/organizerDisplayName";
import { subscribeRivieraRanking } from "../../lib/rivieraJugadores/subscribeRivieraRanking";
import { rankingPosicionesFromSortedForClub, rankingPuntosClubLocal } from "../../lib/rivieraJugadores/rankingPosition";
import {
  invalidatePublicRankingCache,
  readPublicRankingCache,
  writePublicRankingCache,
} from "../../lib/rivieraJugadores/publicRankingCache";
import { useVisiblePolling } from "../../hooks/useVisiblePolling";
import {
  prefetchOrganizerDisplayNames,
  resolveOrigenConcedidoOrganizadorId,
} from "../../lib/rivieraJugadores/grantedRankingDisplay";
import { navigateAppTo } from "../../lib/appRouting";
import {
  getPublicOrganizadorIdFromPath,
  getPublicOrganizadorIdFromSearch,
  getPublicOrganizadorIdWithoutUser,
  PUBLIC_ORGANIZER_RPC_FALLBACK,
} from "../../lib/rivieraJugadores/publicOrganizador";
import type {
  RivieraJugadorCategoria,
  RivieraJugadorWithStats,
} from "../../lib/rivieraJugadores/types";
import type { RivieraJugadorGenero } from "../../lib/rivieraJugadores/genero";
import {
  RIVIERA_GENERO_LABELS,
  RIVIERA_GENERO_RANKING_TITLE,
  RIVIERA_GENERO_REGISTRY_TITLE,
} from "../../lib/rivieraJugadores/genero";
import { TablerIcon } from "../ui/TablerIcon";
import { PublicModeShell } from "../platform/PublicModeShell";
import { StatusBadge } from "../platform/StatusBadge";
import { JugadorAvatar } from "./JugadorAvatar";
import { RivieraIdBadgeFromJugador } from "./RivieraIdBadge";
import { JugadoresPublicShell } from "./JugadoresPublicShell";
import { JugadoresPublicParticipaciones } from "./JugadoresPublicParticipaciones";
import {
  buildInternalClubRankingUrl,
  buildRankingComoFuncionaPath,
  navigateInternalClubJugadorFicha,
  navigatePublicJugadorFicha,
} from "./jugadoresPublicNav";
import { JugadoresGeneroTabs } from "./JugadoresGeneroTabs";
import { RankingInternoDisclaimer } from "./RankingInternoDisclaimer";
import { RankingPodio } from "./RankingPodio";
import { RankingPtsDisplay } from "./RankingPtsDisplay";
import { RankingPuntosTeaser } from "./RankingPuntosTeaser";
import {
  matchesRankingSearch,
  readStoredPublicRankingCategoria,
  splitRankingPresentation,
  writeStoredPublicRankingCategoria,
} from "./rankingPublicUi";
import "./riviera-jugadores-public-ranking.css";

interface JugadoresPublicRankingProps {
  /** Org de la ruta `/ranking/o/{id}` (evita mezclar rankings entre perfiles). */
  organizadorId?: string;
  genero?: RivieraJugadorGenero;
}

function resolvePublicRankingOrgId(routeOrganizadorId?: string): string | null {
  return (
    routeOrganizadorId?.trim() ||
    getPublicOrganizadorIdFromPath() ||
    getPublicOrganizadorIdWithoutUser() ||
    null
  );
}

type RankingView = "ranking" | "participaciones";

/** Permite abrir directo en `?vista=participaciones` (compartible/bookmarkeable). */
function readInitialRankingView(): RankingView {
  if (typeof window === "undefined") return "ranking";
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("vista") === "participaciones" ? "participaciones" : "ranking";
  } catch {
    return "ranking";
  }
}

/** Solo actualiza la URL (sin navegación/recarga) -- cambiar de tab no debe apilar historial. */
function writeRankingViewToUrl(view: RankingView): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (view === "participaciones") {
      url.searchParams.set("vista", "participaciones");
    } else {
      url.searchParams.delete("vista");
    }
    window.history.replaceState({}, "", url.pathname + url.search);
  } catch {
    /* ignore */
  }
}

function RankingFooter() {
  const { isClubBranded, isScopeBrandingReady, brandingStatus } =
    useClubExperience();
  const organizerName = useOrganizerDisplayName();
  if (!isScopeBrandingReady || brandingStatus === "pending") {
    return <footer className="rjp-ranking-footer" aria-hidden />;
  }
  const organizerLine = isClubBranded
    ? `${organizerName} ${RIVIERA_CO_BRAND_ATTRIBUTION}`
    : organizerName;
  return (
    <footer className="rjp-ranking-footer">
      {organizerLine} · Vive el pádel diferente
    </footer>
  );
}

function RankingHero({
  genero,
  categoria,
  playerCount,
  loading,
  view,
}: {
  genero: RivieraJugadorGenero;
  categoria: RivieraJugadorCategoria;
  playerCount: number;
  loading: boolean;
  view: RankingView;
}) {
  const { isScopeBrandingReady, brandingStatus } = useClubExperience();
  const organizerName = useOrganizerDisplayName();
  const brandingReady =
    isScopeBrandingReady && brandingStatus !== "pending";

  const personaLabel =
    genero === "F"
      ? playerCount === 1
        ? "jugadora"
        : "jugadoras"
      : playerCount === 1
        ? "jugador"
        : "jugadores";

  return (
    <header className="rjp-ranking-hero">
      <div className="rjp-ranking-hero__top">
        <PublicEventBrandIdentity className="rjp-ranking-hero__brand" />
        <StatusBadge variant="muted">Ranking interno</StatusBadge>
      </div>
      <div className="rjp-ranking-hero__heading">
        <h1 className="rjp-ranking-hero__title">
          {RIVIERA_GENERO_RANKING_TITLE[genero]}
        </h1>
        {view === "ranking" ? (
          <p className="rjp-ranking-hero__count" aria-live="polite">
            {loading ? "Cargando…" : `${playerCount} ${personaLabel}`}
          </p>
        ) : null}
      </div>
      <p className="rjp-ranking-hero__meta">
        <span>{RIVIERA_GENERO_LABELS[genero]}</span>
        <span className="rjp-ranking-hero__dot" aria-hidden>
          ·
        </span>
        <span>{JUGADOR_CATEGORIA_LABELS[categoria]}</span>
        {brandingReady ? (
          <>
            <span className="rjp-ranking-hero__dot" aria-hidden>
              ·
            </span>
            <span>{organizerName}</span>
          </>
        ) : null}
      </p>
    </header>
  );
}

function RankingSkeleton() {
  return (
    <div className="rjp-ranking-skeleton" aria-hidden>
      <div className="rjp-ranking-skeleton__hero">
        <div className="rjp-sk rjp-sk--brand" />
        <div className="rjp-sk rjp-sk--title" />
        <div className="rjp-sk rjp-sk--line" />
      </div>
      <div className="rjp-sk rjp-sk--tabs" />
      <div className="rjp-ranking-skeleton__cats">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rjp-sk rjp-sk--chip" />
        ))}
      </div>
      <div className="rjp-ranking-skeleton__podio">
        <div className="rjp-sk rjp-sk--podio" />
        <div className="rjp-sk rjp-sk--podio" />
        <div className="rjp-sk rjp-sk--podio" />
      </div>
      <div className="rjp-ranking-skeleton__rows">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rjp-sk rjp-sk--row" />
        ))}
      </div>
    </div>
  );
}

export const JugadoresPublicRanking: React.FC<JugadoresPublicRankingProps> = ({
  organizadorId: routeOrganizadorId,
  genero = "M",
}) => {
  const orgId = useMemo(
    () => resolvePublicRankingOrgId(routeOrganizadorId),
    [routeOrganizadorId]
  );
  const [categoria, setCategoria] = useState<RivieraJugadorCategoria>(() => {
    const resolved =
      routeOrganizadorId?.trim() ||
      getPublicOrganizadorIdFromPath() ||
      getPublicOrganizadorIdWithoutUser() ||
      null;
    return readStoredPublicRankingCategoria(resolved, genero) ?? "open";
  });
  const [jugadores, setJugadores] = useState<RivieraJugadorWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [view, setView] = useState<RankingView>(readInitialRankingView);
  const loadGenerationRef = useRef(0);
  const activeSelectionRef = useRef({ orgId, categoria, genero });
  activeSelectionRef.current = { orgId, categoria, genero };

  const handleViewChange = useCallback((next: RankingView) => {
    setView(next);
    writeRankingViewToUrl(next);
  }, []);

  const jugadoresVisibles = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return jugadores;
    return jugadores.filter((j) => matchesRankingSearch(j, q));
  }, [jugadores, searchQuery]);

  const rankingRanks = useMemo(
    () => rankingPosicionesFromSortedForClub(jugadoresVisibles, orgId),
    [jugadoresVisibles, orgId]
  );

  const isSearching = searchQuery.trim().length > 0;
  const {
    showPodio,
    podio: podioJugadores,
    list: listJugadores,
    listOffset: listRankOffset,
  } = useMemo(
    () =>
      splitRankingPresentation(jugadoresVisibles, { searching: isSearching }),
    [jugadoresVisibles, isSearching]
  );

  useEffect(() => {
    try {
      sessionStorage.removeItem("riviera_public_organizador_id");
    } catch {
      /* ignore */
    }

    const queryOrg = getPublicOrganizadorIdFromSearch();
    const pathOrg = getPublicOrganizadorIdFromPath();
    if (queryOrg && !pathOrg && !routeOrganizadorId) {
      navigateAppTo(buildInternalClubRankingUrl(queryOrg, genero));
    }
  }, [routeOrganizadorId, genero]);

  useEffect(() => {
    const stored = readStoredPublicRankingCategoria(orgId, genero);
    setCategoria(stored ?? "open");
  }, [orgId, genero]);

  useEffect(() => {
    writeStoredPublicRankingCategoria(orgId, genero, categoria);
  }, [orgId, genero, categoria]);

  const scopeOrgId = orgId ?? routeOrganizadorId?.trim() ?? null;

  const openPlayer = useCallback(
    (j: RivieraJugadorWithStats) => {
      if (orgId) {
        const idx = jugadoresVisibles.findIndex((row) => row.id === j.id);
        const pos =
          idx >= 0 && rankingRanks[idx] != null ? rankingRanks[idx]! : null;
        navigateInternalClubJugadorFicha(j.id, orgId, {
          jugadorId: j.id,
          organizadorId: orgId,
          nombre: j.nombre,
          fotoUrl: j.foto_url ?? null,
          categoria: j.categoria,
          genero: j.genero ?? null,
          posicion: pos,
          puntosClub: rankingPuntosClubLocal(j, orgId),
          rivieraId: j.riviera_id ?? null,
        });
        return;
      }
      navigatePublicJugadorFicha(j.slug);
    },
    [orgId, rankingRanks, jugadoresVisibles]
  );

  const load = useCallback(async (opts?: { silent?: boolean; bypassCache?: boolean }) => {
    const silent = opts?.silent ?? false;
    const bypassCache = opts?.bypassCache ?? false;
    const generation = ++loadGenerationRef.current;
    const selection = { orgId, categoria, genero };

    const isCurrent = () =>
      generation === loadGenerationRef.current &&
      activeSelectionRef.current.orgId === selection.orgId &&
      activeSelectionRef.current.categoria === selection.categoria &&
      activeSelectionRef.current.genero === selection.genero;

    if (!orgId) {
      setJugadores([]);
      setError(
        "No hay ranking en esta ruta. Abre el ranking desde el registro de jugadores."
      );
      if (!silent) setLoading(false);
      return;
    }

    if (!silent) {
      setLoading(true);
      setError(null);
      if (!bypassCache) {
        const cached = readPublicRankingCache(orgId, categoria, genero);
        if (cached) {
          setJugadores(cached);
        } else {
          // Evita podio/tabla de otra categoría/género bajo el encabezado nuevo.
          setJugadores([]);
        }
      }
    } else {
      setError(null);
    }

    try {
      void resolveOrganizerDisplayName(orgId);
      const rows = await listInternalClubJugadoresRanking(
        orgId,
        categoria,
        genero,
        PUBLIC_ORGANIZER_RPC_FALLBACK
      );
      if (!isCurrent()) return;
      writePublicRankingCache(orgId, categoria, genero, rows);
      setJugadores(rows);
      void prefetchOrganizerDisplayNames([
        orgId,
        ...rows.map((j) => resolveOrigenConcedidoOrganizadorId(j)),
        ...rows.flatMap(
          (j) =>
            j.careerPuntosByClub?.map((c) => c.organizadorId) ??
            j.pointsBreakdown?.pointsByClub.map((c) => c.organizador_id) ??
            []
        ),
      ]).then(() => {
        if (!isCurrent()) return;
        setJugadores((prev) => (prev === rows ? [...prev] : prev));
      });
    } catch (e) {
      if (!isCurrent()) return;
      setError(e instanceof Error ? e.message : "No se pudo cargar el ranking");
      if (!silent) setJugadores([]);
    } finally {
      if (!silent && isCurrent()) {
        setLoading(false);
      }
    }
  }, [orgId, categoria, genero]);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (view === "ranking") void loadRef.current();
  }, [load, view]);

  useEffect(() => {
    if (!orgId || view !== "ranking") return;

    return subscribeRivieraRanking(orgId, () => {
      invalidatePublicRankingCache(orgId);
      void loadRef.current({ silent: true, bypassCache: true });
    });
  }, [orgId, view]);

  useVisiblePolling({
    callback: () => {
      invalidatePublicRankingCache(orgId);
      return loadRef.current({ silent: true, bypassCache: true });
    },
    intervalMs: RIVIERA_RANKING_PUBLIC_POLL_INTERVAL_MS,
    enabled: Boolean(orgId) && view === "ranking",
    runImmediately: false,
  });

  useEffect(() => {
    setSearchQuery("");
  }, [categoria, genero]);

  useEffect(() => {
    const active = document.querySelector<HTMLElement>(
      ".rjp-ranking-cats .rjp-cat-chip--active"
    );
    active?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [categoria]);

  return (
    <ClubExperienceScope
      organizadorId={scopeOrgId}
      pendingUntilOrganizador={!scopeOrgId}
    >
      <JugadoresPublicShell variant="ranking">
        <PublicModeShell className="rjp-ranking-shell">
          <div className="rjp-ranking">
            <RankingHero
              genero={genero}
              categoria={categoria}
              playerCount={jugadores.length}
              loading={loading}
              view={view}
            />

            <div className="rjp-ranking-controls">
              <div className="rjp-ranking-controls__row rjp-ranking-controls__row--primary">
                <JugadoresGeneroTabs
                  className="rjp-ranking-genero-tabs"
                  genero={genero}
                  onChange={(g) =>
                    orgId
                      ? navigateAppTo(buildInternalClubRankingUrl(orgId, g))
                      : undefined
                  }
                />

                <div
                  className="rjp-view-tabs"
                  role="tablist"
                  aria-label="Ranking o Participaciones"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === "ranking"}
                    className={`rjp-view-tabs__btn${
                      view === "ranking" ? " rjp-view-tabs__btn--active" : ""
                    }`}
                    onClick={() => handleViewChange("ranking")}
                  >
                    Ranking
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === "participaciones"}
                    className={`rjp-view-tabs__btn${
                      view === "participaciones"
                        ? " rjp-view-tabs__btn--active"
                        : ""
                    }`}
                    onClick={() => handleViewChange("participaciones")}
                  >
                    Participaciones
                  </button>
                </div>
              </div>

              <div className="rjp-ranking-controls__row rjp-ranking-controls__row--secondary">
                <div
                  className="rjp-ranking-cats"
                  role="tablist"
                  aria-label="Categorías"
                >
                  {JUGADOR_CATEGORIAS_ORDER.map((cat) => {
                    const active = categoria === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-current={active ? "true" : undefined}
                        className={`rjp-cat-chip${
                          active ? " rjp-cat-chip--active" : ""
                        }${cat === "open" ? " rjp-cat-chip--open" : ""}`}
                        onClick={() => setCategoria(cat)}
                      >
                        {cat === "open" && (
                          <TablerIcon
                            name="trophy"
                            size={14}
                            className="rjp-cat-chip__icon"
                          />
                        )}
                        <span className="rjp-cat-chip__short">
                          {JUGADOR_CATEGORIA_SHORT_LABELS[cat]}
                        </span>
                        <span className="rjp-cat-chip__full">
                          {JUGADOR_CATEGORIA_LABELS[cat]}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {view === "ranking" ? (
                  <div className="rjp-ranking-toolbar">
                    <label className="rjp-ranking-search">
                      <span className="sr-only">
                        Buscar por nombre o Riviera ID
                      </span>
                      <TablerIcon
                        name="search"
                        size={18}
                        className="rjp-ranking-search__icon"
                        aria-hidden
                      />
                      <input
                        type="search"
                        className="rjp-ranking-search__input"
                        placeholder="Buscar nombre o Riviera ID"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        autoComplete="off"
                        enterKeyHint="search"
                      />
                      {searchQuery ? (
                        <button
                          type="button"
                          className="rjp-ranking-search__clear"
                          onClick={() => setSearchQuery("")}
                          aria-label="Limpiar búsqueda"
                        >
                          <TablerIcon name="x" size={16} />
                        </button>
                      ) : null}
                    </label>
                  </div>
                ) : null}
              </div>
            </div>

            <section
              className="rjp-ranking-main"
              aria-label={
                view === "ranking"
                  ? "Ranking por categoría"
                  : "Participaciones mensuales"
              }
            >
              {view === "participaciones" ? (
                <JugadoresPublicParticipaciones
                  organizadorId={orgId}
                  genero={genero}
                  categoria={categoria}
                />
              ) : (
              <>
              <div className="rjp-ranking-body">
                {loading && jugadores.length === 0 ? (
                  <RankingSkeleton />
                ) : null}

                {error ? (
                  <p className="rjp-ranking-empty" role="alert">
                    {error}
                  </p>
                ) : null}

                {!error && !loading && jugadores.length === 0 ? (
                  <div className="rjp-ranking-empty-state">
                    <p className="rjp-ranking-empty-state__title">
                      Aún no hay {RIVIERA_GENERO_REGISTRY_TITLE[genero]} en{" "}
                      {JUGADOR_CATEGORIA_LABELS[categoria]}
                    </p>
                    <p className="rjp-ranking-empty-state__hint">
                      Si un jugador cambió de categoría, búscalo en su nueva
                      categoría.
                    </p>
                  </div>
                ) : null}

                {!error &&
                !loading &&
                jugadores.length > 0 &&
                jugadoresVisibles.length === 0 ? (
                  <div className="rjp-ranking-empty-state">
                    <p className="rjp-ranking-empty-state__title">
                      Sin resultados para “{searchQuery.trim()}”
                    </p>
                    <p className="rjp-ranking-empty-state__hint">
                      Prueba otro nombre o Riviera ID en esta categoría.
                    </p>
                    <button
                      type="button"
                      className="rjp-ranking-empty-state__action"
                      onClick={() => setSearchQuery("")}
                    >
                      Limpiar búsqueda
                    </button>
                  </div>
                ) : null}

                {!error && jugadoresVisibles.length > 0 ? (
                  <>
                    {showPodio ? (
                      <RankingPodio
                        jugadores={podioJugadores}
                        ranks={rankingRanks.slice(0, 3)}
                        clubOrganizadorId={orgId}
                        internalClub
                        onSelect={(slug) => {
                          const j = jugadoresVisibles.find(
                            (row) => row.slug === slug
                          );
                          if (j) openPlayer(j);
                        }}
                      />
                    ) : null}

                    {listJugadores.length > 0 ? (
                      <>
                        <div className="rjp-ranking-list-head">
                          <h2 className="rjp-ranking-list-head__title">
                            {showPodio ? "Ranking completo" : "Ranking"}
                          </h2>
                          {showPodio ? (
                            <p className="rjp-ranking-list-head__note">
                              Incluye del 4.º en adelante
                            </p>
                          ) : null}
                        </div>

                        <div
                          className="rjp-ranking-list-cols"
                          aria-hidden
                        >
                          <span className="rjp-ranking-list-cols__pos">
                            Pos.
                          </span>
                          <span className="rjp-ranking-list-cols__avatar" />
                          <span className="rjp-ranking-list-cols__player">
                            Jugador
                          </span>
                          <span className="rjp-ranking-list-cols__id">
                            Riviera ID
                          </span>
                          <span className="rjp-ranking-list-cols__cat">
                            Categoría
                          </span>
                          <span className="rjp-ranking-list-cols__pts">
                            Puntos
                          </span>
                          <span className="rjp-ranking-list-cols__chev" />
                        </div>

                        <ul
                          className={`rjp-ranking-list${
                            loading ? " is-loading" : ""
                          }`}
                        >
                          {listJugadores.map((j, idx) => {
                            const pos =
                              rankingRanks[idx + listRankOffset] ??
                              idx + listRankOffset + 1;
                            const catLabel =
                              JUGADOR_CATEGORIA_LABELS[categoria];
                            return (
                              <li key={j.id}>
                                <button
                                  type="button"
                                  className="rjp-ranking-card"
                                  onClick={() => openPlayer(j)}
                                  aria-label={`Ver perfil de ${j.nombre}, posición ${pos}`}
                                >
                                  <span className="rjp-ranking-card__rank">
                                    #{pos}
                                  </span>
                                  <JugadorAvatar
                                    fotoUrl={j.foto_url}
                                    nombre={j.nombre}
                                    size="md"
                                    className="rjp-ranking-card__avatar"
                                  />
                                  <div className="rjp-ranking-card__body">
                                    <span className="rjp-ranking-card__name">
                                      {j.nombre}
                                    </span>
                                    <span className="rjp-ranking-card__id-mobile">
                                      <RivieraIdBadgeFromJugador
                                        jugador={j}
                                        embedded
                                      />
                                    </span>
                                  </div>
                                  <span className="rjp-ranking-card__id-desktop">
                                    <RivieraIdBadgeFromJugador
                                      jugador={j}
                                      embedded
                                    />
                                  </span>
                                  <span className="rjp-ranking-card__cat">
                                    {catLabel}
                                  </span>
                                  <RankingPtsDisplay
                                    jugador={j}
                                    clubOrganizadorId={orgId}
                                    internalClub
                                    className="rjp-ranking-card__pts"
                                    variant="stacked"
                                  />
                                  <TablerIcon
                                    name="chevron-right"
                                    size={18}
                                    className="rjp-ranking-card__chev"
                                    aria-hidden
                                  />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    ) : null}
                  </>
                ) : null}
              </div>
              </>
              )}
            </section>

            {view === "ranking" ? (
            <section className="rjp-ranking-rules" aria-labelledby="rjp-rules-title">
              <button
                type="button"
                id="rjp-rules-title"
                className="rjp-ranking-rules__toggle"
                aria-expanded={rulesOpen}
                aria-controls="rjp-rules-panel"
                onClick={() => setRulesOpen((v) => !v)}
              >
                <span className="rjp-ranking-rules__toggle-text">
                  <span className="rjp-ranking-rules__eyebrow">
                    Cómo funciona este ranking
                  </span>
                  <span className="rjp-ranking-rules__label">
                    Ver reglas y sistema de puntos
                  </span>
                </span>
                <TablerIcon
                  name={rulesOpen ? "chevron-up" : "chevron-down"}
                  size={20}
                  className="rjp-ranking-rules__chev"
                  aria-hidden
                />
              </button>
              <div
                id="rjp-rules-panel"
                className={`rjp-ranking-rules__panel${
                  rulesOpen ? " rjp-ranking-rules__panel--open" : ""
                }`}
                hidden={!rulesOpen}
              >
                <RankingInternoDisclaimer
                  organizadorId={orgId}
                  className="rjp-ranking-rules__disclaimer"
                />
                <a
                  className="rjp-ranking-rules__cta"
                  href={buildRankingComoFuncionaPath()}
                >
                  Ver reglas completas
                  <TablerIcon name="chevron-right" size={18} />
                </a>
                <RankingPuntosTeaser />
              </div>
            </section>
            ) : null}

            <RankingFooter />
          </div>
        </PublicModeShell>
      </JugadoresPublicShell>
    </ClubExperienceScope>
  );
};
