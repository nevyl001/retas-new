import React, { useEffect, useState } from "react";
import type { TorneoExpressBannerFit } from "../../../lib/torneoExpress/types";
import { TeBannerStage } from "../TeBannerStage";
import "../torneo-express-banner.css";

export interface TePublicBannerHeroProps {
  bannerUrl?: string | null;
  bannerFit?: TorneoExpressBannerFit | null;
  bannerPositionY?: number | null;
  title: string;
}

export const TePublicBannerHero: React.FC<TePublicBannerHeroProps> = ({
  bannerUrl,
  bannerFit,
  bannerPositionY,
  title,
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

  return (
    <>
      <div className="te-public-banner-wrap te-public-banner-wrap--hero">
        <TeBannerStage
          bannerUrl={cleanUrl}
          bannerFit={bannerFit}
          bannerPositionY={bannerPositionY}
          alt={title}
          variant="public"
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
