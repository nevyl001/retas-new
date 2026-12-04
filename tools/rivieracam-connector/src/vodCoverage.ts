/**
 * Inventario VOD por fecha civil (07–23) + sondeo de días con grabación (hasta 30 días).
 * Solo lectura vía reolink-cli (spawn + args; sin shell).
 */
import {
  consolidateCoverageSegments,
  vodSearch,
  type VodFile,
} from "./reolinkExtract";
import type { ConnectorConfig } from "./config";

/** Ventana de producto — única constante fácil de cambiar. */
export const DAY_START_MIN = 7 * 60;
export const DAY_END_MIN = 23 * 60;

const TODAY_REFRESH_MS = 3 * 60 * 1000;
const PAST_REFRESH_MS = 6 * 60 * 60 * 1000;
const RECORDED_DATES_REFRESH_MS = 6 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 30;
const CIVIL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type CoverageDay = {
  date: string;
  alias: string;
  channel: number;
  fetchedAt: number;
  segments: Array<{ startMin: number; endMin: number; kind: "recorded" | "gap" }>;
  fileCount: number;
  error?: string;
};

type RecordedDatesCache = {
  alias: string;
  channel: number;
  fetchedAt: number;
  dates: string[];
};

const byDate = new Map<string, CoverageDay>();
const inflightByDate = new Map<string, Promise<CoverageDay | null>>();
let recordedDatesCache: RecordedDatesCache | null = null;
let recordedDatesInflight: Promise<string[]> | null = null;

export function civilDateInTz(timeZone: string, at = new Date()): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(at);
}

export function shiftCivilDate(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

/** Valida YYYY-MM-DD real, no futura, no más antigua que lookback días. */
export function validateCoverageDate(
  date: string,
  timeZone: string,
  opts?: { now?: Date; lookbackDays?: number }
): { ok: true; date: string } | { ok: false; error: string } {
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
  const today = civilDateInTz(timeZone, opts?.now || new Date());
  if (date > today) {
    return { ok: false, error: "date_in_future" };
  }
  const oldest = shiftCivilDate(today, -(opts?.lookbackDays ?? LOOKBACK_DAYS));
  if (date < oldest) {
    return { ok: false, error: "date_too_old" };
  }
  return { ok: true, date };
}

function cacheKey(alias: string, channel: number, date: string): string {
  return `${alias}|${channel}|${date}`;
}

function ttlForDate(date: string, today: string): number {
  return date === today ? TODAY_REFRESH_MS : PAST_REFRESH_MS;
}

function fileCivilDate(file: VodFile): string | null {
  const raw = String(file.start || "").trim();
  if (!raw) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return m ? m[1] : null;
}

async function searchDay(
  cfg: ConnectorConfig,
  alias: string,
  channel: number,
  date: string
): Promise<{ files: VodFile[]; error?: string }> {
  const fromLocal = `${date}T${String(Math.floor(DAY_START_MIN / 60)).padStart(2, "0")}:00:00`;
  const endH = Math.floor(DAY_END_MIN / 60);
  const toLocal = `${date}T${String(endH).padStart(2, "0")}:00:00`;
  try {
    const search = await vodSearch({
      reolinkCli: cfg.reolinkCliPath,
      alias,
      channel,
      fromLocal,
      toLocal,
      stream: "sub",
    });
    if (!search.ok) {
      return { files: [], error: search.error || "vod_search_failed" };
    }
    return { files: search.files };
  } catch (e) {
    return {
      files: [],
      error: e instanceof Error ? e.message : "vod_search_exception",
    };
  }
}

/**
 * Inventaría un día concreto (on-demand + caché).
 * Hoy: TTL corto. Días pasados: TTL largo.
 */
export async function refreshVodCoverageForDate(
  cfg: ConnectorConfig,
  date: string,
  opts?: { timeZone?: string; force?: boolean }
): Promise<CoverageDay | null> {
  const timeZone = opts?.timeZone || "America/Mexico_City";
  const validated = validateCoverageDate(date, timeZone);
  if (!validated.ok) {
    return null;
  }
  const alias = cfg.recorderAlias;
  const channel = cfg.liveChannel ?? cfg.channelAllowlist[0] ?? 0;
  const today = civilDateInTz(timeZone);
  const key = cacheKey(alias, channel, date);
  const now = Date.now();
  const cached = byDate.get(key);
  if (
    !opts?.force &&
    cached &&
    now - cached.fetchedAt < ttlForDate(date, today)
  ) {
    return cached;
  }
  const existing = inflightByDate.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const { files, error } = await searchDay(cfg, alias, channel, date);
      const segments = consolidateCoverageSegments(
        files,
        DAY_START_MIN,
        DAY_END_MIN
      );
      const entry: CoverageDay = {
        date,
        alias,
        channel,
        fetchedAt: Date.now(),
        segments,
        fileCount: files.length,
        ...(error ? { error } : {}),
      };
      byDate.set(key, entry);
      return entry;
    } catch (e) {
      const fallback = byDate.get(key) || null;
      if (fallback) return fallback;
      const entry: CoverageDay = {
        date,
        alias,
        channel,
        fetchedAt: Date.now(),
        segments: [
          { startMin: DAY_START_MIN, endMin: DAY_END_MIN, kind: "gap" },
        ],
        fileCount: 0,
        error: e instanceof Error ? e.message : "coverage_failed",
      };
      byDate.set(key, entry);
      return entry;
    } finally {
      inflightByDate.delete(key);
    }
  })();

  inflightByDate.set(key, promise);
  return promise;
}

