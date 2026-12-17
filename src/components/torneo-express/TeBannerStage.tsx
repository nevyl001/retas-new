import React, { useEffect, useState } from "react";
import {
  clampBannerPositionY,
  normalizeBannerFit,
} from "../../lib/torneoExpress/bannerConfig";
import type { TorneoExpressBannerFit } from "../../lib/torneoExpress/types";

export interface TeBannerStageProps {
  bannerUrl: string | null | undefined;
  bannerFit?: TorneoExpressBannerFit | null;
  bannerPositionY?: number | null;
  alt: string;
  variant?: "public" | "preview" | "thumb" | "lightbox";
  onClick?: () => void;
  onLoadError?: () => void;
  className?: string;
}

export const TeBannerStage: React.FC<TeBannerStageProps> = ({
  bannerUrl,
  bannerFit,
  bannerPositionY,
  alt,
  variant = "public",
  onClick,
  onLoadError,
  className = "",
}) => {
  const cleanUrl = (bannerUrl ?? "").trim();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    setFailedUrl(null);
  }, [cleanUrl]);

  if (!cleanUrl || failedUrl === cleanUrl) {
    return null;
  }

  const fit = normalizeBannerFit(bannerFit);
  const posY = clampBannerPositionY(bannerPositionY);
  const useContain = variant === "lightbox" || fit === "contain";

  const content = (
    <>
      {useContain ? (
        <img
          src={cleanUrl}
          alt=""
          aria-hidden="true"
          className="te-banner-stage__backdrop"
          decoding="async"
        />
      ) : null}
      <img
        src={cleanUrl}
        alt={alt}
        className={`te-banner-stage__img ${
          useContain
            ? "te-banner-stage__img--contain"
            : "te-banner-stage__img--cover"
        }`}
        style={
          useContain
            ? undefined
            : { objectPosition: `50% ${posY}%` }
        }
        loading={variant === "thumb" ? "lazy" : "eager"}
        decoding="async"
        onError={() => {
          setFailedUrl(cleanUrl);
          onLoadError?.();
        }}
      />
    </>
  );

  const rootClass = [
    "te-banner-stage",
    `te-banner-stage--${variant}`,
    useContain ? "te-banner-stage--is-contain" : "te-banner-stage--is-cover",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (onClick && variant === "public") {
    return (
      <button
        type="button"
        className={`${rootClass} te-banner-stage--interactive`}
        onClick={onClick}
        aria-label={`Ampliar flyer de ${alt}`}
      >
        {content}
        <span className="te-banner-stage__zoom-hint" aria-hidden="true">
          Ver completo ↗
        </span>
      </button>
    );
  }

  return <div className={rootClass}>{content}</div>;
};
