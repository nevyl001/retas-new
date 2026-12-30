import React from "react";
import type { AmericanoSnapshotMatch } from "../../lib/americanoDinamicoStorage";
import { formatMatchCourtLabel } from "../../lib/matchCourt";
import { PublicDuelMatchBoard } from "./PublicDuelMatchBoard";
import { TePubMatchStatus } from "./tePubShared";
import "./reta-public-scoreboard.css";
import "./public-duel-match.css";

function shownName(
  player: { id: string; name: string },
  names?: Record<string, string>
): string {
  const live = names?.[player.id]?.trim();
  return live || player.name;
}

function teamPlayers(
  pair: [{ id: string; name: string }, { id: string; name: string }],
  fotos?: Record<string, string | null>,
  ratings?: Record<string, number>,
  names?: Record<string, string>
) {
  return pair.map((p) => ({
    name: shownName(p, names),
    fotoUrl: fotos?.[p.id] ?? null,
    rating: ratings?.[p.id] ?? null,
  }));
}

function teamLabel(
  pair: [{ id: string; name: string }, { id: string; name: string }],
  names?: Record<string, string>
): string {
  return `${shownName(pair[0], names)} / ${shownName(pair[1], names)}`;
}

export const PublicAmericanoMatchCard: React.FC<{
  match: AmericanoSnapshotMatch;
  live: boolean;
  scheduleStatus?:
    | "finished"
    | "live"
    | "playing"
    | "upcoming"
    | "pending"
    | "played";
  /** @deprecated Siempre se muestra el badge (paridad con Reta Split VS). */
  showStatusBadge?: boolean;
  index: number;
  playerRatings?: Record<string, number>;
  playerFotos?: Record<string, string | null>;
  playerNames?: Record<string, string>;
  /** Acento del club con upgrade; sin él se usa el tono neutro. */
  pairAccent?: string | null;
}> = ({
  match: m,
  live,
  scheduleStatus,
  index,
  playerRatings,
  playerFotos,
  playerNames,
  pairAccent,
}) => {
  const played =
    typeof m.scoreA === "number" && typeof m.scoreB === "number";
  const isTie = played && (m.scoreA as number) === (m.scoreB as number);
  const matchState =
    scheduleStatus ?? (played ? "played" : live ? "live" : "pending");

  const playersA = teamPlayers(m.teamA, playerFotos, playerRatings, playerNames);
  const playersB = teamPlayers(m.teamB, playerFotos, playerRatings, playerNames);

  return (
    <article
      className={`te-pub-match te-pub-match--wide te-pub-match--americano am-pub-match am-pub-match--split-vs reta-sb-card reta-sb-card--split-vs te-pub-fade-in-up${
        isTie ? " te-pub-match--tie" : ""
      }${
        matchState === "live" || matchState === "playing"
          ? " reta-sb-card--live"
          : ""
      }`}
      data-match-state={matchState}
      style={
        {
          animationDelay: `${0.12 + index * 0.07}s`,
          ...(pairAccent ? { "--pub-pair-accent": pairAccent } : {}),
        } as React.CSSProperties
      }
    >
      <header className="reta-sb-card__meta">
        <p className="reta-sb-card__meta-line">
          <span>{formatMatchCourtLabel(m.court)}</span>
        </p>
        <div className="reta-sb-card__status">
          <TePubMatchStatus variant={matchState} />
        </div>
      </header>

      <PublicDuelMatchBoard
        sideA={playersA}
        sideB={playersB}
        labelA={teamLabel(m.teamA, playerNames)}
        labelB={teamLabel(m.teamB, playerNames)}
        scoreA={played ? (m.scoreA as number) : null}
        scoreB={played ? (m.scoreB as number) : null}
        hasResult={played}
        showPairTags
      />
    </article>
  );
};
