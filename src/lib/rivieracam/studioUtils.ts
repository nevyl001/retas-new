import type { CloudSlot, CoverageSegment } from "./types";
import { RIVIERACAM_TIMELINE_END_MIN, RIVIERACAM_TIMELINE_START_MIN } from "./types";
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
 * Horas con grabación en R2 (cloud-only) para el selector «Horario de tu partido».
 * Solo marca `cloudReady` cuando hay bloque warm confirmado; no usa NVR.
 */
export function buildMatchHourSlots(segments: CoverageSegment[]): MatchHourSlot[] {
  const byHour = new Map<
    number,
    { cloud: boolean; recorded: boolean; r2Key: string | null }
  >();
  for (const seg of segments) {
    if (seg.kind !== "cloud" || !(seg.endMin > seg.startMin)) {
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
      cur.cloud = true;
      cur.recorded = true;
      if (!cur.r2Key && seg.r2Key && seg.startMin === hour) {
        cur.r2Key = seg.r2Key;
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

export const MATCH_DURATIONS = [60, 90, 120] as const;
export type MatchDurationMin = (typeof MATCH_DURATIONS)[number];

export type MatchDaypartId = "morning" | "afternoon" | "night";

export const MATCH_DAYPARTS: ReadonlyArray<{
  id: MatchDaypartId;
  label: string;
  rangeLabel: string;
  hours: readonly number[];
}> = [
  { id: "morning", label: "Mañana", rangeLabel: "07–12", hours: [7, 8, 9, 10, 11] },
  { id: "afternoon", label: "Tarde", rangeLabel: "12–18", hours: [12, 13, 14, 15, 16, 17] },
  { id: "night", label: "Noche", rangeLabel: "18–23", hours: [18, 19, 20, 21, 22] },
];

export const MATCH_QUARTER_MINUTES = [0, 15, 30, 45] as const;
export const MAX_AUTHORIZED_SLOT_START_MIN = RIVIERACAM_TIMELINE_END_MIN - 15; // 22:45

/** Alinea a bloque de 15 min dentro de [07:00, 22:45]. */
export function clampAuthorizedSlotStart(minutes: number): number {
  const safe = Number.isFinite(minutes) ? minutes : RIVIERACAM_TIMELINE_START_MIN;
  const clamped = Math.max(
    RIVIERACAM_TIMELINE_START_MIN,
    Math.min(MAX_AUTHORIZED_SLOT_START_MIN, Math.floor(safe))
  );
  return Math.floor(clamped / 15) * 15;
}

export function daypartForMinute(minutes: number): MatchDaypartId {
  const h = Math.floor(clampAuthorizedSlotStart(minutes) / 60);
  if (h < 12) return "morning";
  if (h < 18) return "afternoon";
  return "night";
}

/**
 * Elige el primer (más temprano) bloque R2 dentro de [07:00, 22:45].
 * Cloud-only: sin fallback a NVR / grabadora local.
 * Preferimos el inicio más temprano para que rangos 60/90/120 min sigan
 * teniendo bloques posteriores disponibles en la nube.
 */
export function pickPreferredCloudOrRecordedStart(
  cloudSlots: CloudSlot[],
  coverage: CoverageSegment[]
): number | null {
  const authorizedCloud = cloudSlots
    .filter(
      (s) =>
        Number.isFinite(s.startMin) &&
        Boolean(s.r2Key) &&
        s.startMin >= RIVIERACAM_TIMELINE_START_MIN &&
        s.startMin <= MAX_AUTHORIZED_SLOT_START_MIN
    )
    .sort((a, b) => a.startMin - b.startMin);

  if (authorizedCloud.length > 0) {
    return clampAuthorizedSlotStart(authorizedCloud[0].startMin);
  }

  const cloudSegs = coverage
    .filter((s) => s.kind === "cloud" && s.endMin > s.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  if (!cloudSegs.length) return null;
  return clampAuthorizedSlotStart(cloudSegs[0].startMin);
}

/**
 * Primera (más temprana) hora R2 dentro de [rangeStart, rangeEnd).
 * Usado al cambiar Hoy/Ayer o Mañana/Tarde/Noche.
 */
export function pickFirstCloudStartInRange(
  cloudSlots: CloudSlot[],
  rangeStartMin: number,
  rangeEndMin: number
): number | null {
  const start = Math.max(RIVIERACAM_TIMELINE_START_MIN, rangeStartMin);
  const end = Math.min(RIVIERACAM_TIMELINE_END_MIN, rangeEndMin);
  const hits = cloudSlots
    .filter(
      (s) =>
        Boolean(s.r2Key) &&
        Number.isFinite(s.startMin) &&
        s.startMin >= start &&
        s.startMin < end &&
        s.startMin <= MAX_AUTHORIZED_SLOT_START_MIN
    )
    .sort((a, b) => a.startMin - b.startMin);
  if (!hits.length) return null;
  return clampAuthorizedSlotStart(hits[0].startMin);
}

export type MatchBlockSummary = {
  startMin: number;
  endMin: number;
  label: string;
  cloudReady: boolean;
  recorded: boolean;
  r2Key: string | null;
};

export type MatchAvailableRange = {
  startMin: number;
  endMin: number;
  cloud: boolean;
};

export type MatchWindowSummary = {
  startMin: number;
  endMin: number;
  startLabel: string;
  endLabel: string;
  actualDurationMin: number;
  totalBlocks: number;
  cloudReadyCount: number;
  recordedCount: number;
  allCloudReady: boolean;
  availableRanges: MatchAvailableRange[];
  availableRangeText: string | null;
  availableSpanMin: number;
  isPartial: boolean;
  firstAvailableMin: number | null;
  firstAvailableR2Key: string | null;
  blocks: MatchBlockSummary[];
};

/**
 * Resume un turno de partido [startMin, min(23:00, startMin + durationMin)) en bloques de 15 min
 * y calcula los tramos continuos reales disponibles (completos o parciales).
 */
export function summarizeMatchWindow(params: {
  startMin: number;
  durationMin: MatchDurationMin;
  cloudSlots: CloudSlot[];
  coverage: CoverageSegment[];
}): MatchWindowSummary {
  const startMin = clampAuthorizedSlotStart(params.startMin);
  const endMin = Math.min(RIVIERACAM_TIMELINE_END_MIN, startMin + params.durationMin);
  const cloudBySlot = new Map<number, CloudSlot>();
  for (const cs of params.cloudSlots) {
    cloudBySlot.set(Math.floor(cs.startMin / 15) * 15, cs);
  }

  const blocks: MatchBlockSummary[] = [];
  for (let m = startMin; m < endMin; m += 15) {
    const slotEnd = Math.min(endMin, m + 15);
    const cloudHit = cloudBySlot.get(m);
    let hasCloudSeg = Boolean(cloudHit?.r2Key);
    let segKey: string | null = cloudHit?.r2Key || null;

    for (const seg of params.coverage) {
      if (seg.endMin <= m || seg.startMin >= slotEnd) continue;
      if (seg.kind === "cloud") {
        hasCloudSeg = true;
        if (!segKey && seg.r2Key) segKey = seg.r2Key;
      }
    }

    blocks.push({
      startMin: m,
      endMin: slotEnd,
      label: minutesToLabel(m),
      cloudReady: hasCloudSeg,
      // Cloud-only: "recorded" del resumen = disponible en R2.
      recorded: hasCloudSeg,
      r2Key: segKey,
    });
  }

  const rawIntervals: MatchAvailableRange[] = [];
  for (const cs of params.cloudSlots) {
    if (!cs.r2Key) continue;
    const a = Math.max(startMin, cs.startMin);
    const b = Math.min(endMin, cs.endMin);
    if (b > a) rawIntervals.push({ startMin: a, endMin: b, cloud: true });
  }
  for (const seg of params.coverage) {
    if (seg.kind !== "cloud") continue;
    const a = Math.max(startMin, seg.startMin);
    const b = Math.min(endMin, seg.endMin);
    if (b > a) {
      rawIntervals.push({
        startMin: a,
        endMin: b,
        cloud: true,
      });
    }
  }
  rawIntervals.sort((x, y) => x.startMin - y.startMin || x.endMin - y.endMin);
  const availableRanges: MatchAvailableRange[] = [];
  for (const item of rawIntervals) {
    const prev = availableRanges[availableRanges.length - 1];
    if (prev && item.startMin <= prev.endMin) {
      prev.endMin = Math.max(prev.endMin, item.endMin);
      prev.cloud = prev.cloud || item.cloud;
    } else {
      availableRanges.push({ ...item });
    }
  }

  const cloudReadyCount = blocks.filter((b) => b.cloudReady).length;
  const recordedCount = blocks.filter((b) => b.recorded).length;
  const actualDurationMin = Math.max(15, endMin - startMin);
  const availableSpanMin = availableRanges.reduce(
    (sum, r) => sum + (r.endMin - r.startMin),
    0
  );
  const firstAvailableMin =
    availableRanges.length > 0 ? availableRanges[0].startMin : null;
  const firstSlotStart =
    firstAvailableMin != null ? Math.floor(firstAvailableMin / 15) * 15 : null;
  const firstAvailableR2Key =
    firstSlotStart != null
      ? cloudBySlot.get(firstSlotStart)?.r2Key ||
        blocks.find((b) => b.startMin === firstSlotStart)?.r2Key ||
        null
      : null;
  const isPartial =
    availableSpanMin > 0 &&
    (availableSpanMin < actualDurationMin || recordedCount < blocks.length);
  const availableRangeText =
    availableRanges.length > 0
      ? availableRanges
          .map((r) => `${minutesToLabel(r.startMin)}–${minutesToLabel(r.endMin)}`)
          .join(", ")
      : null;

  return {
    startMin,
    endMin,
    startLabel: minutesToLabel(startMin),
    endLabel: minutesToLabel(endMin),
    actualDurationMin,
    totalBlocks: blocks.length,
    cloudReadyCount,
    recordedCount,
    allCloudReady: blocks.length > 0 && cloudReadyCount === blocks.length,
    availableRanges,
    availableRangeText,
    availableSpanMin,
    isPartial,
    firstAvailableMin,
    firstAvailableR2Key,
    blocks,
  };
}

/** Último (más reciente) bloque R2 del día; cloud-only, sin NVR. */
export function pickLatestCloudStart(
  cloudSlots: CloudSlot[] | null | undefined
): number | null {
  const latest = buildCloudTurnSlots(cloudSlots)[0];
  if (!latest) return null;
  return clampAuthorizedSlotStart(latest.startMin);
}

/**
 * Mayor duración estándar (60/90/120) con todos los bloques en R2 para ese inicio.
 * Null si ninguna duración está completa en la nube.
 */
export function longestFullCloudMatchDuration(params: {
  startMin: number;
  cloudSlots: CloudSlot[];
  coverage: CoverageSegment[];
}): MatchDurationMin | null {
  let best: MatchDurationMin | null = null;
  for (const durationMin of MATCH_DURATIONS) {
    const summary = summarizeMatchWindow({
      startMin: params.startMin,
      durationMin,
      cloudSlots: params.cloudSlots,
      coverage: params.coverage,
    });
    if (summary.allCloudReady) best = durationMin;
  }
  return best;
}

/**
 * Segmentos y etiquetas cada 15 min acotados exactamente al turno del partido [matchStartMin, matchEndMin].
 * Recorta el tramo disponible exactamente hasta `loadedSlotEnd.actualEndMin` cuando el último chunk
 * disponible en nube aún es parcial (p. ej. 12:00 → 12:05:46 dentro de un slot 12:00–12:15).
 */
export function buildMatchTimelineData(params: {
  matchStartMin: number;
  matchEndMin: number;
  coverage: CoverageSegment[];
  cloudSlots: CloudSlot[];
  loadedSlotEnd?: { slotStartMin: number; actualEndMin: number } | null;
}): {
  segments: CoverageSegment[];
  ticks: Array<{ min: number; label: string; ratio: number }>;
  maxCloudMin: number;
} {
  const start = clampAuthorizedSlotStart(params.matchStartMin);
  const end = Math.min(
    RIVIERACAM_TIMELINE_END_MIN,
    Math.max(start + 15, params.matchEndMin)
  );
  const span = Math.max(15, end - start);
  const cloudSet = new Set(
    params.cloudSlots.map((c) => Math.floor(c.startMin / 15) * 15)
  );

  const rawSlots: Array<{
    startMin: number;
    endMin: number;
    kind: CoverageSegment["kind"];
  }> = [];
  for (let m = start; m < end; m += 15) {
    const slotEnd = Math.min(end, m + 15);
    let kind: CoverageSegment["kind"] = "gap";
    if (cloudSet.has(m)) {
      kind = "cloud";
    } else {
      for (const seg of params.coverage) {
        if (seg.endMin <= m || seg.startMin >= slotEnd) continue;
        if (seg.kind === "cloud") {
          kind = "cloud";
          break;
        }
        if (seg.kind === "pending" && kind === "gap") {
          kind = "pending";
        }
      }
    }
    rawSlots.push({ startMin: m, endMin: slotEnd, kind });
  }

  // Ajustar borde real si el slot actualmente cargado en <video> reporta duración exacta menor.
  const expanded: typeof rawSlots = [];
  const loaded = params.loadedSlotEnd;
  for (let i = 0; i < rawSlots.length; i += 1) {
    const cell = rawSlots[i];
    const hasPlayableAfter = rawSlots
      .slice(i + 1)
      .some((s) => s.kind === "cloud");
    if (
      loaded &&
      cell.startMin === loaded.slotStartMin &&
      cell.kind === "cloud"
    ) {
      const clampedEnd = Math.max(
        cell.startMin,
        Math.min(cell.endMin, loaded.actualEndMin)
      );
      const shouldTrim = hasPlayableAfter
        ? clampedEnd < cell.endMin - 0.1
        : clampedEnd < cell.endMin - 1 / 600;
      if (shouldTrim) {
        if (clampedEnd > cell.startMin) {
          expanded.push({
            startMin: cell.startMin,
            endMin: clampedEnd,
            kind: cell.kind,
          });
        }
        expanded.push({
          startMin: clampedEnd,
          endMin: cell.endMin,
          kind: "gap",
        });
        continue;
      }
    }
    expanded.push(cell);
  }

  const segments: CoverageSegment[] = [];
  for (const c of expanded) {
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === c.kind && Math.abs(prev.endMin - c.startMin) < 1e-6) {
      prev.endMin = c.endMin;
    } else {
      segments.push({ ...c });
    }
  }

  let maxCloudMin = start;
  let foundPlayable = false;
  for (const seg of segments) {
    if (seg.kind === "cloud") {
      if (!foundPlayable || seg.endMin > maxCloudMin) {
        maxCloudMin = seg.endMin;
      }
      foundPlayable = true;
    }
  }

  const ticks: Array<{ min: number; label: string; ratio: number }> = [];
  for (let m = start; m <= end; m += 15) {
    ticks.push({
      min: m,
      label: minutesToLabel(m),
      ratio: (m - start) / span,
    });
  }
  if (ticks[ticks.length - 1]?.min !== end) {
    ticks.push({ min: end, label: minutesToLabel(end), ratio: 1 });
  }

  return { segments, ticks, maxCloudMin };
}

/**
 * Lee el rango `seekable` y `duration` reales confirmados por el elemento <video>.
 * Devuelve null cuando aún no hay metadatos finitos confirmados.
 */
export function readMediaSeekableBounds(
  video: Pick<HTMLVideoElement, "seekable" | "duration"> | null
): { minSec: number; maxSec: number } | null {
  if (!video) return null;
  let minSec = 0;
  let maxSec: number | null = null;
  try {
    if (video.seekable && video.seekable.length > 0) {
      const sStart = video.seekable.start(0);
      const sEnd = video.seekable.end(video.seekable.length - 1);
      if (Number.isFinite(sStart) && sStart >= 0) minSec = sStart;
      if (Number.isFinite(sEnd) && sEnd >= minSec) maxSec = sEnd;
    }
  } catch {
    /* ignore */
  }
  if (Number.isFinite(video.duration) && video.duration >= minSec) {
    maxSec = maxSec != null ? Math.min(maxSec, video.duration) : video.duration;
  }
  if (maxSec == null) return null;
  return { minSec, maxSec };
}

/** Clampa cualquier destino de seek al techo real confirmado en nube / seekable. */
export function clampMediaSeekSeconds(params: {
  targetSec: number;
  minSec?: number;
  maxCloudSec: number | null;
  seekableMaxSec?: number | null;
}): number {
  const minBound = Number.isFinite(params.minSec) ? Math.max(0, params.minSec as number) : 0;
  let ceiling: number | null = null;
  if (params.maxCloudSec != null && Number.isFinite(params.maxCloudSec)) {
    ceiling = Math.max(minBound, params.maxCloudSec);
  }
  if (params.seekableMaxSec != null && Number.isFinite(params.seekableMaxSec)) {
    const sMax = Math.max(minBound, params.seekableMaxSec);
    ceiling = ceiling != null ? Math.min(ceiling, sMax) : sMax;
  }
  const safeTarget = Number.isFinite(params.targetSec) ? params.targetSec : minBound;
  return ceiling != null
    ? Math.max(minBound, Math.min(ceiling, safeTarget))
    : Math.max(minBound, safeTarget);
}

/** True cuando el cabezal ya está en el borde de la nube (margen 1s por defecto). */
export function isForwardSeekBlockedAtEdge(
  currentSec: number,
  maxCloudSec: number | null,
  safetyMarginSec = 1
): boolean {
  if (maxCloudSec == null || !Number.isFinite(maxCloudSec)) return false;
  return currentSec >= Math.max(0, maxCloudSec - safetyMarginSec);
}
