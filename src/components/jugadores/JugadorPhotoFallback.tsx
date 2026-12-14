import React from "react";
import "./jugador-photo-fallback.css";

export const RIVIERA_ISOTIPO_SRC = "/riviera-open-isotipo-white.png";

export const JugadorPhotoFallback: React.FC<{
  variant?: "avatar" | "portrait";
  className?: string;
}> = ({ variant = "avatar", className = "" }) => {
  return (
    <span
      className={["rj-photo-fallback", `rj-photo-fallback--${variant}`, className]
        .filter(Boolean)
        .join(" ")}
      aria-hidden
      data-testid="jugador-photo-fallback"
    >
      {variant === "portrait" ? (
        <span className="rj-photo-fallback__court" />
      ) : null}
      <span className="rj-photo-fallback__glow" />
      <img
        className="rj-photo-fallback__mark"
        data-testid="jugador-photo-fallback-mark"
        src={RIVIERA_ISOTIPO_SRC}
        alt=""
        draggable={false}
        decoding="async"
      />
    </span>
  );
};