/** Compat: inventario del día civil de hoy. */
export async function refreshVodCoverage(
  cfg: ConnectorConfig,
  opts?: { timeZone?: string; force?: boolean }
): Promise<CoverageDay | null> {
  const timeZone = opts?.timeZone || "America/Mexico_City";
  const today = civilDateInTz(timeZone);
  return refreshVodCoverageForDate(cfg, today, opts);
}

export function getCachedVodCoverage(): CoverageDay | null {
  // Prefer most recently fetched "today-like" entry if any.
  let best: CoverageDay | null = null;
  for (const v of byDate.values()) {
    if (!best || v.fetchedAt > best.fetchedAt) best = v;
  }
  return best;
}

export function getCoverageByDateSnapshot(
  alias: string,
  channel: number
): Record<string, CoverageDay> {
  const out: Record<string, CoverageDay> = {};
  const prefix = `${alias}|${channel}|`;
  for (const [k, v] of byDate.entries()) {
    if (k.startsWith(prefix)) out[v.date] = v;
  }
  return out;
}

/**
 * Publica lista de días con al menos un archivo VOD en la ventana de producto.
 * Una sola búsqueda de rango (caché larga); fallback día a día si falla.
 */
export async function refreshRecordedDates(
  cfg: ConnectorConfig,
  opts?: { timeZone?: string; force?: boolean }
): Promise<string[]> {
  const timeZone = opts?.timeZone || "America/Mexico_City";
  const alias = cfg.recorderAlias;
  const channel = cfg.liveChannel ?? cfg.channelAllowlist[0] ?? 0;
  const now = Date.now();
  if (
    !opts?.force &&
    recordedDatesCache &&
    recordedDatesCache.alias === alias &&
    recordedDatesCache.channel === channel &&
    now - recordedDatesCache.fetchedAt < RECORDED_DATES_REFRESH_MS
  ) {
    return recordedDatesCache.dates;
  }
  if (recordedDatesInflight) return recordedDatesInflight;

  recordedDatesInflight = (async () => {
    try {
      const today = civilDateInTz(timeZone);
      const oldest = shiftCivilDate(today, -LOOKBACK_DAYS);
      const dates = new Set<string>();

      const range = await vodSearch({
        reolinkCli: cfg.reolinkCliPath,
        alias,
        channel,
        fromLocal: `${oldest}T00:00:00`,
        toLocal: `${today}T23:59:59`,
        stream: "sub",
      });

      if (range.ok && range.files.length) {
        for (const f of range.files) {
          const d = fileCivilDate(f);
          if (!d) continue;
          const v = validateCoverageDate(d, timeZone);
          if (v.ok) dates.add(d);
        }
      } else {
        // Fallback: sondeo por día (más lento; solo si el rango falla).
        for (let i = 0; i <= LOOKBACK_DAYS; i++) {
          const d = shiftCivilDate(today, -i);
          const day = await searchDay(cfg, alias, channel, d);
          if (day.files.length > 0) dates.add(d);
        }
      }

      const list = Array.from(dates).sort();
      recordedDatesCache = {
        alias,
        channel,
        fetchedAt: Date.now(),
        dates: list,
      };
      return list;
    } catch {
      return recordedDatesCache?.dates || [];
    } finally {
      recordedDatesInflight = null;
    }
  })();

  return recordedDatesInflight;
}

export function getCachedRecordedDates(): string[] {
  return recordedDatesCache?.dates || [];
}

/**
 * Procesa pedidos on-demand (fechas validadas) + asegura hoy + recordedDates.
 */
export async function processVodCoverageCycle(
  cfg: ConnectorConfig,
  opts: {
    timeZone?: string;
    requestedDates?: string[];
  }
): Promise<{
  today: CoverageDay | null;
  byDate: Record<string, CoverageDay>;
  recordedDates: string[];
}> {
  const timeZone = opts.timeZone || "America/Mexico_City";
  const todayStr = civilDateInTz(timeZone);
  const requested = Array.isArray(opts.requestedDates)
    ? opts.requestedDates
    : [];

  const datesToFetch = new Set<string>([todayStr]);
  for (const raw of requested) {
    const v = validateCoverageDate(String(raw || "").trim(), timeZone);
    if (v.ok) datesToFetch.add(v.date);
  }

  for (const d of datesToFetch) {
    await refreshVodCoverageForDate(cfg, d, { timeZone });
  }

  const recordedDates = await refreshRecordedDates(cfg, { timeZone });
  const alias = cfg.recorderAlias;
  const channel = cfg.liveChannel ?? cfg.channelAllowlist[0] ?? 0;
  const snap = getCoverageByDateSnapshot(alias, channel);
  return {
    today: snap[todayStr] || null,
    byDate: snap,
    recordedDates,
  };
}
