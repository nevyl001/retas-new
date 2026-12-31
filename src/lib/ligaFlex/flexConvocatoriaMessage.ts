import { costoMensajeJornada } from "../liga/flex/costoJornada";

export type FlexConvocatoriaTemplate = "editorial" | "competitiva" | "corta";

export type FlexConvocatoriaTopPlayer = {
  nombre: string;
  puntos: number;
};

export const FLEX_CONVOCATORIA_RESERVE_SLOTS = 2;

export type FlexConvocatoriaInput = {
  costoMxn?: number | null;
  ligaNombre?: string;
  jornadaNumero: number;
  totalJornadas: number;
  categoria: string;
  sede: string;
  fecha: string;
  horaInicio: string;
  horaFin: string;
  minJugadores: number;
  maxJugadores: number;
  confirmados: readonly string[];
  reservas?: readonly string[];
  standings: readonly FlexConvocatoriaTopPlayer[];
  includeNumberedList: boolean;
  preloadConfirmed: boolean;
  includeTop3: boolean;
  includeLink: boolean;
  publicUrl: string | null;
  template: FlexConvocatoriaTemplate;
};

export type FlexConvocatoriaValidation = {
  ok: boolean;
  errors: string[];
  status: string;
};

export function flexConvocatoriaStorageKey(
  ligaId: string,
  jornadaId: string
): string {
  return `ro-flex-convocatoria:${ligaId}:${jornadaId}`;
}

