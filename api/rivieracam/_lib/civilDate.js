/**
 * Validación de fechas civiles YYYY-MM-DD para inventario / playback histórico.
 * Lookback civil = 2 días (cubre la ventana móvil de 40 h corridas).
 */
const CIVIL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOOKBACK_DAYS = 2;
/** Retención móvil de replay en horas (hora de grabación, TZ del club). */
const REPLAY_RETENTION_HOURS = 40;

function civilDateInTimeZone(timeZone, at = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(at);
}

function shiftCivilDate(yyyyMmDd, deltaDays) {
  const [y, m, d] = String(yyyyMmDd).split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

/**
 * @returns {{ ok: true, date: string } | { ok: false, error: string }}
 */
function validateCoverageDate(dateRaw, timeZone, opts = {}) {
  const date = String(dateRaw || "").trim();
  if (!CIVIL_DATE_RE.test(date)) {
    return { ok: false, error: "invalid_date_format" };
  }
  const [y, mo, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return { ok: false, error: "invalid_calendar_date" };
  }
  const today = civilDateInTimeZone(
    timeZone || "America/Mexico_City",
    opts.now || new Date()
  );
  if (date > today) {
    return { ok: false, error: "date_in_future" };
  }
  const lookback =
    typeof opts.lookbackDays === "number" ? opts.lookbackDays : LOOKBACK_DAYS;
  const oldest = shiftCivilDate(today, -lookback);
  if (date < oldest) {
    return { ok: false, error: "date_too_old" };
  }
  return { ok: true, date };
}

module.exports = {
  CIVIL_DATE_RE,
  LOOKBACK_DAYS,
  REPLAY_RETENTION_HOURS,
  civilDateInTimeZone,
  shiftCivilDate,
  validateCoverageDate,
};
