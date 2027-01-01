import React from "react";
import { TablerIcon } from "../../ui/TablerIcon";

interface DashboardActionCardProps {
  title: string;
  description?: string;
  icon: string;
  disabled?: boolean;
  badge?: string;
  status?: "active" | "upgrade";
  onClick: () => void;
  className?: string;
}

export const DashboardActionCard: React.FC<DashboardActionCardProps> = ({
  title,
  description,
  icon,
  disabled = false,
  badge,
  status,
  onClick,
  className = "",
}) => {
  const effectiveStatus = status ?? (disabled ? "upgrade" : undefined);
  const badgeText =
    badge ??
    (effectiveStatus === "upgrade"
      ? "Upgrade"
      : effectiveStatus === "active"
        ? "Activo"
        : undefined);

  return (
    <button
      type="button"
      className={`ops-card${description ? "" : " ops-card--compact"}${
        effectiveStatus === "upgrade" ? " ops-card--upgrade" : ""
      } ${className}`.trim()}
      onClick={onClick}
      aria-disabled={disabled || undefined}
    >
      <span className="ops-card__icon" aria-hidden>
        <TablerIcon name={icon} size={20} />
      </span>
      <span className="ops-card__copy">
        <span className="ops-card__title">{title}</span>
        {description ? <span className="ops-card__desc">{description}</span> : null}
      </span>
      <span className="ops-card__trail">
        {badgeText ? (
          <span
            className={`ops-card__badge${
              effectiveStatus === "upgrade"
                ? " ops-card__badge--upgrade"
                : effectiveStatus === "active"
                  ? " ops-card__badge--active"
                  : ""
            }`}
          >
            {effectiveStatus === "upgrade" ? (
              <TablerIcon name="lock" size={12} className="ops-card__badge-icon" />
            ) : effectiveStatus === "active" ? (
              <span className="ops-card__active-dot" aria-hidden />
            ) : null}
            <span>{badgeText}</span>
          </span>
        ) : null}
        <TablerIcon name="chevron-right" size={17} className="ops-card__go" />
      </span>
    </button>
  );
};
