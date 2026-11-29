import type { OpenGameModeType, OpenRegistrationPublicDto } from "./types";
import { convocatoriaProductHeadline } from "./modeWhitelist";
import { formatDueloHorarioRange } from "../duelo2v2/schedule";

/** Prefijo cancha legible (evita el "1" suelto en UI pública / WhatsApp). */
export function formatCanchaLabel(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (/^cancha\b/i.test(t)) return t;
  return `Cancha ${t}`;
}

/** Valores legacy donde location_label guardaba solo el número de cancha. */
export function looksLikeCanchaOnly(raw: string | null | undefined): boolean {
  const t = (raw ?? "").trim();
  if (!t) return false;
  if (/^\d{1,2}$/.test(t)) return true;
  if (/^cancha\s*\d{1,2}$/i.test(t)) return true;
  return false;
}

/**
 * Separa lugar (sede) y cancha para el mensaje de convocatoria.
 * Compat: si location_label era solo "1"/"Cancha 1", se trata como cancha
 * y el lugar cae al nombre del club.
 */
export function resolveLugarYCancha(opts: {
  locationLabel?: string | null;
  canchaLabel?: string | null;
  clubName?: string | null;
}): { lugar: string | null; cancha: string | null } {
  const club = (opts.clubName ?? "").trim() || null;
  const loc = (opts.locationLabel ?? "").trim() || null;
  const canchaExplicit = formatCanchaLabel(opts.canchaLabel);

  if (canchaExplicit) {
    if (loc && !looksLikeCanchaOnly(loc)) {
      return { lugar: loc, cancha: canchaExplicit };
    }
    return { lugar: club, cancha: canchaExplicit };
  }

  if (loc && looksLikeCanchaOnly(loc)) {
    return { lugar: club, cancha: formatCanchaLabel(loc) };
  }

  return { lugar: loc || club, cancha: null };
}

/** Formato largo (UI pública). */
export function formatScheduledLabel(
  iso: string | null,
  durationMinutes: number | null
): string {
  if (!iso) return "Fecha por confirmar";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Fecha por confirmar";
  const datePart = d.toLocaleString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });
  if (durationMinutes && durationMinutes > 0) {
    return `${datePart}\n${durationMinutes} minutos`;
  }
  return datePart;
}

/**
 * Una sola línea compacta:
 * "jueves 16/7/2026, 5:00 p.m. · 120 min"
 */
export function formatScheduledLabelCompact(
  iso: string | null,
  durationMinutes: number | null
): string {
  if (!iso) return "Fecha por confirmar";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Fecha por confirmar";

  const weekday = d.toLocaleString("es-MX", { weekday: "long" });
  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();
  const time = d.toLocaleString("es-MX", {
    hour: "numeric",
    minute: "2-digit",
  });
  const base = `${weekday} ${day}/${month}/${year}, ${time}`;
  if (durationMinutes && durationMinutes > 0) {
    return `${base} · ${durationMinutes} min`;
  }
  return base;
}

export const RIVIERA_WHATSAPP_MOTTO =
  "🎾 Juega en Riviera Open — sube tu ranking y rating.";

/** Pie corto: evita 2 líneas extras que empujan el CTA a «Leer más». */
export const RIVIERA_WHATSAPP_FOOTER =
  "Riviera Open · todos los juegos cuentan.";

