import React from "react";
import {
  sortPlayerClubRankingAccounts,
  type PlayerClubRankingEntry,
} from "../../lib/rivieraJugadores/playerClubRankings";
import { TablerIcon } from "../ui/TablerIcon";

export interface JugadorClubRankingsDirectoryProps {
  accounts: PlayerClubRankingEntry[];
  loading?: boolean;
  onSelectClub: (entry: PlayerClubRankingEntry) => void;
}

function clubMonogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "RO";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export const JugadorClubRankingsDirectory: React.FC<
  JugadorClubRankingsDirectoryProps
> = ({ accounts, loading = false, onSelectClub }) => {
  const hasAnyRankedActivity = accounts.some(
    (a) => a.points !== 0 || a.posicion != null
  );
  const activeAccounts = sortPlayerClubRankingAccounts(
    accounts.filter(
      (a) =>
        a.points !== 0 ||
        a.posicion != null ||
        a.isContextClub ||
        (a.isRegistrationClub && hasAnyRankedActivity)
    )
  );

  return (
    <section
      className="rjp-club-ranks"
      aria-label="Rankings del jugador por club"
    >
      <header className="rjp-club-ranks__head">
        <div className="rjp-club-ranks__title-group">
          <h2 className="rjp-club-ranks__title">Rankings del jugador</h2>
          {activeAccounts.length > 1 ? (
            <span className="rjp-club-ranks__count">
              {activeAccounts.length} clubes
            </span>
          ) : null}
        </div>
        <span className="rjp-club-ranks__hint">
          Clasificación independiente por cuenta
        </span>
      </header>

      {activeAccounts.length === 0 ? (
        <div className="rjp-club-ranks__empty">
          {loading ? "Cargando clasificaciones…" : "Sin clasificación activa aún"}
        </div>
      ) : (
        <div
          className={`rjp-club-ranks__grid rjp-club-ranks__grid--cols-${Math.min(
            3,
            activeAccounts.length === 4 ? 2 : activeAccounts.length
          )}`}
          data-count={activeAccounts.length}
        >
          {activeAccounts.map((acc) => {
            const title =
              acc.clubName.toLowerCase() === "club"
                ? "Ranking del Club"
                : `Ranking ${acc.clubName}`;
            const posText =
              acc.posicion != null
                ? `#${acc.posicion}`
                : acc.posicionLoading
                  ? "…"
                  : "—";

            return (
              <button
                key={acc.organizadorId}
                type="button"
                className={`rjp-club-ranks__card${
                  acc.isRegistrationClub ? " is-origin" : ""
                }${acc.isContextClub ? " is-active" : ""}`}
                onClick={() => onSelectClub(acc)}
                aria-label={`${title}${
                  acc.isRegistrationClub ? " (Club de registro)" : ""
                }, posición ${posText}, ${acc.points.toLocaleString(
                  "es-MX"
                )} pts — Ver ranking`}
              >
                <div className="rjp-club-ranks__card-left">
                  <span className="rjp-club-ranks__monogram" aria-hidden="true">
                    {clubMonogram(acc.clubName)}
                  </span>
                  <div className="rjp-club-ranks__meta">
                    <span className="rjp-club-ranks__club-row">
                      <span className="rjp-club-ranks__club-title">{title}</span>
                      {acc.isRegistrationClub ? (
                        <span className="rjp-club-ranks__origin-badge">
                          Club de registro
                        </span>
                      ) : null}
                    </span>
                    <span className="rjp-club-ranks__action">
                      Ver ranking
                      <TablerIcon name="arrow-up-right" size={13} />
                    </span>
                  </div>
                </div>

                <div className="rjp-club-ranks__card-right">
                  <span className="rjp-club-ranks__pos">{posText}</span>
                  <span className="rjp-club-ranks__pts">
                    {acc.points.toLocaleString("es-MX")} pts
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
