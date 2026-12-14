import React from "react";
import type { RivieraJugadorCategoria } from "../../lib/rivieraJugadores/types";
import { JUGADOR_CATEGORIA_AVATAR_BADGE } from "../../lib/rivieraJugadores/constants";
import { useRetryableImage } from "../../hooks/useRetryableImage";
import { JugadorPhotoFallback } from "./JugadorPhotoFallback";

interface JugadorAvatarHeroProps {
  fotoUrl?: string | null;
  nombre: string;
  categoria: RivieraJugadorCategoria;
  className?: string;
}

export const JugadorAvatarHero: React.FC<JugadorAvatarHeroProps> = ({
  fotoUrl,
  categoria,
  className = "",
}) => {
  const badge = JUGADOR_CATEGORIA_AVATAR_BADGE[categoria];
  const { src, onError } = useRetryableImage(fotoUrl);

  return (
    <div
      className={["rjp-ficha-avatar", className].filter(Boolean).join(" ")}
      aria-hidden={!src}
    >
      <div className="rjp-ficha-avatar__circle">
        {src ? (
          <img
            className="rjp-ficha-avatar__img"
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            onError={onError}
          />
        ) : (
          <JugadorPhotoFallback variant="portrait" />
        )}
      </div>
      <span className="rjp-ficha-avatar__badge">{badge}</span>
    </div>
  );
};
