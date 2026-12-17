import React from "react";
import {
  useClubExperience,
  useOrganizerDisplayName,
} from "../../../club-experience";
import { Button } from "../../ui";

export const PublicTorneoExpressHeader: React.FC<{
  torneoNombre: string;
  categoria?: string | null;
  subtitle?: React.ReactNode;
  grupoLabel?: string;
  onCopyLink?: () => void;
  copyMsg?: string;
  extraActions?: React.ReactNode;
  backHref?: string | null;
}> = ({
  torneoNombre,
  categoria,
  subtitle,
  grupoLabel,
  onCopyLink,
  copyMsg,
  extraActions,
  backHref,
}) => {
  const { isClubBranded } = useClubExperience();
  const organizerName = useOrganizerDisplayName();

  return (
    <header className="te-public-header te-pub-fade-in">
      {backHref ? (
        <a href={backHref} className="te-public-back">
          ← Volver al evento
        </a>
      ) : null}
      <div className="te-public-header__top">
      <div className="te-public-header__brand">
        {!backHref ? (
          <div className="te-public-header__eyebrow-row">
            <span className="te-public-header__brand-eyebrow">
              <img
                src="/riviera-open-isotipo-white.png"
                alt=""
                aria-hidden="true"
                className="te-public-header__brand-mark"
              />
              <span>{isClubBranded ? organizerName : "RIVIERA OPEN"}</span>
            </span>
            {categoria?.trim() ? (
              <span className="te-public-header__categoria-pill">
                {categoria.trim()}
              </span>
            ) : null}
          </div>
        ) : isClubBranded ? (
          <p className="te-public-header__kicker te-label-eyebrow">
            {organizerName}
          </p>
        ) : null}
        <h1 className="te-public-header__title">{torneoNombre}</h1>
        <div className="te-public-header__line" aria-hidden />
        <div className="te-public-header__meta">
          {backHref && categoria?.trim() ? (
            <span className="te-public-header__categoria-pill">
              {categoria.trim()}
            </span>
          ) : null}
          {grupoLabel && (
            <span className="te-public-header__grupo-pill">{grupoLabel}</span>
          )}
          {subtitle && (
            <span className="te-public-header__subtitle">{subtitle}</span>
          )}
        </div>
      </div>
      {(onCopyLink || extraActions) && (
        <div className="te-public-header__actions">
          {onCopyLink && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onCopyLink}
            >
              {copyMsg || "Copiar enlace"}
            </Button>
          )}
          {extraActions}
        </div>
      )}
      </div>
    </header>
  );
};
