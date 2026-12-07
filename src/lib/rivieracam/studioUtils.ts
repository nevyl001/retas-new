import type { CloudSlot, CoverageSegment } from "./types";
import { minutesToLabel } from "./coverageUtils";

export type QuickTurnSlot = {
  id: string;
  startMin: number;
  endMin: number;
  startLabel: string;
  endLabel: string;
  /** Etiqueta compacta para barra horizontal, ej. "19:30" o "18:00–19:30". */
  rangeLabel: string;
  /** True si al menos un bloque de 15 min del turno ya está en R2. */
  cloudReady?: boolean;
};

/** Turno horario del día (chips 17:00, 18:00…) a partir de coverage. */
export type MatchHourSlot = {
  id: string;
  startMin: number;
  label: string;
  cloudReady: boolean;
  recorded: boolean;
  r2Key?: string | null;
};

/**
 * Chips de bloques R2 literales (15 min), newest-first, con r2Key exacto.
 */
export function buildCloudTurnSlots(
  cloudSlots: CloudSlot[] | null | undefined
): MatchHourSlot[] {
  if (!cloudSlots?.length) return [];
  return [...cloudSlots]
    .filter((s) => s.r2Key && Number.isFinite(s.startMin))
    .sort((a, b) => b.startMin - a.startMin)
    .map((s) => ({
      id: s.r2Key,
      startMin: s.startMin,
      label: s.label || minutesToLabel(s.startMin),
      cloudReady: true,
      recorded: true,
      r2Key: s.r2Key,
    }));
}

/**
 * Horas con grabación (NVR o nube) para el selector «Horario de tu partido».
 * Destaca las que ya tienen al menos un bloque en R2 (arranque 1–3 s).
 */
export function buildMatchHourSlots(segments: CoverageSegment[]): MatchHourSlot[] {
  const byHour = new Map<
    number,
    { cloud: boolean; recorded: boolean; r2Key: string | null }
  >();
  for (const seg of segments) {
    if (
      (seg.kind !== "recorded" && seg.kind !== "cloud") ||
      !(seg.endMin > seg.startMin)
    ) {
      continue;
    }
    const firstHour = Math.floor(seg.startMin / 60) * 60;
    const lastExclusive = seg.endMin;
    for (let hour = firstHour; hour < lastExclusive; hour += 60) {
      const hourEnd = hour + 60;
      if (seg.endMin <= hour || seg.startMin >= hourEnd) continue;
      const cur = byHour.get(hour) || {
        cloud: false,
        recorded: false,
        r2Key: null,
      };
      cur.recorded = true;
      if (seg.kind === "cloud") {
        cur.cloud = true;
        if (!cur.r2Key && seg.r2Key && seg.startMin === hour) {
          cur.r2Key = seg.r2Key;
        }
      }
      byHour.set(hour, cur);
    }
  }
  return Array.from(byHour.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([startMin, flags]) => ({
      id: `h-${startMin}`,
      startMin,
      label: minutesToLabel(startMin),
      cloudReady: flags.cloud,
      recorded: flags.recorded,
      r2Key: flags.r2Key,
    }));
}

/**
 * Une segmentos `recorded` contiguos o separados por micro-huecos (<= 2 min)
 * y los divide en bloques prácticos de partido (90–120 min) para navegación rápida.
 */
