import React, { useMemo, useState } from "react";
import { formatMatchDateShort, toMexicoCalendarDate } from "../../../lib/matchDate";
import { formatPartidoFecha } from "../../../lib/torneoExpress/partidoSchedule";
import { useTorneoExpressOgMeta } from "../../../lib/torneoExpress/syncPublicOgMeta";
import type {
  TorneoExpressBannerFit,
  TorneoExpressBundle,
} from "../../../lib/torneoExpress/types";
import { useRetryableImage } from "../../../hooks/useRetryableImage";
import { usePublicTorneoPlayerProfiles } from "../../../hooks/usePublicTorneoPlayerProfiles";
import { navigateAppTo } from "../../../lib/appRouting";
import { getJugadorInitials } from "../../jugadores/JugadorAvatar";
import { TablerIcon } from "../../ui/TablerIcon";
import {
  paintPairSide,
  pairSideFromRoster,
  type TEPublicPairPlayer,
  type TEPublicPairSide,
} from "./TEPublicPairIdentity";
import { TePublicBannerHero } from "./TePublicBannerHero";
import "./te-public-inicio.css";

export interface TEPublicInicioPairItem {
  parejaId: string;
  display: string;
  side: TEPublicPairSide;
  indexInGroup: number;
}

export interface TEPublicInicioGrupoItem {
  id: string;
  nombre: string;
  parejas: TEPublicInicioPairItem[];
}

export interface TEPublicInicioProps {
  torneoId: string;
  torneoNombre: string;
  categoria: string;
  fecha: string;
  grupos: TEPublicInicioGrupoItem[];
  unassignedParejas?: TEPublicInicioPairItem[];
  bannerUrl?: string | null;
  bannerFit?: TorneoExpressBannerFit | null;
  bannerPositionY?: number | null;
  eventoHref?: string | null;
  onCopyLink?: () => void;
  copyMsg?: string;
}

function normalizeSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function weekdayFromFecha(iso: string): string {
  const label = formatPartidoFecha(iso);
  const splitAt = label.lastIndexOf(" ");
  return splitAt > 0 ? label.slice(0, splitAt) : label;
}

function formatTorneoFechaRango(bundle: TorneoExpressBundle): string {
  const fechaIsos: string[] = [];
  for (const grupo of bundle.grupos) {
    const partidos = bundle.partidosPorGrupo[grupo.id] ?? [];
    for (const p of partidos) {
      if (p.programado_en?.trim()) fechaIsos.push(p.programado_en);
    }
  }
  fechaIsos.sort();
  if (fechaIsos.length === 0) {
    return formatPartidoFecha(bundle.torneo.created_at);
  }
  const firstIso = fechaIsos[0]!;
  const lastIso = fechaIsos[fechaIsos.length - 1]!;
  const firstDay = toMexicoCalendarDate(firstIso);
  const lastDay = toMexicoCalendarDate(lastIso);
  const startWeekday = weekdayFromFecha(firstIso);
  const startShort = formatMatchDateShort(firstIso, { includeYear: false });
  if (!firstDay || !lastDay || firstDay === lastDay) {
    return startWeekday ? `${startWeekday} ${startShort}` : startShort;
  }
  const endWeekday = weekdayFromFecha(lastIso);
  const endShort = formatMatchDateShort(lastIso, { includeYear: false });
  return `${startWeekday} ${startShort} – ${endWeekday} ${endShort}`;
}

export function buildTEPublicInicioProps(
  bundle: TorneoExpressBundle
): Omit<TEPublicInicioProps, "onCopyLink" | "copyMsg" | "eventoHref"> {
  const gruposOrdenados = [...bundle.grupos].sort((a, b) => a.orden - b.orden);
  const grupos: TEPublicInicioGrupoItem[] = gruposOrdenados.map((grupo) => {
    const rows = bundle.parejasPorGrupo[grupo.id] ?? [];
    const parejas: TEPublicInicioPairItem[] = rows.map((row, idx) => ({
      parejaId: row.pareja_id,
      display: row.pareja_display ?? row.pareja_id,
      side: pairSideFromRoster({
        isVirtual: row.is_virtual,
        display: row.pareja_display ?? row.pareja_id,
        player1Id: row.player1_id,
        player2Id: row.player2_id,
      }),
      indexInGroup: idx + 1,
    }));
    return {
      id: grupo.id,
      nombre: grupo.nombre,
      parejas,
    };
  });

  const fechaFromMatches = gruposOrdenados
    .flatMap((g) => bundle.partidosPorGrupo[g.id] ?? [])
    .some((p) => Boolean(p.programado_en?.trim()))
    ? formatTorneoFechaRango(bundle)
    : formatPartidoFecha(bundle.torneo.created_at);

  return {
    torneoId: bundle.torneo.id,
    torneoNombre: bundle.torneo.nombre,
    categoria: bundle.torneo.categoria?.trim() ?? "",
    fecha: fechaFromMatches,
    grupos,
    bannerUrl: bundle.torneo.banner_url?.trim() || null,
    bannerFit: bundle.torneo.banner_fit ?? null,
    bannerPositionY: bundle.torneo.banner_position_y ?? 50,
  };
}