function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Deja la hora en HH:MM para el input y para validar el envío. */
export function normalizeFlexClock(value: string, fallback: string): string {
  const total = parseClock(value);
  if (total == null) return fallback;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function formatFlexClock(value: string): string {
  const total = parseClock(value);
  if (total == null) return value.trim();
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const suffix = hours >= 12 ? "p.m." : "a.m.";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

export function formatFlexTimeRange(inicio: string, fin: string): string {
  const start = parseClock(inicio);
  const end = parseClock(fin);
  if (start == null || end == null) {
    return `${inicio.trim()} – ${fin.trim()}`;
  }
  const samePeriod = (start >= 12 * 60) === (end >= 12 * 60);
  if (!samePeriod) {
    return `${formatFlexClock(inicio)} – ${formatFlexClock(fin)}`;
  }
  const startLabel = formatFlexClock(inicio).replace(/ (a\.m\.|p\.m\.)$/, "");
  return `${startLabel} – ${formatFlexClock(fin)}`;
}

export function formatFlexFecha(fecha: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha.trim());
  if (!match) return fecha.trim();
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return fecha.trim();
  const label = date.toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function flexConvocatoriaStatus(confirmados: number): string {
  return confirmados === 1
    ? "1 jugador confirmado"
    : `${confirmados} jugadores confirmados`;
}

export function validateFlexConvocatoria(
  input: Pick<
    FlexConvocatoriaInput,
    "minJugadores" | "maxJugadores" | "horaInicio" | "horaFin" | "confirmados"
  >
): FlexConvocatoriaValidation {
  const errors: string[] = [];
  const start = parseClock(input.horaInicio);
  const end = parseClock(input.horaFin);
  if (start == null || end == null) {
    errors.push("Indica una hora de inicio y una hora de cierre válidas.");
  } else if (end <= start) {
    errors.push("La hora de cierre debe ser posterior a la hora de inicio.");
  }
  return {
    ok: errors.length === 0,
    errors,
    status: flexConvocatoriaStatus(input.confirmados.length),
  };
}

/** Primeros de la tabla general que ya sumaron puntos. No inventa líderes. */
export function flexStandingsWithPoints(
  standings: readonly FlexConvocatoriaTopPlayer[]
): FlexConvocatoriaTopPlayer[] {
  return standings.filter((row) => row.puntos > 0).slice(0, 3);
}

function leaderPressure(standings: readonly FlexConvocatoriaTopPlayer[]): string | null {
  const leaders = flexStandingsWithPoints(standings);
  if (leaders.length === 0) return null;
  const first = leaders[0]!;
  if (leaders.length === 1) {
    return `${first.nombre} abre la tabla con ${first.puntos} pts. La siguiente jornada es la oportunidad de acercarse.`;
  }
  const second = leaders[1]!;
  const gap12 = first.puntos - second.puntos;
  const head =
    gap12 === 0
      ? `${first.nombre} y ${second.nombre} empatan en la cima con ${first.puntos} pts.`
      : `${first.nombre} lidera con ${first.puntos} pts, a ${gap12} del segundo (${second.nombre}, ${second.puntos} pts).`;
  const third = leaders[2];
  if (!third) return head;
  const gap23 = second.puntos - third.puntos;
  const tail =
    gap23 === 0
      ? `${second.nombre} y ${third.nombre} empatan con ${second.puntos} pts.`
      : `${third.nombre} sigue a ${gap23} pts (${third.puntos}).`;
  return `${head} ${tail}`;
}

function numberedList(input: FlexConvocatoriaInput): string[] {
  const names = input.preloadConfirmed
    ? input.confirmados.map((name) => name.trim()).filter(Boolean)
    : [];
  const slots = Math.max(
    Number.isInteger(input.maxJugadores) ? input.maxJugadores : 0,
    names.length
  );
  if (slots < 1) return [];
  const lines = ["Confirma tu lugar:"];
  for (let place = 1; place <= slots; place += 1) {
    const name = names[place - 1] ?? "";
    lines.push(name ? `${place}. ${name}` : `${place}.`);
  }
  const reserveNames = input.preloadConfirmed
    ? (input.reservas ?? []).map((name) => name.trim()).filter(Boolean)
    : [];
  const reserveTotal = Math.max(
    FLEX_CONVOCATORIA_RESERVE_SLOTS,
    reserveNames.length
  );
  lines.push("");
  lines.push("Reserva:");
  for (let slot = 1; slot <= reserveTotal; slot += 1) {
    const name = reserveNames[slot - 1] ?? "";
    lines.push(name ? `${slot}.- ${name}` : `${slot}.-`);
  }
  return lines;
}

function logistics(input: FlexConvocatoriaInput): string[] {
  const fecha = input.fecha.trim()
    ? formatFlexFecha(input.fecha)
    : "Fecha por confirmar";
  const sede = input.sede.trim() || "Sede por confirmar";
  const costo = costoMensajeJornada(input.costoMxn);
  return [
    `🗓️ ${fecha} · ${formatFlexTimeRange(input.horaInicio, input.horaFin)}`,
    `📍 ${sede}`,
    ...(costo ? [`Costo: ${costo}`] : []),
  ];
}

function topBlock(input: FlexConvocatoriaInput): string[] {
  if (!input.includeTop3) return [];
  const leaders = flexStandingsWithPoints(input.standings);
  if (leaders.length === 0) return [];
  return [
    "Así va el Top 3:",
    ...leaders.map(
      (player, index) => `${index + 1}. ${player.nombre} — ${player.puntos} pts`
    ),
  ];
}

function linkLine(input: FlexConvocatoriaInput): string[] {
  if (!input.includeLink || !input.publicUrl?.trim()) return [];
  return [`Convocatoria:\n\n${input.publicUrl.trim()}`];
}

export function buildFlexConvocatoriaMessage(input: FlexConvocatoriaInput): string {
  const categoria = input.categoria.trim();
  const sede = input.sede.trim() || "el club";
  const title = (input.ligaNombre?.trim() || "Riviera League Flex").toUpperCase();
  const header = `🎾 *${title} · JORNADA ${input.jornadaNumero} DE ${input.totalJornadas}*`;
  const blocks: string[][] = [];

  if (input.template === "corta") {
    const reserveCount = (input.reservas ?? [])
      .map((name) => name.trim())
      .filter(Boolean).length;
    blocks.push([
      header,
      categoria,
      ...logistics(input),
      `Confirmados: ${input.confirmados.length}. En reserva: ${reserveCount}/${FLEX_CONVOCATORIA_RESERVE_SLOTS}.`,
    ]);
  } else if (input.template === "competitiva") {
    const pressure = leaderPressure(input.standings);
    blocks.push([
      header,
      categoria,
      pressure ??
        "La tabla todavía no tiene líderes con puntos. Esta jornada es la primera oportunidad de abrirla.",
      `En ${sede} cada partido suma en la liga.`,
    ]);
  } else {
    blocks.push([
      header,
      categoria,
      `La temporada avanza y cada fecha define quién pelea arriba. En Riviera Open todo cuenta: cada partido suma en la tabla de la liga, impulsa tu ranking en ${sede} y actualiza tu nivel oficial. Súmate a la siguiente jornada.`,
    ]);
  }

  const top = input.template === "corta" ? [] : topBlock(input);
  if (top.length > 0) blocks.push(top);
  if (input.template !== "corta") blocks.push(logistics(input));
  if (input.includeNumberedList) {
    blocks.push(numberedList(input));
  }
  const link = linkLine(input);
  if (link.length > 0) blocks.push(link);

  return blocks
    .map((block) =>
      block
        .map((line) => (line.trim().length > 0 ? line : ""))
        .join("\n")
        .trim()
    )
    .filter((block) => block.length > 0)
    .join("\n\n");
}

export type FlexPublicShareMessageInput = {
  costoMxn?: number | null;
  ligaNombre: string;
  jornadaNumero: number;
  categoria?: string | null;
  whenLabel?: string | null;
  club?: string | null;
  maxJugadores: number | null;
  confirmados: readonly string[];
  reservas?: readonly string[];
  publicUrl: string;
};

/**
 * Mensaje completo para pegar en el grupo de WhatsApp justo después de que un
 * jugador se apunta: incluye encabezado, lista numerada completa, reservas y link.
 */
export function buildFlexPublicShareMessage(
  input: FlexPublicShareMessageInput
): string {
  const title = (input.ligaNombre.trim() || "Riviera League Flex").toUpperCase();
  const headerLines = [`🎾 *${title} · JORNADA ${input.jornadaNumero}*`];
  const categoria = input.categoria?.trim() || "";
  if (categoria) headerLines.push(categoria);
  const when = input.whenLabel?.trim() || "";
  if (when && when !== "Fecha por confirmar") {
    headerLines.push(`🗓️ ${when}`);
  }
  const club = input.club?.trim() || "";
  if (club) headerLines.push(`📍 ${club}`);
  const costo = costoMensajeJornada(input.costoMxn);
  if (costo) headerLines.push(`Costo: ${costo}`);

  const confirmedNames = input.confirmados
    .map((name) => name.trim())
    .filter(Boolean);
  const maxSlots =
    input.maxJugadores != null && Number.isInteger(input.maxJugadores) && input.maxJugadores > 0
      ? input.maxJugadores
      : 0;
  const totalConfirmedSlots = Math.max(maxSlots, confirmedNames.length);

  const listLines = ["Confirma tu lugar:"];
  for (let place = 1; place <= totalConfirmedSlots; place += 1) {
    const name = confirmedNames[place - 1] ?? "";
    listLines.push(name ? `${place}. ${name}` : `${place}.`);
  }

  const reserveNames = (input.reservas ?? [])
    .map((name) => name.trim())
    .filter(Boolean);
  const totalReserveSlots = Math.max(
    FLEX_CONVOCATORIA_RESERVE_SLOTS,
    reserveNames.length
  );
  listLines.push("");
  listLines.push("Reserva:");
  for (let slot = 1; slot <= totalReserveSlots; slot += 1) {
    const name = reserveNames[slot - 1] ?? "";
    listLines.push(name ? `${slot}.- ${name}` : `${slot}.-`);
  }

  const blocks: string[][] = [headerLines, listLines];
  const url = input.publicUrl.trim();
  if (url) {
    blocks.push([`Convocatoria:\n\n${url}`]);
  }

  return blocks
    .map((block) =>
      block
        .map((line) => (line.trim().length > 0 ? line : ""))
        .join("\n")
        .trim()
    )
    .filter((block) => block.length > 0)
    .join("\n\n");
}

export function flexWhatsAppHref(message: string): string {
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}
