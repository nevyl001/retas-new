import React from "react";
import { useRetryableImage } from "../../hooks/useRetryableImage";
import {
  isPhotographicSplitVsFoto,
  splitPlayerDisplayName,
} from "../liga/jornada-public/ligaJornadaMatchNames";
import { OfficialClubPortrait } from "../public/split-vs/PublicSplitVsPlayerPanel";
import { getJugadorInitials } from "../jugadores/JugadorAvatar";
import { JugadorRatingChip } from "../jugadores/JugadorRatingChip";
import "./americano-court-board.css";

export const AmericanoPortrait: React.FC<{
  name: string;
  fotoUrl?: string | null;
  rating?: number | null;
}> = ({ name, fotoUrl, rating }) => {
  const photoCandidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl : null;
  const { src, onError } = useRetryableImage(photoCandidate);
  const initials = getJugadorInitials(name);
  const { primary, secondary } = splitPlayerDisplayName(name);

  return (
    <div
      className={`am-portrait${src ? " am-portrait--photo" : " am-portrait--fallback"}`}
    >
      {src ? (
        <img
          className="am-portrait__photo"
          src={src}
          alt=""
          onError={onError}
        />
      ) : (
        <OfficialClubPortrait initials={initials} />
      )}
      <span className="am-portrait__scrim" aria-hidden />
      {rating !== undefined ? (
        <JugadorRatingChip rating={rating} className="am-portrait__rating" />
      ) : null}
      <span className="am-portrait__identity">
        <span className="am-portrait__given">{primary}</span>
        {secondary ? (
          <span className="am-portrait__family">{secondary}</span>
        ) : null}
      </span>
    </div>
  );
};