function displayNameForShare(nombre: string, displayFullName: boolean): string {
  const t = nombre.trim();
  if (displayFullName || !t) return t || "Jugador";
  const parts = t.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1].charAt(0)}.`;
}

function resolveHeadline(
  mode: OpenGameModeType,
  productHeadline?: string,
  ramaLabel?: string | null
): string {
  const custom = productHeadline?.trim();
  const base = custom
    ? custom.toUpperCase()
    : convocatoriaProductHeadline({ mode });
  const rama = ramaLabel?.trim();
  if (!rama) return base;
  return `${base} · ${rama.toUpperCase()}`;
}

/** Destacado único de cupo (*negrita* nativa WhatsApp). */
function formatOpenSlotsHeadline(
  openSlots: number,
  opts?: { confirmedCount?: number; capacity?: number; isPairs?: boolean }
): string | null {
  if (openSlots <= 0) return null;
  const isPairs = Boolean(opts?.isPairs);
  const label = isPairs
    ? openSlots === 1
      ? "1 PAREJA DISPONIBLE"
      : `${openSlots} PAREJAS DISPONIBLES`
    : openSlots === 1
      ? "1 LUGAR DISPONIBLE"
      : `${openSlots} LUGARES DISPONIBLES`;
  const cap = Math.max(0, Math.floor(Number(opts?.capacity) || 0));
  const confirmed = Math.max(0, Math.floor(Number(opts?.confirmedCount) || 0));
  if (cap > 0) {
    const unit = isPairs ? "parejas" : "jugadores";
    return `⭕ *${label}* (${confirmed}/${cap} ${unit})`;
  }
  return `⭕ *${label}*`;
}

/** Agrupa parejas juntas cuando la inscripción es por parejas. */
function formatConfirmedPairsRosterLines(
  confirmed: { nombre: string; rating?: number | null; preferred_side?: "A" | "B" | null }[],
  displayFullName: boolean,
  displayRating: boolean
): string[] {
  const formatPlayer = (e: { nombre: string; rating?: number | null }) => {
    const name = displayNameForShare(e.nombre, displayFullName);
    const rating =
      displayRating && e.rating != null
        ? ` (${Number(e.rating).toFixed(2)})`
        : "";
    return `${name}${rating}`;
  };

  const lines: string[] = [];
  for (let i = 0; i < confirmed.length; i += 2) {
    const p1 = confirmed[i];
    const p2 = confirmed[i + 1];
    const pairIndex = Math.floor(i / 2) + 1;
    if (p2) {
      lines.push(`✓ Pareja ${pairIndex}: ${formatPlayer(p1)} / ${formatPlayer(p2)}`);
    } else {
      lines.push(`✓ Pareja ${pairIndex}: ${formatPlayer(p1)}`);
    }
  }
  return lines;
}

/**
 * Huecos numerados del roster (ej. confirmados=2, cupo=8 → "3-"…"8-").
 * El número sigue la posición en la lista; no repite el copy de «lugares disponibles».
 */
function formatOpenSlotPlaceholders(
  confirmedCount: number,
  capacity: number
): string[] {
  const cap = Math.max(0, Math.floor(Number(capacity) || 0));
  const filled = Math.max(0, Math.min(cap, Math.floor(Number(confirmedCount) || 0)));
  const openSlots = cap - filled;
  if (openSlots <= 0) return [];
  return Array.from({ length: openSlots }, (_, i) => `${filled + 1 + i}-`);
}

function formatCupoSummaryLine(
  confirmedCount: number,
  capacity: number,
  openSlots: number
): string {
  if (openSlots <= 0 && capacity > 0) {
    return `Completo · ${confirmedCount} de ${capacity} confirmados`;
  }
  // Sin repetir «lugares disponibles» — ya va en el destacado ⭕.
  return `${confirmedCount} de ${capacity} confirmados`;
}

/** Huecos de reserva que se ofrecen aunque el cupo confirmado ya esté lleno. */
const RESERVE_OPEN_SLOTS = 2;

/**
 * WhatsApp no agranda tipografía: mayúsculas + *negrita* leen como “grande”.
 * Se usa cuando el cupo ya está lleno.
 */
function formatCompletedThanksLines(waitlistCount: number): string[] {
  const status =
    waitlistCount > 0
      ? `Completo · ${waitlistCount} en espera`
      : "Completo";
  return [
    "",
    `*🔥 ¡CONVOCATORIA COMPLETA!*`,
    `*🙏 Gracias por sumarte — ¡vamos con todo a la cancha!*`,
    "Si gustan sumarse a reserva, son bienvenidos.",
    status,
    "",
  ];
}

/** Roster: un jugador por línea (lista clásica de convocatoria). */
function formatConfirmedRosterLines(
  confirmed: { nombre: string; rating?: number | null }[],
  displayFullName: boolean,
  displayRating: boolean,
  perLine = 1
): string[] {
  const labels = confirmed.map((e) => {
    const name = displayNameForShare(e.nombre, displayFullName);
    const rating =
      displayRating && e.rating != null
        ? ` (${Number(e.rating).toFixed(2)})`
        : "";
    return `✓ ${name}${rating}`;
  });
  const lines: string[] = [];
  for (let i = 0; i < labels.length; i += perLine) {
    lines.push(labels.slice(i, i + perLine).join(" · "));
  }
  return lines;
}

/** Lista de espera debajo de confirmados (mismo estilo, marca distinta). */
function formatWaitlistRosterLines(
  waitlist: { nombre: string; rating?: number | null }[],
  displayFullName: boolean,
  displayRating: boolean
): string[] {
  if (waitlist.length === 0) return [];
  const header =
    waitlist.length === 1
      ? "Lista de espera (1)"
      : `Lista de espera (${waitlist.length})`;
  const lines = [header];
  for (const e of waitlist) {
    lines.push(formatWaitlistEntryLine(e, displayFullName, displayRating));
  }
  return lines;
}

function formatWaitlistEntryLine(
  entry: { nombre: string; rating?: number | null },
  displayFullName: boolean,
  displayRating: boolean
): string {
  const name = displayNameForShare(entry.nombre, displayFullName);
  const rating =
    displayRating && entry.rating != null
      ? ` (${Number(entry.rating).toFixed(2)})`
      : "";
  return `⏳ ${name}${rating}`;
}

/**
 * Cupo lleno: reserva con quienes ya están en espera y dos huecos abiertos.
 */
function formatReserveRosterLines(
  waitlist: { nombre: string; rating?: number | null }[],
  displayFullName: boolean,
  displayRating: boolean
): string[] {
  const lines = ["Reserva"];
  for (const e of waitlist) {
    lines.push(formatWaitlistEntryLine(e, displayFullName, displayRating));
  }
  for (let i = 1; i <= RESERVE_OPEN_SLOTS; i += 1) {
    lines.push(`${i}-`);
  }
  return lines;
}

/**
 * Mensaje WhatsApp Riviera: compacto para reducir «Leer más».
 * Cupo destacado (debajo de premio) + roster con huecos numerados automáticos.
 */
export function buildRetaAbiertaWhatsAppMessage(opts: {
  dto: Pick<
    OpenRegistrationPublicDto,
    | "name"
    | "scheduled_at"
    | "scheduled_until"
    | "duration_minutes"
    | "location_label"
    | "cancha_label"
    | "category_label"
    | "rama_label"
    | "capacity"
    | "confirmed_count"
    | "entries"
    | "display_rating"
    | "mode_type"
    | "spots_left"
  > & {
    /** Breve descripción de la reta (Detalles). Opcional. */
    description?: string | null;
    /** Costo público (solo si mostrar_costo en entidad). */
    costo?: string | null;
    /** Premio público (solo si mostrar_premio en entidad). */
    premio?: string | null;
    /** Formato de torneo/reta (round_robin, teams, parejas, parejas_fijas). */
    tournament_format?: string | null;
  };
  publicUrl: string;
  clubName: string;
  canchaLabel?: string | null;
  /** Si false, omite la línea de lugar (clubes con sede fija). Default true. */
  includeLugar?: boolean;
  /** Texto libre de costo; solo si includeCosto. */
  costo?: string | null;
  /** Default false — el organizador activa en Detalles. */
  includeCosto?: boolean;
  /** Texto libre de premio; solo si includePremio. */
  premio?: string | null;
  /** Default false — el organizador activa en Detalles. */
  includePremio?: boolean;
  displayFullName?: boolean;
  productHeadline?: string;
  /** Fuerza expresión de cupo en parejas o jugadores (si no se indica, se infiere del formato). */
  registrationUnit?: "jugadores" | "parejas";
}): string {
  const { dto, publicUrl } = opts;
  const displayFullName = opts.displayFullName !== false;
  const includeLugar = opts.includeLugar !== false;
  const costo = opts.costo?.trim() || dto.costo?.trim() || "";
  const premio = opts.premio?.trim() || dto.premio?.trim() || "";
  const includeCosto =
    opts.includeCosto === true ||
    (opts.includeCosto !== false && Boolean(costo));
  const includePremio =
    opts.includePremio === true ||
    (opts.includePremio !== false && Boolean(premio));
  const mode = dto.mode_type || "reta";
  const fmt = String(dto.tournament_format ?? "").toLowerCase();
  const isPairs =
    opts.registrationUnit === "parejas" ||
    fmt === "parejas" ||
    fmt === "parejas_fijas";
  const headline = resolveHeadline(mode, opts.productHeadline, dto.rama_label);
  const confirmed = dto.entries.filter(
    (e) => String(e.status).toLowerCase() === "confirmed"
  );
  const waitlist = dto.entries.filter(
    (e) => String(e.status).toLowerCase() === "waitlist"
  );
  const confirmedCount = Math.max(
    confirmed.length,
    Number(dto.confirmed_count) || 0
  );
  const openSlots = Math.max(dto.capacity - confirmedCount, 0);
  const { lugar, cancha } = resolveLugarYCancha({
    locationLabel: dto.location_label,
    canchaLabel: opts.canchaLabel ?? dto.cancha_label,
    clubName: opts.clubName,
  });

  const eventName = dto.name?.trim() || "";
  const lines: string[] = [];
  if (
    eventName &&
    eventName.toUpperCase() !== headline.toUpperCase()
  ) {
    lines.push(`*${eventName}*`);
  }
  lines.push(headline);

  const range =
    dto.scheduled_until &&
    formatDueloHorarioRange(dto.scheduled_at, dto.scheduled_until);
  if (range && dto.scheduled_at) {
    const d = new Date(dto.scheduled_at);
    const datePart = Number.isNaN(d.getTime())
      ? null
      : d.toLocaleString("es-MX", {
          weekday: "short",
          day: "numeric",
          month: "numeric",
        });
    lines.push(datePart ? `🗓️ ${datePart}, ${range}` : `🗓️ ${range}`);
  } else {
    lines.push(
      `🗓️ ${formatScheduledLabelCompact(dto.scheduled_at, dto.duration_minutes)}`
    );
  }

  const lugarParts: string[] = [];
  if (includeLugar && lugar) lugarParts.push(`📍 ${lugar}`);
  if (cancha) lugarParts.push(`🎾 ${cancha}`);
  if (lugarParts.length) lines.push(lugarParts.join(" · "));

  lines.push(RIVIERA_WHATSAPP_MOTTO);

  if (dto.category_label?.trim()) {
    const cat = dto.category_label.trim();
    lines.push(
      cat.toLowerCase().startsWith("nivel") ? cat : `Nivel ${cat}`
    );
  }
  if (includeCosto && costo) lines.push(`💵 Costo: ${costo}`);
  if (includePremio && premio) lines.push(`🏆 Premio: ${premio}`);

  // Una sola línea de cupo (debajo de premio), con aire para que se lea grande.
  const openSlotsHeadline = formatOpenSlotsHeadline(openSlots, {
    confirmedCount,
    capacity: dto.capacity,
    isPairs,
  });
  if (openSlotsHeadline) {
    lines.push("");
    lines.push(openSlotsHeadline);
    lines.push("");
  } else if (confirmed.length > 0 && dto.capacity > 0 && openSlots <= 0) {
    lines.push(...formatCompletedThanksLines(waitlist.length));
  }

  const descLine = dto.description?.trim();
  if (descLine) lines.push(descLine);

  const rosterLines = isPairs
    ? formatConfirmedPairsRosterLines(
        confirmed,
        displayFullName,
        Boolean(dto.display_rating)
      )
    : formatConfirmedRosterLines(
        confirmed,
        displayFullName,
        Boolean(dto.display_rating),
        1
      );
  const isFull = dto.capacity > 0 && openSlots <= 0;
  const reserveLines = isFull
    ? formatReserveRosterLines(
        waitlist,
        displayFullName,
        Boolean(dto.display_rating)
      )
    : [];
  const waitlistLines = isFull
    ? []
    : formatWaitlistRosterLines(
        waitlist,
        displayFullName,
        Boolean(dto.display_rating)
      );
  const openPlaceholders = formatOpenSlotPlaceholders(
    confirmedCount,
    dto.capacity
  );

  if (mode === "americano") {
    lines.push(publicUrl);
    lines.push(formatCupoSummaryLine(confirmedCount, dto.capacity, openSlots));
    if (rosterLines.length > 0) lines.push(...rosterLines);
    if (openPlaceholders.length > 0) lines.push(...openPlaceholders);
    if (reserveLines.length > 0) {
      lines.push("");
      lines.push(...reserveLines);
    }
    if (waitlistLines.length > 0) {
      lines.push("");
      lines.push(...waitlistLines);
    }
  } else {
    lines.push(publicUrl);
    if (rosterLines.length > 0) lines.push(...rosterLines);
    if (openPlaceholders.length > 0) lines.push(...openPlaceholders);
    if (reserveLines.length > 0) {
      lines.push("");
      lines.push(...reserveLines);
    }
    if (waitlistLines.length > 0) {
      lines.push("");
      lines.push(...waitlistLines);
    }
  }

  return lines.join("\n");
}

export function buildRequestRivieraIdWhatsAppMessage(retaName: string): string {
  const name = retaName.trim() || "la dinámica";
  return `Hola, quiero entrar a ${name}, pero todavía no tengo Riviera ID. ¿Me ayudan a generarlo?`;
}

export function buildWhatsAppShareUrl(
  phoneE164Digits: string,
  text: string
): string {
  const phone = phoneE164Digits.replace(/\D/g, "");
  const q = encodeURIComponent(text);
  if (!phone) return `https://wa.me/?text=${q}`;
  return `https://wa.me/${phone}?text=${q}`;
}

/** ISO → valor datetime-local en zona del dispositivo. */
export function isoToDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