export function buildQuickTurnSlots(segments: CoverageSegment[]): QuickTurnSlot[] {
  const recorded = segments
    .filter(
      (s) =>
        (s.kind === "recorded" || s.kind === "cloud") &&
        Number.isFinite(s.startMin) &&
        Number.isFinite(s.endMin)
    )
    .map((s) => ({
      startMin: Math.max(0, Math.floor(s.startMin)),
      endMin: Math.min(1440, Math.ceil(s.endMin)),
    }))
    .filter((s) => s.endMin > s.startMin)
    .sort((a, b) => a.startMin - b.startMin);

  if (!recorded.length) return [];

  const merged: Array<{ startMin: number; endMin: number }> = [];
  for (const seg of recorded) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startMin - prev.endMin <= 2) {
      prev.endMin = Math.max(prev.endMin, seg.endMin);
    } else {
      merged.push({ ...seg });
    }
  }

  // Filtra micro-segmentos menores a 3 min salvo que sea todo lo disponible.
  const substantial = merged.filter((m) => m.endMin - m.startMin >= 3);
  const source = substantial.length ? substantial : merged;

  const TURN_CHUNK_MIN = 90;
  const MAX_SINGLE_TURN_MIN = 125;
  const MIN_TAIL_MIN = 25;

  const slots: QuickTurnSlot[] = [];
  for (const block of source) {
    const span = block.endMin - block.startMin;
    if (span <= MAX_SINGLE_TURN_MIN) {
      const startLabel = minutesToLabel(block.startMin);
      const endLabel = minutesToLabel(block.endMin);
      slots.push({
        id: `${block.startMin}-${block.endMin}`,
        startMin: block.startMin,
        endMin: block.endMin,
        startLabel,
        endLabel,
        rangeLabel: `${startLabel}–${endLabel}`,
      });
      continue;
    }

    let cursor = block.startMin;
    while (cursor < block.endMin) {
      const remaining = block.endMin - cursor;
      let nextEnd =
        remaining <= MAX_SINGLE_TURN_MIN
          ? block.endMin
          : Math.min(block.endMin, cursor + TURN_CHUNK_MIN);
      if (block.endMin - nextEnd > 0 && block.endMin - nextEnd < MIN_TAIL_MIN) {
        nextEnd = block.endMin;
      }
      const startLabel = minutesToLabel(cursor);
      const endLabel = minutesToLabel(nextEnd);
      slots.push({
        id: `${cursor}-${nextEnd}`,
        startMin: cursor,
        endMin: nextEnd,
        startLabel,
        endLabel,
        rangeLabel: `${startLabel}–${endLabel}`,
      });
      cursor = nextEnd;
    }
  }

  return slots;
}

/**
 * Encuentra el turno rápido activo para un minuto dado.
 */
export function findActiveQuickTurn(slots: QuickTurnSlot[], minute: number): QuickTurnSlot | null {
  for (const slot of slots) {
    if (minute >= slot.startMin && minute <= slot.endMin) {
      return slot;
    }
  }
  return null;
}

/**
 * Inicio exacto del último bloque de 15 min ya en nube (kind=cloud).
 * Ej. segmento 17:00–21:15 → 21:00 (nunca “ahora”).
 */
export function resolveLatestCloudBlockStart(
  segments: CoverageSegment[]
): number | null {
  const cloud = segments
    .filter((s) => s.kind === "cloud" && s.endMin > s.startMin)
    .sort((a, b) => b.endMin - a.endMin);
  if (!cloud.length) return null;
  const latest = cloud[0];
  return Math.floor((latest.endMin - 1) / 15) * 15;
}

/**
 * Dada una lista de segmentos del día y un minuto inicial, elige el mejor minuto con grabación real:
 * - Si `preferredMin` ya cae en un tramo `recorded`/`cloud`, lo respeta (alineado a slot 15).
 * - Si no, elige el inicio del último bloque disponible.
 */
export function resolveRecordedStartMinute(
  segments: CoverageSegment[],
  preferredMin: number,
  preferLatest = false
): number | null {
  const cloudStart = resolveLatestCloudBlockStart(segments);
  if (preferLatest && cloudStart != null) return cloudStart;

  const recorded = segments
    .filter(
      (s) =>
        (s.kind === "recorded" || s.kind === "cloud") && s.endMin > s.startMin
    )
    .sort((a, b) => a.startMin - b.startMin);

  if (!recorded.length) return null;

  if (
    !preferLatest &&
    recorded.some((r) => preferredMin >= r.startMin && preferredMin < r.endMin)
  ) {
    // Alinear a inicio de slot de 15 min (nunca “minuto actual” dentro del bloque).
    return Math.floor(preferredMin / 15) * 15;
  }

  if (cloudStart != null) return cloudStart;

  const latest = recorded[recorded.length - 1];
  return Math.floor((latest.endMin - 1) / 15) * 15;
}

/**
 * Devuelve la fecha más reciente con grabaciones disponibles (YYYY-MM-DD descendente).
 */