function handleSpaNavigation(
  e: React.MouseEvent<HTMLAnchorElement>,
  href: string
): void {
  if (
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    e.button !== 0
  ) {
    return;
  }
  e.preventDefault();
  navigateAppTo(href);
}

const InicioPortrait: React.FC<{ player: TEPublicPairPlayer }> = ({ player }) => {
  const { src, onError } = useRetryableImage(player.fotoUrl);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const initials = getJugadorInitials(player.nombre);
  const level =
    player.rating != null && Number.isFinite(player.rating)
      ? player.rating.toFixed(2)
      : null;

  return (
    <div className="te-inicio-pair__portrait">
      {src ? (
        <>
          {loadedUrl !== src ? (
            <span className="te-inicio-pair__skeleton" aria-hidden="true" />
          ) : null}
          <img
            className="te-inicio-pair__photo"
            data-testid="inicio-portrait-photo"
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setLoadedUrl(src)}
            onError={onError}
          />
        </>
      ) : (
        <div className="te-inicio-pair__fallback" aria-hidden="true">
          <img
            className="te-inicio-pair__club-mark"
            data-testid="inicio-portrait-club-mark"
            src="/riviera-open-isotipo-white.png"
            alt=""
            decoding="async"
          />
          <span className="te-inicio-pair__initials">{initials}</span>
        </div>
      )}
      <span className="te-inicio-pair__shade" aria-hidden="true" />
      <span className="te-inicio-pair__caption">
        <span className="te-inicio-pair__name">{player.nombre}</span>
        {level ? (
          <span className="te-inicio-pair__rating" aria-label={`Nivel ${level}`}>
            {level}
          </span>
        ) : null}
      </span>
    </div>
  );
};

const InicioPairCard: React.FC<{
  torneoId: string;
  grupoId: string | null;
  grupoNombre: string;
  pair: TEPublicInicioPairItem;
  photos: Readonly<Record<string, string | null>>;
  ratings: Readonly<Record<string, number | null>>;
  matched: boolean;
}> = ({
  torneoId,
  grupoId,
  grupoNombre,
  pair,
  photos,
  ratings,
  matched,
}) => {
  const painted = paintPairSide(pair.side, photos, ratings);
  const r1 = painted.player1.rating;
  const r2 = painted.player2?.rating;
  const pairSum =
    r1 != null &&
    Number.isFinite(r1) &&
    r2 != null &&
    Number.isFinite(r2)
      ? (r1 + r2).toFixed(2)
      : null;

  const paddedIndex = String(pair.indexInGroup).padStart(2, "0");
  const targetHref = grupoId
    ? `/torneo-express/${torneoId}/grupos?grupo=${encodeURIComponent(grupoId)}&pareja=${encodeURIComponent(pair.parejaId)}`
    : `/torneo-express/${torneoId}/grupos`;

  return (
    <article
      className={`te-inicio-pair${matched ? " te-inicio-pair--matched" : ""}`}
      data-pareja-id={pair.parejaId}
    >
      <header className="te-inicio-pair__head">
        <span className="te-inicio-pair__index">PAREJA {paddedIndex}</span>
        <span className="te-inicio-pair__grupo-tag">
          <span className="te-inicio-pair__grupo-dot" aria-hidden="true" />
          <span>{grupoNombre}</span>
        </span>
      </header>

      <div
        className={`te-inicio-pair__portraits${
          painted.player2 ? "" : " te-inicio-pair__portraits--solo"
        }`}
      >
        <InicioPortrait player={painted.player1} />
        {painted.player2 ? <InicioPortrait player={painted.player2} /> : null}
      </div>

      <footer className="te-inicio-pair__foot">
        {pairSum ? (
          <span className="te-inicio-pair__sum">Suma {pairSum}</span>
        ) : (
          <span />
        )}
        {grupoId ? (
          <a
            href={targetHref}
            className="te-inicio-pair__cta"
            onClick={(e) => handleSpaNavigation(e, targetHref)}
          >
            <span>Ir a mi grupo</span>
            <span aria-hidden="true">→</span>
          </a>
        ) : null}
      </footer>
    </article>
  );
};

