/** Only the jobs queue sleeps. Presence, media and coverage keep their own clocks. */
export function idleQueueCap(configured?: string): number {
  const value = Number(configured || 120_000);
  return Number.isFinite(value) ? Math.min(120_000, Math.max(60_000, value)) : 120_000;
}

export function nextQueueDelay(previous: number, active: boolean, base: number, cap: number): number {
  if (active) return base;
  return Math.max(base, Math.min(cap, previous * 2));
}