export function findMostRecentRecordedDate(recordedDates: string[]): string | null {
  const valid = recordedDates
    .map((d) => d.trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return valid.length ? valid[valid.length - 1] : null;
}

/**
 * Formato editorial para HUD del player: ej. "DOM 06 DIC · 20:02:31"
 */
export function formatBroadcastClock(utcMs: number, timeZone: string): string {
  if (!Number.isFinite(utcMs)) return "-- · --:--:--";
  try {
    const d = new Date(utcMs);
    const parts = new Intl.DateTimeFormat("es-MX", {
      timeZone,
      weekday: "short",
      day: "2-digit",
      month: "short",
    }).formatToParts(d);

    const clean = (type: string) =>
      (parts.find((p) => p.type === type)?.value || "")
        .replace(/\./g, "")
        .trim()
        .toUpperCase();

    const weekday = clean("weekday").slice(0, 3);
    const day = clean("day").padStart(2, "0");
    const month = clean("month").slice(0, 3);

    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(d);

    return `${weekday} ${day} ${month} · ${time}`;
  } catch {
    return new Date(utcMs).toISOString().slice(11, 19);
  }
}

/**
 * Formato corto HH:MM:SS para rangos de clip y tooltips.
 */
export function formatClockHms(utcMs: number | null, timeZone: string): string {
  if (utcMs == null || !Number.isFinite(utcMs)) return "--:--:--";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(utcMs));
  } catch {
    return new Date(utcMs).toISOString().slice(11, 19);
  }
}

/**
 * Formatea segundos de clip de manera legible ("25s", "1m 15s").
 */
export function formatClipDurationLabel(durationSec: number): string {
  const s = Math.max(0, Math.round(durationSec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

/**
 * Formatea minuto exacto + segundo (ej. minuto decimal 1182.25 -> "19:42:15").
 */
export function formatDecimalMinuteToHms(decimalMinutes: number): string {
  const totalSec = Math.max(0, Math.min(86399, Math.round(decimalMinutes * 60)));
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = totalSec % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

export type DarkCalendarCell = {
  date: string;
  day: number;
  inMonth: boolean;
  hasRecording: boolean;
  disabled: boolean;
  isToday: boolean;
  isSelected: boolean;
};

/**
 * Construye una cuadrícula de 42 días (Lunes primero) para el calendario oscuro personalizado.
 */
export function buildDarkCalendarMonth(params: {
  year: number;
  monthZeroBased: number;
  selectedDate: string;
  today: string;
  minDate?: string;
  maxDate?: string;
  recordedDates: Set<string>;
}): DarkCalendarCell[] {
  const { year, monthZeroBased, selectedDate, today, minDate, maxDate, recordedDates } = params;
  const firstOfMonth = new Date(Date.UTC(year, monthZeroBased, 1));
  const jsDow = firstOfMonth.getUTCDay(); // 0=Sun..6=Sat
  const mondayIndex = (jsDow + 6) % 7; // 0=Mon..6=Sun
  const gridStartMs = firstOfMonth.getTime() - mondayIndex * 86400_000;

  const cells: DarkCalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStartMs + i * 86400_000);
    const iso = d.toISOString().slice(0, 10);
    const inMonth = d.getUTCMonth() === monthZeroBased && d.getUTCFullYear() === year;
    const beforeMin = Boolean(minDate && iso < minDate);
    const afterMax = Boolean(maxDate && iso > maxDate);
    cells.push({
      date: iso,
      day: d.getUTCDate(),
      inMonth,
      hasRecording: recordedDates.has(iso),
      disabled: beforeMin || afterMax,
      isToday: iso === today,
      isSelected: iso === selectedDate,
    });
  }
  return cells;
}

const MONTH_NAMES_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

export function formatMonthYearTitleEs(year: number, monthZeroBased: number): string {
  const name = MONTH_NAMES_ES[((monthZeroBased % 12) + 12) % 12] || "";
  return `${name} ${year}`;
}

export function formatShortDateChipEs(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const monthShort = (MONTH_NAMES_ES[Number(m[2]) - 1] || "").slice(0, 3);
  return `${Number(m[3])} ${monthShort}`;
}

/**
 * Comparte un clip usando Web Share API si existe, o copia el enlace al portapapeles como fallback.
 */
export async function shareOrCopyClipUrl(params: {
  url: string;
  title: string;
  text: string;
}): Promise<"shared" | "copied" | "aborted" | "unavailable"> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return "aborted";
      }
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(params.url);
      return "copied";
    } catch {
      // sigue al fallback
    }
  }

  return "unavailable";
}
