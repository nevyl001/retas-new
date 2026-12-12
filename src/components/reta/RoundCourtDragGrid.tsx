import React, { useRef, useState } from "react";
import type { Match, Pair, Tournament } from "../../lib/database";
import { applyRetaMatchUpdate, updateMatch } from "../../lib/database";
import { compareMatchCourt, isAssignedCourt } from "../../lib/matchCourt";
import {
  emptyCourtsForRound,
  planCourtMove,
} from "../../lib/reta/moveMatchCourt";
import MatchCardWithResults from "../MatchCardWithResults";

interface RoundCourtDragGridProps {
  roundMatches: Match[];
  pairs: Pair[];
  tournament: Tournament;
  forceRefresh: number;
  setForceRefresh: React.Dispatch<React.SetStateAction<number>>;
  userId?: string;
  matchEncounterLabel?: (match: Match) => string | undefined;
  onAfterScoreSaved?: () => void | Promise<void>;
  onMatchUpdated?: (match: Match) => void;
  onReloadMatches?: () => void;
  teamConfig?: { teamNames: string[]; pairToTeam: Record<string, number> } | null;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest("input, button, textarea, select, a"))
  );
}

async function persistCourt(match: Match, court: number): Promise<void> {
  const round = match.round || 1;
  const rpcResult = await applyRetaMatchUpdate({
    matchId: match.id,
    court,
    round,
  });
  if (rpcResult.status === "tournament_closed") {
    throw new Error("La reta ya está cerrada. No se puede cambiar de cancha.");
  }
  if (rpcResult.status === "dynamic_block_locked") {
    throw new Error(
      "Esta ronda ya se usó para generar el siguiente bloque. No se puede cambiar de cancha."
    );
  }
  if (
    rpcResult.status === "updated_metadata" ||
    rpcResult.status === "updated" ||
    rpcResult.status === "unchanged"
  ) {
    return;
  }
  await updateMatch(match.id, { court, round });
}

