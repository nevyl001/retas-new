import React, { useEffect, useRef, useState } from "react";
import {
  isPhotographicSplitVsFoto,
  splitPlayerDisplayName,
} from "../../liga/jornada-public/ligaJornadaMatchNames";
import { RIVIERA_ISOTIPO_SRC } from "../../jugadores/JugadorPhotoFallback";
import { JugadorRatingChip } from "../../jugadores/JugadorRatingChip";
import "./public-split-vs.css";

export function OfficialClubPortrait({ initials }: { initials: string }) {
  return (
    <div className="pub-split-vs-panel__fallback-bg" aria-hidden>
      <img
        data-testid="pub-split-vs-club-mark"
        className="pub-split-vs-panel__club-mark"
        src={RIVIERA_ISOTIPO_SRC}
        alt=""
        draggable={false}
        decoding="async"
      />
      {initials && <span className="pub-split-vs-panel__initials-badge">{initials}</span>}
    </div>
  );
}

export interface PublicSplitVsPlayerPanelProps {
  name: string;
  /** URL de foto; `undefined` = aún resolviendo. Nunca deja la tarjeta vacía. */
  foto?: string | null;
  rating?: number | null;
  /** Prefijo del chip (p. ej. RATING ORIGINAL). */
  ratingCaption?: string;
  /** Texto si no hay rating verificable (evita fingir 3.00). */
  ratingEmptyLabel?: string;
  /** Lazy load de imagen (filas fuera del podio). */
  lazyPhoto?: boolean;
  className?: string;
}

/**
 * Panel Split VS: foto en retrato o fallback oficial Riviera Open + iniciales.
 * Compartido entre Reta, Americano, Duelo y Liga.
 */
export const PublicSplitVsPlayerPanel: React.FC<
  PublicSplitVsPlayerPanelProps
> = ({
  name,
  foto,
  rating,
  ratingCaption,
  ratingEmptyLabel,
  lazyPhoto = false,
  className,
}) => {
  const { primary, secondary } = splitPlayerDisplayName(name);
  const initials = `${primary.charAt(0)}${
    secondary?.charAt(0) ?? primary.charAt(1) ?? ""
  }`.toUpperCase();
  const photosStillResolving = foto === undefined;
  const candidateFoto =
    !photosStillResolving && isPhotographicSplitVsFoto(foto)
      ? foto!.trim()
      : null;
  const [photoFailed, setPhotoFailed] = useState(false);
  const [photoLoaded, setPhotoLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const showPhoto = Boolean(candidateFoto) && !photoFailed && photoLoaded;
  const photoInFlight =
    photosStillResolving ||
    (Boolean(candidateFoto) && !photoFailed && !photoLoaded);

  useEffect(() => {
    setPhotoFailed(false);
    setPhotoLoaded(false);
  }, [candidateFoto]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !candidateFoto) return;
    if (img.complete) {
      if (img.naturalWidth === 0) setPhotoFailed(true);
      else setPhotoLoaded(true);
    }
  }, [candidateFoto]);

  return (
    <div
      className={[
        "pub-split-vs-panel",
        showPhoto
          ? "pub-split-vs-panel--has-photo"
          : "pub-split-vs-panel--fallback",
        photoInFlight ? "pub-split-vs-panel--photo-inflight" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="pub-split-vs-panel__media" aria-hidden>
        {!showPhoto && <OfficialClubPortrait initials={initials} />}
        {candidateFoto && !photoFailed ? (
          <img
            data-testid="pub-split-vs-photo"
            ref={imgRef}
            className={`pub-split-vs-panel__photo${
              photoLoaded ? " is-visible" : ""
            }`}
            src={candidateFoto}
            alt=""
            loading={lazyPhoto ? "lazy" : "eager"}
            decoding="async"
            onLoad={() => setPhotoLoaded(true)}
            onError={() => setPhotoFailed(true)}
          />
        ) : null}
        <span className="pub-split-vs-panel__scrim" />
      </div>
      <span className="pub-split-vs-panel__identity">
        <span className="pub-split-vs-panel__name">
          <span className="pub-split-vs-panel__given">{primary}</span>
          {secondary ? (
            <>
              {" "}
              <span className="pub-split-vs-panel__family">{secondary}</span>
            </>
          ) : null}
        </span>
        {rating != null && Number.isFinite(rating) ? (
          <JugadorRatingChip
            rating={rating}
            caption={ratingCaption}
            emptyLabel={ratingEmptyLabel}
            className="pub-split-vs-panel__rating"
          />
        ) : ratingEmptyLabel && ratingEmptyLabel.trim() ? (
          <JugadorRatingChip
            rating={null}
            caption={ratingCaption}
            emptyLabel={ratingEmptyLabel}
            className="pub-split-vs-panel__rating"
          />
        ) : null}
      </span>
      <span className="pub-split-vs-panel__ring" aria-hidden />
    </div>
  );
};
