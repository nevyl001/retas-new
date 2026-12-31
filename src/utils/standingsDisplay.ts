/** DIF = PTS FAV − PTS CON (siempre desde los totales mostrados en tabla). */
export function computeStandingDif(ptsFav: number, ptsCon: number): number {
  return ptsFav - ptsCon;
}

export function formatStandingDif(dif: number): string {
  if (dif > 0) return `+${dif}`;
  if (dif < 0) return `${dif}`;
  return "0";
}

export function standingDifCellClass(dif: number): string {
  if (dif > 0) return "standings-dif--pos";
  if (dif < 0) return "standings-dif--neg";
  return "standings-dif--zero";
}

/** PE guardado, o el resto de PJ que no es victoria ni derrota. */
export function resolvedStandingPe(
  pe: number | null | undefined,
  pj: number,
  pg: number,
  pp: number
): number {
  if (typeof pe === "number" && Number.isFinite(pe) && pe >= 0) return pe;
  return Math.max(0, pj - pg - pp);
}
