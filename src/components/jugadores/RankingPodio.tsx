import React from "react";
import { useRetryableImage } from "../../hooks/useRetryableImage";
import { JugadorPhotoFallback } from "./JugadorPhotoFallback";
import { RivieraIdBadgeFromJugador } from "./RivieraIdBadge";
import { RankingPtsDisplay } from "./RankingPtsDisplay";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

export type RankingPodioJugador = Pick<
  RivieraJugadorWithStats,
  "id" | "nombre" | "foto_url" | "pais_codigo" | "stats" | "slug" | "riviera_id"
> &
  Partial<
    Pick<
      RivieraJugadorWithStats,
      | "concedidoPorAdmin"
      | "statsOrigenConcedido"
      | "grantedAccess"
      | "organizador_id"
      | "multiclubGranteePuntos"
      | "officialPuntosGlobal"
      | "careerPuntosByClub"
      | "careerPuntosTotal"
      | "pointsBreakdown"
    >
  >;

type MedalKey = "gold" | "silver" | "bronze";

const SLOTS: {
  medal: MedalKey;
  playerIdx: number;
  rankFallback: string;
}[] = [
  { medal: "gold", playerIdx: 0, rankFallback: "1" },
  { medal: "silver", playerIdx: 1, rankFallback: "2" },
  { medal: "bronze", playerIdx: 2, rankFallback: "3" },
];

function PodioPortrait({
  fotoUrl,
}: {
  fotoUrl?: string | null;
  nombre: string;
}) {
  const { src, onError } = useRetryableImage(fotoUrl);

  if (src) {
    return (
      <img
        className="rjp-podio__photo"
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={onError}
      />
    );
  }

  return (
    <span className="rjp-podio__photo rjp-podio__photo--fallback" aria-hidden>
      <JugadorPhotoFallback variant="portrait" />
    </span>
  );
}

export const RankingPodio: React.FC<{
  jugadores: RankingPodioJugador[];
  ranks?: number[];
  clubOrganizadorId?: string | null;
  internalClub?: boolean;
  onSelect: (slug: string) => void;
}> = ({
  jugadores,
  ranks,
  clubOrganizadorId = null,
  internalClub = false,
  onSelect,
}) => {
  if (jugadores.length === 0) return null;

  return (
    <div className="rjp-podio" aria-label="Top 3 del ranking">
      {SLOTS.map(({ medal, playerIdx, rankFallback }) => {
        const jugador = jugadores[playerIdx];
        if (!jugador) return null;
        const displayRank = ranks?.[playerIdx] ?? rankFallback;

        return (
          <button
            key={medal}
            type="button"
            className={`rjp-podio__slot rjp-podio__slot--${medal}`}
            disabled={!jugador.slug}
            aria-label={`Ver perfil de ${jugador.nombre}, posición ${displayRank}`}
            onClick={() => {
              if (jugador.slug) onSelect(jugador.slug);
            }}
          >
            <span className="rjp-podio__head">
              <span className="rjp-podio__rank" aria-hidden>
                {displayRank}º
              </span>
              <span className="rjp-podio__head-label" aria-hidden>
                {displayRank === 1 ? "Líder" : `Top ${displayRank}`}
              </span>
            </span>
            <span className="rjp-podio__portrait">
              <PodioPortrait
                fotoUrl={jugador.foto_url}
                nombre={jugador.nombre}
              />
              <span className="rjp-podio__shade" aria-hidden />
              <span className="rjp-podio__meta">
                <span className="rjp-podio__name">{jugador.nombre}</span>
                <RivieraIdBadgeFromJugador jugador={jugador} embedded />
                <RankingPtsDisplay
                  jugador={jugador as RivieraJugadorWithStats}
                  clubOrganizadorId={clubOrganizadorId}
                  internalClub={internalClub}
                  className="rjp-podio__pts"
                  variant="stacked"
                />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
