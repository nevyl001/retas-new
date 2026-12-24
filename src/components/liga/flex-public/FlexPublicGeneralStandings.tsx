import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FlexSeasonRow } from "../../../lib/liga/flex/season";
import { buildPublicJugadorByRivieraIdPath } from "../../jugadores/jugadoresPublicNav";
import { RIVIERA_ISOTIPO_SRC } from "../../jugadores/JugadorPhotoFallback";
import { isPhotographicSplitVsFoto } from "../jornada-public/ligaJornadaMatchNames";
import { FlexNeutralAvatar, playerInitials } from "./flexPublicUi";

export type FlexPublicGeneralProfile = {
  fotoUrl: string | null;
  rivieraId?: string | null;
  rating?: number | null;
};

export type FlexPublicGeneralStandingsProps = {
  rows: readonly FlexSeasonRow[];
  names: ReadonlyMap<string, string>;
  profiles: Readonly<Record<string, FlexPublicGeneralProfile>>;
  closedJornadasCount: number;
};

type PodiumTier = "gold" | "silver" | "bronze";

const SEARCH_THRESHOLD = 15;

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function tierForSlot(slot: 1 | 2 | 3): PodiumTier {
  if (slot === 1) return "gold";
  if (slot === 2) return "silver";
  return "bronze";
}

function tierLabelForPosition(posicion: number): string {
  if (posicion === 1) return "Líder general";
  if (posicion === 2) return "2do lugar";
  if (posicion === 3) return "3er lugar";
  return `#${posicion}`;
}

const GeneralPodiumPortrait: React.FC<{
  name: string;
  fotoUrl: string | null;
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
      className="flex-pub-podium-card__media"
      data-testid="flex-general-podium-media"
    >
      {showPhoto ? (
        <img
          ref={imgRef}
          className="flex-pub-podium-card__photo"
          src={candidate!}
          alt={`Retrato de ${name}`}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
        />
      ) : (
        <div
          className={`flex-pub-podium-card__fallback flex-pub-podium-card__fallback--${tier}`}
          data-testid="flex-general-podium-fallback"
        >
          <span className="flex-pub-podium-card__fallback-glow" aria-hidden />
          <img
            className="flex-pub-podium-card__fallback-mark"
            src={RIVIERA_ISOTIPO_SRC}
            alt=""
            draggable={false}
            decoding="async"
          />
          <span className="flex-pub-podium-card__fallback-initials" aria-hidden>
            {playerInitials(name)}
          </span>
        </div>
      )}
    </div>
  );
};

