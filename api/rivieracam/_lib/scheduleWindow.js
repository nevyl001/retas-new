/**
 * Horario autorizado de grabación Riviera Cam: [07:00, 23:00) TZ del club.
 * Bloques 15 min: primero 07-00.mp4, último 22-45.mp4.
 */
const DAY_START_MIN = 7 * 60;
const DAY_END_MIN = 23 * 60;
const SLOT_MIN = 15;
const OUTSIDE_AUTHORIZED_HOURS_MESSAGE =
  "Las grabaciones de esta cancha están disponibles de 7:00 a. m. a 11:00 p. m.";

function minutesInTimeZone(isoUtc, timeZone) {
  const d = new Date(isoUtc);
  if (!Number.isFinite(d.getTime())) return null;
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: timeZone || "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).map((p) => [p.type, p.value])
  );
  const h = Number(parts.hour);
  const m = Number(parts.minute);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function civilDateInTimeZone(isoUtc, timeZone) {
  const d = new Date(isoUtc);
  if (!Number.isFinite(d.getTime())) return null;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(d);
}

/** true si el instante cae dentro de [07:00, 23:00). */
function isWithinAuthorizedHours(isoUtc, timeZone) {
  const min = minutesInTimeZone(isoUtc, timeZone);
  if (min == null) return false;
  return min >= DAY_START_MIN && min < DAY_END_MIN;
}

/** Inicio de bloque 15 min permitido (07:00 … 22:45). */
function isAuthorizedSlotStartMin(startMin) {
  const m = Math.floor(Number(startMin) || 0);
  if (m < DAY_START_MIN || m >= DAY_END_MIN) return false;
  if (m % SLOT_MIN !== 0) return false;
  return m + SLOT_MIN <= DAY_END_MIN;
}

/**
 * Recorta [startMin, endMin) a [07:00, 23:00).
 * null si no queda tramo útil (p. ej. 06:45–07:00 o 23:00–23:15).
 */
function clampRangeToAuthorizedHours(startMin, endMin) {
  const start = Math.max(Math.floor(Number(startMin) || 0), DAY_START_MIN);
  const end = Math.min(Math.floor(Number(endMin) || 0), DAY_END_MIN);
  if (!(end > start)) return null;
  return { startMin: start, endMin: end };
}

/** Rango [start,end) debe estar íntegramente dentro del horario autorizado. */
function rangeWithinAuthorizedHours(startIso, endIso, timeZone) {
  if (!isWithinAuthorizedHours(startIso, timeZone)) return false;
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(endMs)) return false;
  // El instante final exacto 23:00:00 se permite como borde.
  const endMin = minutesInTimeZone(endIso, timeZone);
  if (endMin == null) return false;
  if (endMin > DAY_END_MIN) return false;
  if (endMin === DAY_END_MIN) {
    // ok if exactly 23:00
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || "America/Mexico_City",
      second: "2-digit",
      hourCycle: "h23",
    });
    const sec = Number(
      fmt.formatToParts(new Date(endIso)).find((p) => p.type === "second")
        ?.value || "0"
    );
    if (sec > 0) return false;
  }
  // Same civil day
  const d0 = civilDateInTimeZone(startIso, timeZone);
  const d1 = civilDateInTimeZone(endIso, timeZone);
  if (!d0 || !d1 || d0 !== d1) {
    // Allow short scrub crossing only if both ends in window; multi-day reject.
    if (d0 !== d1) return false;
  }
  return true;
}

module.exports = {
  DAY_START_MIN,
  DAY_END_MIN,
  SLOT_MIN,
  OUTSIDE_AUTHORIZED_HOURS_MESSAGE,
  minutesInTimeZone,
  civilDateInTimeZone,
  isWithinAuthorizedHours,
  isAuthorizedSlotStartMin,
  clampRangeToAuthorizedHours,
  rangeWithinAuthorizedHours,
};
