import { normalizeRivieraIdLoose } from "../retaAbierta/normalizeRivieraId";
import { supabase } from "../supabaseClient";

export type FlexConvocatoriaSlot = "confirmed" | "reserve";

export type FlexPublicPlayerCard = {
  rivieraId: string;
  jugadorId: string;
  nombre: string;
  fotoUrl: string | null;
  rating: number | null;
};

export type FlexPublicConvocatoriaError =
  | "invalid_riviera_id"
  | "riviera_id_not_found"
  | "already_registered"
  | "already_in_reserve"
  | "not_registered"
  | "riviera_id_mismatch"
  | "full"
  | "closed"
  | "not_in_club"
  | "not_found"
  | "rate_limited"
  | "unavailable";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readCard(row: Record<string, unknown>): FlexPublicPlayerCard | null {
  const jugadorId = typeof row.jugador_id === "string" ? row.jugador_id : "";
  const rivieraId = typeof row.riviera_id === "string" ? row.riviera_id : "";
  if (!jugadorId || !rivieraId) return null;
  return {
    jugadorId,
    rivieraId,
    nombre: typeof row.nombre === "string" ? row.nombre : "Jugador",
    fotoUrl: typeof row.foto_url === "string" ? row.foto_url : null,
    rating: typeof row.rating === "number" ? row.rating : null,
  };
}

function fail(error: string): { ok: false; error: FlexPublicConvocatoriaError; card?: FlexPublicPlayerCard } {
  const known: FlexPublicConvocatoriaError[] = [
    "invalid_riviera_id",
    "riviera_id_not_found",
    "already_registered",
    "already_in_reserve",
    "not_registered",
    "riviera_id_mismatch",
    "full",
    "closed",
    "not_in_club",
    "not_found",
    "rate_limited",
  ];
  const code = known.find((item) => item === error) ?? "unavailable";
  return { ok: false, error: code };
}

export function flexConvocatoriaErrorMessage(
  error: FlexPublicConvocatoriaError,
  mode: "join" | "leave" = "join"
): string {
  switch (error) {
    case "invalid_riviera_id":
      return "Escribe un Riviera ID válido. Ejemplo: RIV-00000630.";
    case "riviera_id_not_found":
      return "No encontramos un jugador con ese Riviera ID.";
    case "already_registered":
      return "Ya tienes lugar confirmado en esta jornada.";
    case "already_in_reserve":
      return "Ya estás apuntado en la lista de reserva de esta jornada.";
    case "not_registered":
      return "Este Riviera ID no aparece confirmado ni en reserva en esta jornada.";
    case "riviera_id_mismatch":
      return "Ese Riviera ID no corresponde al jugador que elegiste quitar.";
    case "full":
      return "El cupo de esta jornada ya está lleno (incluyendo los 2 lugares en reserva).";
    case "closed":
      return "La convocatoria de esta jornada ya cerró.";
    case "not_in_club":
      return "Ese Riviera ID no está en el registro de este club.";
    case "rate_limited":
      return "Demasiados intentos. Espera un momento e inténtalo de nuevo.";
    case "not_found":
      return "No encontramos esta convocatoria.";
    default:
      return mode === "leave"
        ? "No se pudo cancelar la asistencia. Inténtalo de nuevo."
        : "No se pudo completar la inscripción. Inténtalo de nuevo.";
  }
}

export async function previewFlexConvocatoriaRivieraId(
  jornadaId: string,
  rivieraIdInput: string
): Promise<
  | {
      ok: true;
      card: FlexPublicPlayerCard;
      slot?: FlexConvocatoriaSlot;
      reservePosition?: number | null;
    }
  | { ok: false; error: FlexPublicConvocatoriaError; card?: FlexPublicPlayerCard }
