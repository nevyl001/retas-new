import React from "react";
import { DashboardActionCard } from "./dashboard/DashboardActionCard";
import type { GameModeConfig, GameModeId } from "./gameModesConfig";
import { UNLOCK_GAME_MODES_WHATSAPP_URL } from "./unlockGameModesWhatsApp";

interface GameModeCardProps extends GameModeConfig {
  index: number;
  showActiveStatus?: boolean;
  onClick: () => void;
  onUpgradeRequest?: (modeId: GameModeId) => void;
}

export const GameModeCard: React.FC<GameModeCardProps> = ({
  id,
  title,
  description,
  tablerIcon,
  category,
  disabled,
  showActiveStatus = false,
  onClick,
  onUpgradeRequest,
}) => {
  const handleClick = () => {
    if (disabled) {
      if (onUpgradeRequest) {
        onUpgradeRequest(id);
        return;
      }
      window.open(UNLOCK_GAME_MODES_WHATSAPP_URL, "_blank", "noopener,noreferrer");
      return;
    }
    onClick();
  };

  return (
    <DashboardActionCard
      title={title}
      description={description}
      icon={tablerIcon || "ball-tennis"}
      disabled={disabled}
      status={disabled ? "upgrade" : showActiveStatus ? "active" : undefined}
      onClick={handleClick}
      className={`game-mode-card game-mode-card--${id} game-mode-card--${category}${
        disabled ? " game-mode-card--disabled" : ""
      }`}
    />
  );
};
