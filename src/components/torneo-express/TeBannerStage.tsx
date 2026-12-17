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
  variant?: "public" | "compact" | "preview" | "thumb" | "lightbox";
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
  const [needsBackdrop, setNeedsBackdrop] = useState(false);

  useEffect(() => {
    setFailedUrl(null);
    setNeedsBackdrop(false);
  }, [cleanUrl]);

  if (!cleanUrl || failedUrl === cleanUrl) {
    return null;
  }

  const fit = normalizeBannerFit(bannerFit);
  const posY = clampBannerPositionY(bannerPositionY);
  const useContain = variant === "lightbox" || fit === "contain";
  const isInteractive = Boolean(
    onClick && (variant === "public" || variant === "compact")
  );
  const showBlurredBackdrop = useContain && variant !== "lightbox" && needsBackdrop;

  const content = (
    <>
      {showBlurredBackdrop ? (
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
        style={useContain ? undefined : { objectPosition: `50% ${posY}%` }}
        loading={variant === "thumb" ? "lazy" : "eager"}
        decoding="async"
        onLoad={(e) => {
          const img = e.currentTarget;
          const nw = img.naturalWidth;
          const nh = img.naturalHeight;
          if (nw > 0 && nh > 0) {
            setNeedsBackdrop(nw / nh < 1.3);
          }
        }}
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
    needsBackdrop ? "te-banner-stage--tall-asset" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (isInteractive && onClick) {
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
