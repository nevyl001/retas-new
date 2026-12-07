import type { CoverageSegment } from "./types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "./types";

export type InstantStatus =
  | { kind: "recorded"; segment: CoverageSegment }
  | { kind: "gap"; segment: CoverageSegment; nextRecordedStartMin: number | null }
  | { kind: "pending"; segment: CoverageSegment };

export function clampTimelineMin(min: number): number {
  return Math.min(
    RIVIERACAM_TIMELINE_END_MIN,
    Math.max(RIVIERACAM_TIMELINE_START_MIN, min)
  );
}

export function minutesToLabel(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function labelToMinutes(label: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(label || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

export function formatSegmentInterval(seg: CoverageSegment): string {
  return `${minutesToLabel(seg.startMin)} – ${minutesToLabel(seg.endMin)}`;
}

export function statusAtMinute(
  segments: CoverageSegment[],
  minute: number
): InstantStatus {
  const min = clampTimelineMin(minute);
  const seg =
    segments.find((s) => min >= s.startMin && min < s.endMin) ||
    segments[segments.length - 1];
  if (!seg) {
    return {
      kind: "pending",
      segment: {
        startMin: RIVIERACAM_TIMELINE_START_MIN,
        endMin: RIVIERACAM_TIMELINE_END_MIN,
        kind: "pending",
      },
    };
  }
  if (seg.kind === "recorded" || seg.kind === "cloud") {
    return { kind: "recorded", segment: seg };
  }
  if (seg.kind === "pending") {
    return { kind: "pending", segment: seg };
  }
  const next = segments.find(
    (s) =>
      (s.kind === "recorded" || s.kind === "cloud") && s.startMin >= seg.endMin
  );
  return {
    kind: "gap",
    segment: seg,
    nextRecordedStartMin: next ? next.startMin : null,
  };
}

/** Fecha civil YYYY-MM-DD en una zona IANA. */
export function civilDateInTimeZone(timeZone: string, date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function shiftCivilDate(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

/**
 * El selector del jugador solo admite Hoy y Ayer (TZ del club).
 * Anteayer u otras fechas caen a Hoy aunque la ventana R2 de 48 h aún las cubra.
 */
export function clampPlayerSelectableDate(
  date: string | null | undefined,
  today: string
): string {
  const yesterday = shiftCivilDate(today, -1);
  if (date === today || date === yesterday) return date;
  return today;
}

export function isPlayerSelectableDate(
  date: string | null | undefined,
  today: string
): boolean {
  if (!date) return false;
  const yesterday = shiftCivilDate(today, -1);
  return date === today || date === yesterday;
}

export function formatLongCivilDate(yyyyMmDd: string, locale = "es-MX"): string {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}
