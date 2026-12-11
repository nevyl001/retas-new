/**
 * Reloj civil de slots de 15 min (00/15/30/45) en America/Mexico_City.
 */
export const SLOT_MIN = 15;

export type CivilParts = {
  date: string;
  minuteOfDay: number;
  hour: number;
  minute: number;
  second: number;
};

export function civilPartsInTz(
  timeZone: string,
  at = new Date()
): CivilParts {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(at).map((p) => [p.type, p.value])
  );
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second || "0");
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minuteOfDay: hour * 60 + minute,
    hour,
    minute,
    second,
  };
}

export function snapSlotStart(minuteOfDay: number): number {
  return Math.floor(minuteOfDay / SLOT_MIN) * SLOT_MIN;
}

/** Slot civil actualmente en curso (aún no cerrado). */
export function currentOpenSlot(
  timeZone: string,
  at = new Date()
): { date: string; startMin: number; endMin: number; remainingSec: number } {
  const c = civilPartsInTz(timeZone, at);
  const startMin = snapSlotStart(c.minuteOfDay);
  const endMin = startMin + SLOT_MIN;
  const elapsedSec =
    (c.minuteOfDay - startMin) * 60 + Math.max(0, Math.min(59, c.second));
  const remainingSec = Math.max(1, SLOT_MIN * 60 - elapsedSec);
  return { date: c.date, startMin, endMin, remainingSec };
}

/** Último slot ya cerrado (listo para subir / backfill). */
export function lastClosedSlot(
  timeZone: string,
  at = new Date()
): { date: string; startMin: number; endMin: number } {
  const open = currentOpenSlot(timeZone, at);
  let startMin = open.startMin - SLOT_MIN;
  let date = open.date;
  if (startMin < 0) {
    startMin = 24 * 60 - SLOT_MIN;
    const prev = new Date(at.getTime() - 24 * 60 * 60 * 1000);
    date = civilPartsInTz(timeZone, prev).date;
  }
  return { date, startMin, endMin: startMin + SLOT_MIN };
}

export function slotLabel(startMin: number): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  return `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
}

/**
 * Reconexión silenciosa al NVR: 15s → 30s → 60s (cap).
 * attempt 0 → 15s, 1 → 30s, 2+ → 60s.
 */
export function workerBackoffMs(attempt: number): number {
  const a = Math.max(0, Math.floor(attempt));
  if (a <= 0) return 15_000;
  if (a === 1) return 30_000;
  return 60_000;
}

export function msUntilNextSlotBoundary(
  timeZone: string,
  at = new Date()
): number {
  const open = currentOpenSlot(timeZone, at);
  return Math.max(500, open.remainingSec * 1000);
}