> {
  const normalized = normalizeRivieraIdLoose(rivieraIdInput);
  if (!normalized) return { ok: false, error: "invalid_riviera_id" };
  const { data, error } = await supabase.rpc("flex_public_preview_riviera_id", {
    p_jornada_id: jornadaId,
    p_riviera_id: normalized,
  });
  if (error) return { ok: false, error: "unavailable" };
  const row = asRecord(data);
  if (!row) return { ok: false, error: "unavailable" };
  const card = readCard(row) ?? undefined;
  if (row.ok !== true) {
    return { ...fail(String(row.error ?? "")), card };
  }
  if (!card) return { ok: false, error: "unavailable" };
  const slot: FlexConvocatoriaSlot =
    row.slot === "reserve" ? "reserve" : "confirmed";
  const reservePosition =
    typeof row.reserve_position === "number" ? row.reserve_position : null;
  return { ok: true, card, slot, reservePosition };
}

export async function joinFlexConvocatoria(
  jornadaId: string,
  rivieraIdInput: string
): Promise<
  | {
      ok: true;
      card: FlexPublicPlayerCard;
      slot?: FlexConvocatoriaSlot;
      reservePosition?: number | null;
    }
  | { ok: false; error: FlexPublicConvocatoriaError; card?: FlexPublicPlayerCard }
> {
  const normalized = normalizeRivieraIdLoose(rivieraIdInput);
  if (!normalized) return { ok: false, error: "invalid_riviera_id" };
  const { data, error } = await supabase.rpc("flex_public_join_convocatoria", {
    p_jornada_id: jornadaId,
    p_riviera_id: normalized,
  });
  if (error) return { ok: false, error: "unavailable" };
  const row = asRecord(data);
  if (!row) return { ok: false, error: "unavailable" };
  const card = readCard(row) ?? undefined;
  if (row.ok !== true) {
    return { ...fail(String(row.error ?? "")), card };
  }
  if (!card) return { ok: false, error: "unavailable" };
  const slot: FlexConvocatoriaSlot =
    row.slot === "reserve" ? "reserve" : "confirmed";
  const reservePosition =
    typeof row.reserve_position === "number" ? row.reserve_position : null;
  return { ok: true, card, slot, reservePosition };
}

export async function leaveFlexConvocatoria(
  jornadaId: string,
  rivieraIdInput: string,
  targetJugadorId?: string | null
): Promise<
  | {
      ok: true;
      card: FlexPublicPlayerCard;
      slot?: FlexConvocatoriaSlot;
      promotedCard?: FlexPublicPlayerCard | null;
    }
  | { ok: false; error: FlexPublicConvocatoriaError; card?: FlexPublicPlayerCard }
> {
  const normalized = normalizeRivieraIdLoose(rivieraIdInput);
  if (!normalized) return { ok: false, error: "invalid_riviera_id" };
  const { data, error } = await supabase.rpc("flex_public_leave_convocatoria", {
    p_jornada_id: jornadaId,
    p_riviera_id: normalized,
    p_target_jugador_id: targetJugadorId ?? null,
  });
  if (error) return { ok: false, error: "unavailable" };
  const row = asRecord(data);
  if (!row) return { ok: false, error: "unavailable" };
  const card = readCard(row) ?? undefined;
  if (row.ok !== true) {
    return { ...fail(String(row.error ?? "")), card };
  }
  if (!card) return { ok: false, error: "unavailable" };
  const slot: FlexConvocatoriaSlot =
    row.slot === "reserve" ? "reserve" : "confirmed";
  const promotedRaw = asRecord(row.promoted_card);
  const promotedJugadorId =
    promotedRaw && typeof promotedRaw.jugador_id === "string"
      ? promotedRaw.jugador_id
      : "";
  const promotedCard: FlexPublicPlayerCard | null = promotedJugadorId
    ? {
        jugadorId: promotedJugadorId,
        rivieraId:
          typeof promotedRaw?.riviera_id === "string"
            ? promotedRaw.riviera_id
            : "",
        nombre:
          typeof promotedRaw?.nombre === "string"
            ? promotedRaw.nombre
            : "Jugador",
        fotoUrl:
          typeof promotedRaw?.foto_url === "string"
            ? promotedRaw.foto_url
            : null,
        rating:
          typeof promotedRaw?.rating === "number" ? promotedRaw.rating : null,
      }
    : null;
  return { ok: true, card, slot, promotedCard };
}
