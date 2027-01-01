import React from "react";
import { GameModeCard } from "./GameModeCard";
import {
  ORGANIZED_GAME_MODES,
  QUICK_GAME_MODES,
  type GameModeConfig,
  type GameModeId,
} from "./gameModesConfig";

interface GameModesGridProps {
  onModeSelect: (modeId: GameModeId) => void;
  onUpgradeRequest?: (modeId: GameModeId) => void;
  isModeEnabled?: (modeId: GameModeId) => boolean;
}

function ModeCards({
  modes,
  startIndex,
  showActiveStatus = false,
  isModeEnabled,
  onModeSelect,
  onUpgradeRequest,
}: {
  modes: GameModeConfig[];
  startIndex: number;
  showActiveStatus?: boolean;
  isModeEnabled?: (modeId: GameModeId) => boolean;
  onModeSelect: (modeId: GameModeId) => void;
  onUpgradeRequest?: (modeId: GameModeId) => void;
}) {
  return (
    <>
      {modes.map((mode, offset) => {
        const enabled = isModeEnabled ? isModeEnabled(mode.id) : true;
        return (
          <GameModeCard
            key={mode.id}
            {...mode}
            index={startIndex + offset}
            disabled={!enabled}
            showActiveStatus={showActiveStatus}
            onClick={() => onModeSelect(mode.id)}
            onUpgradeRequest={onUpgradeRequest}
          />
        );
      })}
    </>
  );
}

export const OrganizeModes: React.FC<GameModesGridProps> = (props) => (
  <section className="ops-section" aria-labelledby="ops-organize-title">
    <h2 id="ops-organize-title">Organiza una actividad</h2>
    <div className="ops-grid ops-grid--primary">
      <ModeCards modes={QUICK_GAME_MODES} startIndex={0} {...props} />
    </div>
  </section>
);

export const CompetitionModes: React.FC<GameModesGridProps> = (props) => (
  <section className="ops-section" aria-labelledby="ops-competitions-title">
    <h2 id="ops-competitions-title">Competencias</h2>
    <div className="ops-grid ops-grid--competitions">
      <ModeCards
        modes={ORGANIZED_GAME_MODES}
        startIndex={QUICK_GAME_MODES.length}
        showActiveStatus
        {...props}
      />
    </div>
  </section>
);