export const TEPublicInicio: React.FC<TEPublicInicioProps> = ({
  torneoId,
  torneoNombre,
  categoria,
  fecha,
  grupos,
  unassignedParejas = [],
  bannerUrl = null,
  bannerFit = null,
  bannerPositionY = 50,
  eventoHref = null,
  onCopyLink,
  copyMsg,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedGrupoId, setSelectedGrupoId] = useState<string | null>(null);

  const allSides = useMemo(
    () => [
      ...grupos.flatMap((g) => g.parejas.map((p) => p.side)),
      ...unassignedParejas.map((p) => p.side),
    ],
    [grupos, unassignedParejas]
  );

  const { photos, ratings } = usePublicTorneoPlayerProfiles(allSides);

  const totalParejas = useMemo(() => {
    const inGroups = grupos.reduce((sum, g) => sum + g.parejas.length, 0);
    return inGroups > 0 ? inGroups : unassignedParejas.length;
  }, [grupos, unassignedParejas.length]);

  useTorneoExpressOgMeta({
    torneoNombre,
    categoria,
    gruposCount: grupos.length,
    parejasCount: totalParejas,
    bannerUrl,
  });

  const normalizedQuery = normalizeSearchText(searchQuery);
  const hasSearch = normalizedQuery.length > 0;
  const hasGrupos = grupos.length > 0;

  const filteredGrupos = useMemo(() => {
    const base =
      selectedGrupoId && !hasSearch
        ? grupos.filter((g) => g.id === selectedGrupoId)
        : grupos;

    if (!hasSearch) {
      return base.map((g) => ({
        ...g,
        parejas: g.parejas,
      }));
    }

    return base
      .map((g) => ({
        ...g,
        parejas: g.parejas.filter((pair) => {
          const hay = normalizeSearchText(
            [
              pair.display,
              pair.side.player1.nombre,
              pair.side.player2?.nombre ?? "",
              g.nombre,
            ].join(" ")
          );
          return hay.includes(normalizedQuery);
        }),
      }))
      .filter((g) => g.parejas.length > 0);
  }, [grupos, hasSearch, normalizedQuery, selectedGrupoId]);

  const filteredUnassigned = useMemo(() => {
    if (!hasSearch) return unassignedParejas;
    return unassignedParejas.filter((pair) => {
      const hay = normalizeSearchText(
        [
          pair.display,
          pair.side.player1.nombre,
          pair.side.player2?.nombre ?? "",
        ].join(" ")
      );
      return hay.includes(normalizedQuery);
    });
  }, [hasSearch, normalizedQuery, unassignedParejas]);

  const cleanCat = categoria.trim();
  const gamesHref = `/torneo-express/${torneoId}/grupos`;
  const subParts = [
    hasGrupos
      ? `${grupos.length} ${grupos.length === 1 ? "grupo" : "grupos"}`
      : null,
    `${totalParejas} ${totalParejas === 1 ? "pareja" : "parejas"}`,
    fecha.trim() || null,
  ].filter(Boolean);

  return (
    <div className="te-inicio-pub">
      <TePublicBannerHero
        bannerUrl={bannerUrl}
        bannerFit={bannerFit}
        bannerPositionY={bannerPositionY}
        title={torneoNombre}
        layout="hero"
      />

      <header className="te-inicio-pub__hero">
        {eventoHref ? (
          <a
            href={eventoHref}
            className="te-inicio-pub__back-evento"
            onClick={(e) => handleSpaNavigation(e, eventoHref)}
          >
            ← Volver al evento
          </a>
        ) : null}

        <div className="te-inicio-pub__hero-top">
          <div className="te-inicio-pub__hero-copy">
            {cleanCat ? (
              <div className="te-inicio-pub__eyebrow">
                <span className="te-inicio-pub__cat-pill">{cleanCat}</span>
              </div>
            ) : null}
            <h1 className="te-inicio-pub__title">{torneoNombre}</h1>
            <p className="te-inicio-pub__sub">{subParts.join(" · ")}</p>
          </div>

          <div className="te-inicio-pub__actions">
            {onCopyLink ? (
              <button
                type="button"
                className={`te-inicio-pub__share-btn${
                  copyMsg ? " te-inicio-pub__share-btn--done" : ""
                }`}
                onClick={onCopyLink}
                aria-live="polite"
              >
                <TablerIcon name={copyMsg ? "check" : "share"} size={15} />
                <span>{copyMsg || "Copiar enlace"}</span>
              </button>
            ) : null}
            <a
              href={gamesHref}
              className="te-inicio-pub__games-link"
              onClick={(e) => handleSpaNavigation(e, gamesHref)}
            >
              <span>Ver juegos y tablas</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </header>

      <section
        className="te-inicio-pub__locate"
        aria-label="Ubícate en segundos"
      >
        <div className="te-inicio-pub__search-wrap">
          <TablerIcon
            name="search"
            size={17}
            className="te-inicio-pub__search-icon"
          />
          <input
            type="search"
            className="te-inicio-pub__search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Busca tu nombre o tu pareja..."
            aria-label="Busca tu nombre o tu pareja"
          />
          {searchQuery ? (
            <button
              type="button"
              className="te-inicio-pub__search-clear"
              aria-label="Limpiar búsqueda"
              onClick={() => setSearchQuery("")}
            >
              ✕
            </button>
          ) : null}
        </div>

        {hasGrupos && grupos.length > 1 ? (
          <nav className="te-inicio-pub__pills" aria-label="Filtrar por grupo">
            <button
              type="button"
              className={`te-inicio-pub__pill${
                selectedGrupoId == null ? " te-inicio-pub__pill--active" : ""
              }`}
              aria-pressed={selectedGrupoId == null}
              onClick={() => setSelectedGrupoId(null)}
            >
              Todos
            </button>
            {grupos.map((g) => {
              const active = selectedGrupoId === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`te-inicio-pub__pill${
                    active ? " te-inicio-pub__pill--active" : ""
                  }`}
                  aria-pressed={active}
                  onClick={() => setSelectedGrupoId(g.id)}
                >
                  {g.nombre}
                </button>
              );
            })}
          </nav>
        ) : null}
      </section>

      {hasGrupos ? (
        filteredGrupos.length === 0 ? (
          <p className="te-inicio-pub__empty">
            No encontramos jugadores ni parejas con “{searchQuery.trim()}”.
          </p>
        ) : (
          <div className="te-inicio-pub__sections">
            {filteredGrupos.map((grupo) => {
              const cols =
                grupo.parejas.length === 2
                  ? 2
                  : grupo.parejas.length === 4
                    ? 4
                    : 3;
              const groupHref = `/torneo-express/${torneoId}/grupos?grupo=${encodeURIComponent(grupo.id)}`;
              return (
                <section
                  key={grupo.id}
                  className="te-inicio-pub__group"
                  aria-label={grupo.nombre}
                >
                  <div className="te-inicio-pub__group-head">
                    <div className="te-inicio-pub__group-title-wrap">
                      <h2 className="te-inicio-pub__group-title">
                        {grupo.nombre}
                      </h2>
                      <span className="te-inicio-pub__group-badge">
                        {grupo.parejas.length}{" "}
                        {grupo.parejas.length === 1 ? "pareja" : "parejas"}
                      </span>
                    </div>
                    <a
                      href={groupHref}
                      className="te-inicio-pub__group-link"
                      onClick={(e) => handleSpaNavigation(e, groupHref)}
                    >
                      <span>Ver juegos y tabla</span>
                      <span aria-hidden="true">→</span>
                    </a>
                  </div>

                  <div className="te-inicio-pub__pairs-grid" data-cols={cols}>
                    {grupo.parejas.map((pair) => (
                      <InicioPairCard
                        key={pair.parejaId}
                        torneoId={torneoId}
                        grupoId={grupo.id}
                        grupoNombre={grupo.nombre}
                        pair={pair}
                        photos={photos}
                        ratings={ratings}
                        matched={hasSearch}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )
      ) : filteredUnassigned.length === 0 ? (
        <p className="te-inicio-pub__empty">
          {hasSearch
            ? `No encontramos jugadores ni parejas con “${searchQuery.trim()}”.`
            : "Aún no hay parejas inscritas."}
        </p>
      ) : (
        <section className="te-inicio-pub__group" aria-label="Parejas inscritas">
          <div className="te-inicio-pub__group-head">
            <div className="te-inicio-pub__group-title-wrap">
              <h2 className="te-inicio-pub__group-title">Parejas inscritas</h2>
              <span className="te-inicio-pub__group-badge">
                Grupo por asignar
              </span>
            </div>
          </div>
          <div
            className="te-inicio-pub__pairs-grid"
            data-cols={
              filteredUnassigned.length === 2
                ? 2
                : filteredUnassigned.length === 4
                  ? 4
                  : 3
            }
          >
            {filteredUnassigned.map((pair) => (
              <InicioPairCard
                key={pair.parejaId}
                torneoId={torneoId}
                grupoId={null}
                grupoNombre="Grupo por asignar"
                pair={pair}
                photos={photos}
                ratings={ratings}
                matched={hasSearch}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