export const RoundCourtDragGrid: React.FC<RoundCourtDragGridProps> = ({
  roundMatches,
  pairs,
  tournament,
  forceRefresh,
  setForceRefresh,
  userId,
  matchEncounterLabel,
  onAfterScoreSaved,
  onMatchUpdated,
  onReloadMatches,
  teamConfig,
}) => {
  const courtCount = Math.max(1, tournament.courts || 1);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [courtOverrides, setCourtOverrides] = useState<Record<string, number>>(
    {}
  );
  const dragIdRef = useRef<string | null>(null);
  const pointerDragRef = useRef<{
    matchId: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);

  const displayed = roundMatches.map((match) =>
    courtOverrides[match.id] != null
      ? { ...match, court: courtOverrides[match.id] }
      : match
  );
  const emptyCourts = emptyCourtsForRound(displayed, courtCount);

  const beginDrag = (matchId: string) => {
    dragIdRef.current = matchId;
    setDragId(matchId);
    setError(null);
  };

  const endDrag = () => {
    dragIdRef.current = null;
    pointerDragRef.current = null;
    setDragId(null);
    setOverKey(null);
  };

  const applyDrop = async (sourceId: string, targetCourt: number) => {
    if (saving) return;
    const plan = planCourtMove(displayed, sourceId, targetCourt, courtCount);
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    if (plan.updates.length === 0) return;

    const previous = { ...courtOverrides };
    const nextOverrides = { ...courtOverrides };
    plan.updates.forEach((update) => {
      nextOverrides[update.id] = update.court;
    });
    setCourtOverrides(nextOverrides);
    setSaving(true);
    setError(null);

    try {
      for (const update of plan.updates) {
        const match = roundMatches.find((item) => item.id === update.id);
        if (!match) continue;
        await persistCourt(match, update.court);
        onMatchUpdated?.({ ...match, court: update.court });
      }
        onReloadMatches?.();
      setForceRefresh((prev) => prev + 1);
      setCourtOverrides({});
    } catch (err) {
      setCourtOverrides(previous);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo mover el partido de cancha."
      );
      onReloadMatches?.();
    } finally {
      setSaving(false);
    }
  };

  const dropOnMatch = (target: Match) => {
    const sourceId = dragIdRef.current;
    if (!sourceId || sourceId === target.id) return;
    if (!isAssignedCourt(target.court)) return;
    void applyDrop(sourceId, target.court);
  };

  const dropFromPoint = (clientX: number, clientY: number) => {
    const sourceId = dragIdRef.current;
    if (!sourceId) return;
    const node = document.elementFromPoint(clientX, clientY);
    const slot =
      node instanceof HTMLElement
        ? node.closest<HTMLElement>("[data-court-drop]")
        : null;
    const key = slot?.dataset.courtDrop;
    if (!key) return;
    if (key.startsWith("empty:")) {
      const court = Number(key.slice("empty:".length));
      void applyDrop(sourceId, court);
      return;
    }
    if (key.startsWith("match:")) {
      const targetId = key.slice("match:".length);
      const target = displayed.find((match) => match.id === targetId);
      if (target) dropOnMatch(target);
    }
  };

  return (
    <>
      <div className="matches-grid-simplified">
        {[...displayed]
          .sort((a, b) => compareMatchCourt(a.court, b.court))
          .map((match, matchIdx) => {
            const encounterLabel = matchEncounterLabel?.(match);
            const dropKey = `match:${match.id}`;
            return (
              <div
                key={match.id}
                className={`matches-court-slot${
                  dragId === match.id ? " matches-court-slot--dragging" : ""
                }${overKey === dropKey ? " matches-court-slot--over" : ""}`}
                style={{ "--i": matchIdx } as React.CSSProperties}
                data-court-drop={dropKey}
                aria-label={`Partido en ${
                  isAssignedCourt(match.court)
                    ? `cancha ${match.court}`
                    : "cancha por asignar"
                }`}
                draggable={!saving}
                onMouseDown={(event) => {
                  const slot = event.currentTarget;
                  slot.draggable =
                    !saving &&
                    !isInteractiveTarget(event.target) &&
                    !(
                      event.target instanceof HTMLElement &&
                      event.target.closest(".matches-court-slot__handle")
                    );
                }}
                onDragStart={(event) => {
                  if (saving || isInteractiveTarget(event.target)) {
                    event.preventDefault();
                    return;
                  }
                  event.dataTransfer.setData("text/plain", match.id);
                  event.dataTransfer.effectAllowed = "move";
                  beginDrag(match.id);
                }}
                onDragEnd={endDrag}
                onDragOver={(event) => {
                  if (!dragIdRef.current || dragIdRef.current === match.id) {
                    return;
                  }
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setOverKey(dropKey);
                }}
                onDragLeave={() => {
                  setOverKey((current) => (current === dropKey ? null : current));
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const sourceId =
                    dragIdRef.current ||
                    event.dataTransfer.getData("text/plain");
                  endDrag();
                  if (!sourceId || sourceId === match.id) return;
                  if (!isAssignedCourt(match.court)) return;
                  void applyDrop(sourceId, match.court);
                }}
              >
                <button
                  type="button"
                  className="matches-court-slot__handle"
                  aria-label="Arrastrar partido a otra cancha"
                  disabled={saving}
                  onPointerDown={(event) => {
                    if (saving) return;
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    pointerDragRef.current = {
                      matchId: match.id,
                      startX: event.clientX,
                      startY: event.clientY,
                      active: false,
                    };
                  }}
                  onPointerMove={(event) => {
                    const drag = pointerDragRef.current;
                    if (!drag || drag.matchId !== match.id) return;
                    const moved =
                      Math.abs(event.clientX - drag.startX) > 6 ||
                      Math.abs(event.clientY - drag.startY) > 6;
                    if (!drag.active && !moved) return;
                    if (!drag.active) {
                      drag.active = true;
                      beginDrag(match.id);
                    }
                    const node = document.elementFromPoint(
                      event.clientX,
                      event.clientY
                    );
                    const slot =
                      node instanceof HTMLElement
                        ? node.closest<HTMLElement>("[data-court-drop]")
                        : null;
                    setOverKey(slot?.dataset.courtDrop ?? null);
                  }}
                  onPointerUp={(event) => {
                    const drag = pointerDragRef.current;
                    if (!drag || drag.matchId !== match.id) return;
                    const wasActive = drag.active;
                    if (wasActive) {
                      dropFromPoint(event.clientX, event.clientY);
                    }
                    endDrag();
                  }}
                  onPointerCancel={endDrag}
                >
                  Arrastrar
                </button>
                <MatchCardWithResults
                  match={match}
                  pairs={pairs}
                  maxCourts={courtCount}
                  roundLabelOverride={encounterLabel ?? undefined}
                  isSelected={false}
                  onSelect={() => {}}
                  onCorrectScore={async (updatedMatch) => {
                    onMatchUpdated?.(updatedMatch);
                    await onAfterScoreSaved?.();
                    setForceRefresh((prev) => prev + 1);
                  }}
                  forceRefresh={forceRefresh}
                  userId={userId}
                  teamConfig={teamConfig}
                />
              </div>
            );
          })}
        {dragId
          ? emptyCourts.map((court) => {
              const dropKey = `empty:${court}`;
              return (
                <div
                  key={dropKey}
                  className={`matches-court-slot matches-court-slot--empty${
                    overKey === dropKey ? " matches-court-slot--over" : ""
                  }`}
                  data-court-drop={dropKey}
                  onDragOver={(event) => {
                    if (!dragIdRef.current) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setOverKey(dropKey);
                  }}
                  onDragLeave={() => {
                    setOverKey((current) =>
                      current === dropKey ? null : current
                    );
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const sourceId =
                      dragIdRef.current ||
                      event.dataTransfer.getData("text/plain");
                    endDrag();
                    if (!sourceId) return;
                    void applyDrop(sourceId, court);
                  }}
                >
                  Cancha {court}
                  <span>Suelta aquí para mover el partido</span>
                </div>
              );
            })
          : null}
      </div>
      {error ? (
        <p className="matches-court-slot__error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
};