const GeneralPodiumCard: React.FC<{
  row: FlexSeasonRow;
  slot: 1 | 2 | 3;
  name: string;
  profile: FlexPublicGeneralProfile | undefined;
}> = ({ row, slot, name, profile }) => {
  const tier = tierForSlot(slot);
  const rivieraId = profile?.rivieraId?.trim() || null;
  const profileHref = rivieraId
    ? buildPublicJugadorByRivieraIdPath(rivieraId)
    : null;

  return (
    <article
      className={`flex-pub-podium-card flex-pub-podium-card--slot-${slot} flex-pub-podium-card--${tier}${
        profileHref ? " is-clickable" : ""
      }`}
      data-testid={`flex-general-podium-card-${slot}`}
      data-position={row.posicion}
    >
      <header className="flex-pub-podium-card__topbar">
        <span className="flex-pub-podium-card__rank">#{row.posicion}</span>
        <span className="flex-pub-podium-card__tier-label">
          {tierLabelForPosition(row.posicion)}
        </span>
      </header>

      <div className="flex-pub-podium-card__body">
        <GeneralPodiumPortrait
          name={name}
          fotoUrl={profile?.fotoUrl ?? null}
          tier={tier}
        />

        <div className="flex-pub-podium-card__content">
          <div className="flex-pub-podium-card__identity">
            <h3 className="flex-pub-podium-card__name">
              {profileHref ? (
                <a className="flex-pub-podium-card__link" href={profileHref}>
                  {name}
                </a>
              ) : (
                name
              )}
            </h3>
            {rivieraId ? (
              <p className="flex-pub-podium-card__id">{rivieraId}</p>
            ) : null}
          </div>

          <div className="flex-pub-podium-card__metrics">
            <div className="flex-pub-podium-card__metric flex-pub-podium-card__metric--pts">
              <span className="flex-pub-podium-card__pts-value">
                {row.puntos}
              </span>
              <span className="flex-pub-podium-card__metric-label">
                PTS LIGA
              </span>
            </div>
            <div className="flex-pub-podium-card__metric flex-pub-podium-card__metric--jornadas">
              <span className="flex-pub-podium-card__jornadas-value">
                {row.jornadasJugadas}
              </span>
              <span className="flex-pub-podium-card__metric-label">
                {row.jornadasJugadas === 1 ? "JORNADA" : "JORNADAS"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
};

export const FlexPublicGeneralStandings: React.FC<
  FlexPublicGeneralStandingsProps
> = ({ rows, names, profiles, closedJornadasCount }) => {
  const headingId = useId();
  const searchInputId = useId();
  const [searchQuery, setSearchQuery] = useState("");

  const topThree = useMemo(() => rows.slice(0, 3), [rows]);
  const restRows = useMemo(() => rows.slice(3), [rows]);
  const showSearch = rows.length > SEARCH_THRESHOLD;
  const normalizedQuery = normalizeSearchText(searchQuery);
  const isFiltering = showSearch && normalizedQuery.length > 0;

  const visibleTableRows = useMemo(() => {
    if (!isFiltering) return restRows;
    return rows.filter((row) => {
      const name = names.get(row.jugadorId) ?? "Jugador";
      const rivieraId = profiles[row.jugadorId]?.rivieraId ?? "";
      return (
        normalizeSearchText(name).includes(normalizedQuery) ||
        normalizeSearchText(rivieraId).includes(normalizedQuery)
      );
    });
  }, [isFiltering, restRows, rows, names, profiles, normalizedQuery]);

  const subtitleParts: string[] = ["Puntos oficiales de las jornadas cerradas"];
  if (closedJornadasCount > 0) {
    subtitleParts.push(
      `${closedJornadasCount} ${
        closedJornadasCount === 1 ? "jornada cerrada" : "jornadas cerradas"
      }`
    );
  }
  if (rows.length > 0) {
    subtitleParts.push(
      `${rows.length} ${rows.length === 1 ? "jugador" : "jugadores"}`
    );
  }

  return (
    <section
      className="flex-pub-general-section"
      aria-labelledby={headingId}
    >
      <header className="flex-pub-general-head">
        <div className="flex-pub-general-head__titles">
          <h2 id={headingId} className="flex-pub-section-head__title">
            CLASIFICACIÓN GENERAL
          </h2>
          <p className="flex-pub-section-head__subtitle">
            {subtitleParts.join(" · ")}
          </p>
        </div>
      </header>

      {rows.length === 0 ? (
        <div
          className="flex-pub-general-empty"
          data-testid="flex-general-empty"
        >
          <img
            className="flex-pub-general-empty__mark"
            src={RIVIERA_ISOTIPO_SRC}
            alt=""
            aria-hidden
            decoding="async"
          />
          <p className="flex-pub-general-empty__title">
            Sin clasificación general todavía
          </p>
          <p className="flex-pub-general-empty__copy">
            Todavía no hay jornadas cerradas con puntos oficiales.
          </p>
        </div>
      ) : (
        <>
          <div
            className={`flex-pub-general-podium flex-pub-general-podium--count-${topThree.length}`}
            data-testid="flex-general-podium"
            data-podium-count={topThree.length}
          >
            {topThree.map((row, idx) => (
              <GeneralPodiumCard
                key={row.jugadorId}
                row={row}
                slot={(idx + 1) as 1 | 2 | 3}
                name={names.get(row.jugadorId) ?? "Jugador"}
                profile={profiles[row.jugadorId]}
              />
            ))}
          </div>

          {rows.length > 3 ? (
            <div
              className="flex-pub-general-table-block"
              data-testid="flex-general-table-block"
            >
              <div className="flex-pub-general-table-bar">
                <div className="flex-pub-general-table-bar__meta">
                  <h3 className="flex-pub-general-table-bar__title">
                    {isFiltering
                      ? "Resultados de búsqueda"
                      : "Resto de la clasificación"}
                  </h3>
                  <span className="flex-pub-general-table-bar__count">
                    {isFiltering
                      ? `${visibleTableRows.length} de ${rows.length}`
                      : `Posiciones #4 a #${rows.length}`}
                  </span>
                </div>

                {showSearch ? (
                  <div className="flex-pub-general-search">
                    <label
                      className="flex-pub-sr-only"
                      htmlFor={searchInputId}
                    >
                      Buscar jugador en clasificación general
                    </label>
                    <input
                      id={searchInputId}
                      type="search"
                      className="flex-pub-general-search__input"
                      placeholder="Buscar jugador…"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      autoComplete="off"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        className="flex-pub-general-search__clear"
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
                <div className="flex-pub-empty-card flex-pub-general-search-empty">
                  No se encontraron jugadores para &ldquo;{searchQuery.trim()}
                  &rdquo;.
                </div>
              ) : (
                <div className="flex-pub-standings-card flex-pub-standings-card--general">
                  <div className="flex-pub-standings-table-wrap">
                    <table className="flex-pub-standings-table flex-pub-standings-table--general">
                      <thead>
                        <tr>
                          <th className="is-pos">Pos</th>
                          <th className="is-player">Jugador</th>
                          <th className="is-num">
                            <span className="flex-pub-col-full">Jornadas</span>
                            <span className="flex-pub-col-short" aria-hidden>
                              Jor
                            </span>
                          </th>
                          <th className="is-num is-pts">
                            <span className="flex-pub-col-full">
                              Puntos de liga
                            </span>
                            <span className="flex-pub-col-short" aria-hidden>
                              Pts
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTableRows.map((row) => {
                          const name = names.get(row.jugadorId) ?? "Jugador";
                          const profile = profiles[row.jugadorId];
                          const rivieraId = profile?.rivieraId?.trim() || null;
                          const profileHref = rivieraId
                            ? buildPublicJugadorByRivieraIdPath(rivieraId)
                            : null;
                          const tierClass =
                            row.posicion === 1
                              ? "is-leader"
                              : row.posicion === 2
                                ? "is-silver"
                                : row.posicion === 3
                                  ? "is-bronze"
                                  : undefined;

                          return (
                            <tr key={row.jugadorId} className={tierClass}>
                              <td className="is-pos">
                                <span
                                  className={`flex-pub-standings-pos${
                                    row.posicion <= 3
                                      ? " flex-pub-standings-pos--top"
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
                                        {profileHref ? (
                                          <a href={profileHref}>{rivieraId}</a>
                                        ) : (
                                          rivieraId
                                        )}
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                              <td className="is-num">
                                <span className="flex-pub-standings-pj">
                                  {row.jornadasJugadas}
                                </span>
                              </td>
                              <td className="is-num is-pts">
                                <span className="flex-pub-standings-pts flex-pub-standings-pts--league">
                                  {row.puntos}
                                  <small>PTS</small>
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
};
