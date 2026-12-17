import React, { useEffect, useState } from "react";
import type { TorneoExpressBannerFit } from "../../../lib/torneoExpress/types";
import { TeBannerStage } from "../TeBannerStage";
import "../torneo-express-banner.css";

export interface TePublicBannerHeroProps {
  bannerUrl?: string | null;
  bannerFit?: TorneoExpressBannerFit | null;
  bannerPositionY?: number | null;
  title: string;
  /** "hero": entrada principal 960px 16:9; "compact": vista grupos 760px 16:9 */
  layout?: "hero" | "compact";
}

export const TePublicBannerHero: React.FC<TePublicBannerHeroProps> = ({
  bannerUrl,
  bannerFit,
  bannerPositionY,
  title,
  layout = "hero",
}) => {
  const cleanUrl = (bannerUrl ?? "").trim();
  const [imageBroken, setImageBroken] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setImageBroken(false);
  }, [cleanUrl]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [lightboxOpen]);

  if (!cleanUrl || imageBroken) {
    return null;
  }

  const wrapClass =
    layout === "compact"
      ? "te-public-banner-wrap te-public-banner-wrap--compact"
      : "te-public-banner-wrap te-public-banner-wrap--hero";

  return (
    <>
      <div className={wrapClass}>
        <TeBannerStage
          bannerUrl={cleanUrl}
          bannerFit={bannerFit}
          bannerPositionY={bannerPositionY}
          alt={title}
          variant={layout === "compact" ? "compact" : "public"}
          onClick={() => setLightboxOpen(true)}
          onLoadError={() => setImageBroken(true)}
        />
      </div>

      {lightboxOpen ? (
        <div
          className="te-banner-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Flyer de ${title}`}
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="te-banner-lightbox__dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="te-banner-lightbox__close"
              aria-label="Cerrar flyer"
              onClick={() => setLightboxOpen(false)}
            >
              ✕
            </button>
            <TeBannerStage
              bannerUrl={cleanUrl}
              bannerFit="contain"
              alt={title}
              variant="lightbox"
            />
          </div>
        </div>
      ) : null}
    </>
  );
};
