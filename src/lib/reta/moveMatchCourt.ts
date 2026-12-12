import { isAssignedCourt } from "../matchCourt";

export type CourtMoveMatch = {
  id: string;
  court: number | null | undefined;
};

export type CourtMoveUpdate = {
  id: string;
  court: number;
};

export type CourtMovePlan =
  | { ok: true; updates: CourtMoveUpdate[] }
  | { ok: false; error: string };

/**
 * Mueve un partido a otra cancha de la misma ronda.
 * Si esa cancha ya tiene partido, intercambia las canchas.
 */
export function planCourtMove(
  matches: readonly CourtMoveMatch[],
  sourceId: string,
  targetCourt: number,
  courtCount: number
): CourtMovePlan {
  if (!Number.isInteger(targetCourt) || targetCourt < 1) {
    return { ok: false, error: "Cancha no válida." };
  }

  const source = matches.find((match) => match.id === sourceId);
  if (!source) {
    return { ok: false, error: "No se encontró el partido." };
  }
  if (source.court === targetCourt) {
    return { ok: true, updates: [] };
  }

  const occupant = matches.find(
    (match) => match.id !== sourceId && match.court === targetCourt
  );
  if (!occupant) {
    return { ok: true, updates: [{ id: sourceId, court: targetCourt }] };
  }

  if (isAssignedCourt(source.court)) {
    return {
      ok: true,
      updates: [
        { id: sourceId, court: targetCourt },
        { id: occupant.id, court: source.court },
      ],
    };
  }

  const used = new Set<number>();
  matches.forEach((match) => {
    if (match.id === sourceId || match.id === occupant.id) return;
    if (isAssignedCourt(match.court)) used.add(match.court);
  });
  used.add(targetCourt);

  let highest = Math.max(1, courtCount);
  matches.forEach((match) => {
    if (isAssignedCourt(match.court) && match.court > highest) {
      highest = match.court;
    }
  });

  let free: number | null = null;
  for (let court = 1; court <= highest; court += 1) {
    if (!used.has(court)) {
      free = court;
      break;
    }
  }
  if (free == null) {
    return {
      ok: false,
      error: "No hay una cancha libre para intercambiar este partido.",
    };
  }

  return {
    ok: true,
    updates: [
      { id: sourceId, court: targetCourt },
      { id: occupant.id, court: free },
    ],
  };
}

/** Canchas de la ronda que ahora mismo no tienen partido. */
export function emptyCourtsForRound(
  matches: readonly CourtMoveMatch[],
  courtCount: number
): number[] {
  const used = new Set<number>();
  let highest = Math.max(1, courtCount);
  matches.forEach((match) => {
    if (!isAssignedCourt(match.court)) return;
    used.add(match.court);
    if (match.court > highest) highest = match.court;
  });
  const empty: number[] = [];
  for (let court = 1; court <= highest; court += 1) {
    if (!used.has(court)) empty.push(court);
  }
  return empty;
}
