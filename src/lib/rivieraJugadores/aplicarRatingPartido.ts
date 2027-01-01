import type { Match, Pair } from "../database";
import type { Game } from "../database";
import { idBatches, readPages } from "../db/readPages";
import { isValidUuid } from "../db/schemaHelpers";
import { supabase } from "../supabaseClient";
import { getMatchScoresForStandings } from "../standingsUtils";
import { resolveJugadorIdForParticipacion } from "./jugadorIdResolver";
import { resolveJugadorIdForRating } from "./organizerPlayerAccess";
import type { CloseIdentityCache } from "./careerEventPipeline/closeIdentityCache";
import {
  parseParticipantesSnapshot,
  ratingSideFromSnapshot,
} from "../torneoExpress/participantesSnapshot";
import {
  parseSetScoresJson,
  resolveParejasFijasPartidoTotals,
} from "../liga/parejasFijasMatchScore";
import { normalizePlayerNameKey } from "./playerNameKey";
import { isJugadorImportBlocked } from "./jugadorImportBlocklist";
import type { LigaModalidad } from "../liga/types";
import {
  computePlayoffsMatchPoints,
  parsePlayoffsSetScoresJson,
} from "../liga/parejasFijasPlayoffsMatchScore";

export type RatingModoJuego =
  | "reta_rr"
  | "reta_equipos"
  | "torneo"
  | "torneo_eliminatoria"
  | "americano"
  | "duelo_2v2"
  | "liga"
  | "flex_league";

export interface AplicarRatingPartidoParams {
  j1: string;
  j2: string;
  j3: string;
  j4: string;
  ganador: "a" | "b";
  modoJuego: RatingModoJuego;
  partidoRef: string;
  descripcion?: string;
}

function isMissingRatingRpc(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    msg.includes("aplicar_rating_partido") ||
    msg.includes("could not find the function")
  );
}

/** Re-importar historial vuelve a llamar al RPC; el partido ya puede estar registrado. */
function isDuplicateRatingHistorialError(
  error: { code?: string; message?: string; details?: string; status?: number } | null
): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return (
    error.status === 409 ||
    error.code === "23505" ||
    msg.includes("rating_historial_jugador_partido_uidx") ||
    msg.includes("duplicate key value") ||
    msg.includes("conflict")
  );
}

/**
 * Llama al RPC de Supabase que actualiza rating de los 4 jugadores.
 *
 * No hay guard de "ya aplicado" aquí: el RPC `aplicar_rating_partido` (ver
 * supabase/fix-rank001-rating-ledger-reconciliation-20260729.sql) es la
 * única fuente de verdad sobre si el resultado ya está registrado. Antes
 * existía un guard equivalente en el cliente (`ratingPartidoYaAplicado`)
 * que retornaba `true` sin siquiera llamar al RPC en cuanto encontraba
 * cualquier fila para el partido_ref -- eso hacía que, aunque el RPC
 * aprendiera a reconciliar un resultado corregido, el cliente nunca lo
 * invocara para averiguarlo (RANK-001). El RPC ahora compara el resultado
 * registrado contra el nuevo antes de decidir si es no-op o si debe
 * revertir y reaplicar, así que siempre debe llamarse.
 */
export async function aplicarRatingPartido(
  params: AplicarRatingPartidoParams
): Promise<boolean> {
  const { j1, j2, j3, j4, ganador, modoJuego, partidoRef, descripcion } = params;
  if (!j1 || !j2 || !j3 || !j4) return false;

  const { error } = await supabase.rpc("aplicar_rating_partido", {
    p_j1: j1,
    p_j2: j2,
    p_j3: j3,
    p_j4: j4,
    p_ganador: ganador,
    p_modo_juego: modoJuego,
    p_partido_ref: partidoRef,
    p_descripcion: descripcion ?? null,
  });

  if (error) {
    if (isMissingRatingRpc(error)) {
      console.warn(
        "[rating] RPC aplicar_rating_partido no disponible. Ejecuta supabase/rating-sistema.sql"
      );
      return false;
    }
    if (isDuplicateRatingHistorialError(error)) {
      return true;
    }
    console.error("[rating] RPC error:", error.message, error.code, error);
    throw error;
  }

  return true;
}

/** No bloquea el guardado del partido si falla el rating. */
export function aplicarRatingPartidoSafe(
  params: AplicarRatingPartidoParams
): void {
  void aplicarRatingPartido(params).catch((e) => {
    console.warn("[rating] aplicarRatingPartido:", e);
  });
}

async function rebuildRatingFieldsFromHistorial(jugadorId: string): Promise<void> {
  const id = jugadorId.trim();
  if (!id) return;

  const { data, error } = await supabase
    .from("rating_historial")
    .select("rating_despues")
    .eq("jugador_id", id)
    .order("fecha", { ascending: true });

  if (error) {
    console.warn("[rating] rebuildRatingFieldsFromHistorial:", error);
    return;
  }

  const rows = data ?? [];
  const partidos = rows.length;
  const rating =
    partidos > 0 ? Number(rows[partidos - 1]?.rating_despues ?? 3) : 3;
  const fiab = Math.min(0.2 + partidos * 0.04, 1.0);

  const { error: updateErr } = await supabase
    .from("riviera_jugadores")
    .update({
      rating: Math.round(rating * 100) / 100,
      rating_partidos: partidos,
      rating_fiabilidad: Math.round(fiab * 100) / 100,
    })
    .eq("id", id);

  if (updateErr) {
    console.warn("[rating] rebuildRatingFieldsFromHistorial update:", updateErr);
  }
}

async function reconcileRatingPartidoRef(
  partidoRef: string,
  canonicalIds: string[]
): Promise<void> {
  if (!partidoRef) return;

  const { data, error } = await supabase
    .from("rating_historial")
    .select("jugador_id")
    .eq("partido_ref", partidoRef);

  if (error || !data?.length) return;

  const canonical = new Set(canonicalIds.filter(Boolean));
  const existing = new Set(data.map((row) => String(row.jugador_id)));
  const alreadyCanonical =
    existing.size === canonical.size &&
    Array.from(existing).every((id) => canonical.has(id));
  if (alreadyCanonical) return;

  const affected = new Set([...Array.from(existing), ...Array.from(canonical)]);
  const { error: delErr } = await supabase
    .from("rating_historial")
    .delete()
    .eq("partido_ref", partidoRef);

  if (delErr) {
    console.warn("[rating] reconcileRatingPartidoRef:", delErr);
    return;
  }

  await Promise.all(
    Array.from(affected).map((id) => rebuildRatingFieldsFromHistorial(id))
  );
}

/** Quita el rating de un partido borrado. Si no había movimiento, no hace nada. */
export async function quitarRatingPartido(partidoRef: string): Promise<void> {
  const ref = partidoRef?.trim();
  if (!ref) return;

  const { data, error } = await supabase
    .from("rating_historial")
    .select("jugador_id")
    .eq("partido_ref", ref);
  if (error || !data?.length) return;

  const ids = Array.from(new Set(data.map((row) => String(row.jugador_id))));
  const { error: delErr } = await supabase
    .from("rating_historial")
    .delete()
    .eq("partido_ref", ref);
  if (delErr) {
    console.warn("[rating] quitarRatingPartido:", delErr);
    return;
  }

  await Promise.all(ids.map((id) => rebuildRatingFieldsFromHistorial(id)));
}

/**
 * Resuelve los dos jugadores de una pareja para rating.
 *
 * Perf batch-1 (2026-08-08): las dos resoluciones (player1/player2) son
 * SIEMPRE de jugadores distintos dentro de la misma pareja -- no hay
 * dependencia entre ellas, así que se paralelizan con Promise.all. Si se
 * pasa `identityCache` (mismo caché del cierre, ver closeIdentityCache.ts),
 * cada jugador que ya fue resuelto en participación/registro no vuelve a
 * disparar red aquí (esto es lo que rompe el patrón de round robin: el
 * mismo jugador participa en múltiples partidos y antes se resolvía desde
 * cero en cada uno). No cambia ni el resultado ni el orden de aplicación
 * de rating -- solo evita repetir lookups/creates ya resueltos.
 */
export async function resolverRivieraIdsDesdePair(
  organizadorId: string,
  pair: Pick<Pair, "player1_id" | "player2_id" | "player1_name" | "player2_name">,
  identityCache?: CloseIdentityCache
): Promise<[string, string] | null> {
  const resolve = (params: Parameters<typeof resolveJugadorIdForParticipacion>[0]) =>
    identityCache
      ? identityCache.resolveJugadorId(params)
      : resolveJugadorIdForParticipacion(params);

  const [j1Op, j2Op] = await Promise.all([
    resolve({
      organizadorId,
      legacyPlayerId: pair.player1_id,
      nombre: pair.player1_name || "Jugador 1",
      tipoEvento: "reta",
    }),
    resolve({
      organizadorId,
      legacyPlayerId: pair.player2_id,
      nombre: pair.player2_name || "Jugador 2",
      tipoEvento: "reta",
    }),
  ]);
  if (!j1Op || !j2Op) return null;

  const ratingId = identityCache?.resolveRatingId ??
    ((id: string) => resolveJugadorIdForRating(organizadorId, id));
  const [j1, j2] = await Promise.all([ratingId(j1Op), ratingId(j2Op)]);
  return [j1, j2];
}

// El lote solo evita lecturas. Ante IDs distintos, reconciliar siempre
// sobre una lectura fresca del partido, nunca sobre la instantánea.
async function readRetaRatingIds(matches: Match[]) {
  const history = new Map<string, Set<string>>();
  for (const refs of idBatches(matches.map(m => "reta:" + m.id))) {
    const rows = await readPages<{ partido_ref: string; jugador_id: string }>(
      (from, to) => supabase.from("rating_historial")
        .select("partido_ref,jugador_id")
        .in("partido_ref", refs)
        .order("partido_ref").order("jugador_id").range(from, to)
    );
    for (const row of rows) {
      const ids = history.get(row.partido_ref) ?? new Set<string>();
      ids.add(row.jugador_id);
      history.set(row.partido_ref, ids);
    }
  }
  return history;
}

export async function aplicarRatingDesdePairs(
  organizadorId: string,
  pairA: Pick<Pair, "player1_id" | "player2_id" | "player1_name" | "player2_name">,
  pairB: Pick<Pair, "player1_id" | "player2_id" | "player1_name" | "player2_name">,
  ganador: "a" | "b",
  opts: {
    modoJuego: RatingModoJuego;
    partidoRef: string;
    descripcion?: string;
    /** Perf batch-1: caché de identidad de este cierre (opcional). */
    identityCache?: CloseIdentityCache;
    ratingHistory?: ReadonlyMap<string, ReadonlySet<string>>;
  }
): Promise<void> {
  // pairA y pairB son los dos lados de UN MISMO partido -- por definición no
  // comparten jugadores, así que resolverlos en paralelo es seguro (no hay
  // ninguna dependencia de rating aquí, solo resolución de identidad).
  const [resA, resB] = await Promise.all([
    resolverRivieraIdsDesdePair(organizadorId, pairA, opts.identityCache),
    resolverRivieraIdsDesdePair(organizadorId, pairB, opts.identityCache),
  ]);
  const [a1, a2] = resA ?? [];
  const [b1, b2] = resB ?? [];
  if (!a1 || !a2 || !b1 || !b2) return;

  const ids = [a1, a2, b1, b2];
  const previous = opts.ratingHistory?.get(opts.partidoRef);
  if (!opts.ratingHistory || (previous &&
      (previous.size !== new Set(ids).size || ids.some(id => !previous.has(id))))) {
    await reconcileRatingPartidoRef(opts.partidoRef, ids);
  }
  const applied = await aplicarRatingPartido({
    j1: a1,
    j2: a2,
    j3: b1,
    j4: b2,
    ganador,
    modoJuego: opts.modoJuego,
    partidoRef: opts.partidoRef,
    descripcion: opts.descripcion,
  });
  if (!applied && opts.identityCache?.retaRoster) {
    throw new Error("No se pudo confirmar el rating de la reta.");
  }
}

async function resolveLigaSlotJugadorId(
  organizadorId: string,
  jugadorId: string,
  nombre: string
): Promise<string | null> {
  const cleanId = jugadorId.trim();
  if (!cleanId) return null;

  try {
    const fromFn = (supabase as { from?: unknown }).from;
    if (typeof fromFn === "function") {
      const { data: linked } = await supabase
        .from("riviera_jugadores")
        .select("id")
        .eq("organizador_id", organizadorId)
        .eq("legacy_liga_jugador_id", cleanId)
        .eq("estado", "activo")
        .limit(1)
        .maybeSingle();

      if (linked?.id) {
        return resolveJugadorIdForRating(organizadorId, String(linked.id));
      }

      const normTarget = normalizePlayerNameKey(nombre);
      if (
        normTarget &&
        !(await isJugadorImportBlocked(organizadorId, {
          nombre,
          legacyLigaJugadorId: cleanId,
        }))
      ) {
        const { data: candidates } = await supabase
          .from("riviera_jugadores")
          .select("id, nombre, legacy_liga_jugador_id")
          .eq("organizador_id", organizadorId)
          .eq("estado", "activo")
          .ilike("nombre", nombre.trim());

        const exactMatches = (candidates ?? []).filter(
          (row) => normalizePlayerNameKey(String(row.nombre ?? "")) === normTarget
        );
        // Solo enlazar por nombre si es coincidencia única en el club (protege homónimos).
        if (exactMatches.length === 1 && exactMatches[0]?.id) {
          const matchedId = String(exactMatches[0].id);
          return resolveJugadorIdForRating(organizadorId, matchedId);
        }
      }
    }
  } catch {
    // Fallback al resolver estándar
  }

  const resolvedOp = await resolveJugadorIdForParticipacion({
    organizadorId,
    legacyLigaJugadorId: cleanId,
    nombre,
    tipoEvento: "liga",
  });
  if (!resolvedOp) return null;
  return resolveJugadorIdForRating(organizadorId, resolvedOp);
}

export async function resolverRivieraIdsLigaPareja(
  organizadorId: string,
  jugador1Id: string,
  jugador2Id: string,
  nombre1: string,
  nombre2: string
): Promise<[string, string] | null> {
  const [j1, j2] = await Promise.all([
    resolveLigaSlotJugadorId(organizadorId, jugador1Id, nombre1),
    resolveLigaSlotJugadorId(organizadorId, jugador2Id, nombre2),
  ]);
  if (!j1 || !j2) return null;
  return [j1, j2];
}

const PAIRS_SELECT_RATING =
  "id, player1_id, player2_id, player1_name, player2_name";

async function fetchPairsForRating(pairIds: string[]) {
  const { data } = await supabase
    .from("pairs")
    .select(PAIRS_SELECT_RATING)
    .in("id", pairIds);
  return (data ?? []) as Array<
    Pick<Pair, "id" | "player1_id" | "player2_id" | "player1_name" | "player2_name">
  >;
}

export async function aplicarRatingTorneoExpressGrupoPartido(
  partidoId: string,
  puntosLocal: number,
  puntosVisitante: number
): Promise<void> {
  if (puntosLocal === puntosVisitante) return;

  const { data: partido } = await supabase
    .from("torneo_express_partidos")
    .select("pareja_local_id, pareja_visitante_id, grupo_id, participantes")
    .eq("id", partidoId)
    .maybeSingle();
  if (!partido?.grupo_id) return;

  const snapshot = parseParticipantesSnapshot(
    (partido as { participantes?: unknown }).participantes
  );
  const frozenLocal = snapshot ? ratingSideFromSnapshot(snapshot.local) : null;
  const frozenVisit = snapshot ? ratingSideFromSnapshot(snapshot.visitante) : null;
  if (snapshot && (!frozenLocal || !frozenVisit)) return;

  const { data: grupo } = await supabase
    .from("torneo_express_grupos")
    .select("torneo_id")
    .eq("id", partido.grupo_id)
    .maybeSingle();
  if (!grupo?.torneo_id) return;

  const { data: torneo } = await supabase
    .from("torneo_express")
    .select("organizador_id, nombre")
    .eq("id", grupo.torneo_id)
    .maybeSingle();
  const organizadorId = torneo?.organizador_id
    ? String(torneo.organizador_id)
    : "";
  if (!organizadorId) return;

  const pairs = snapshot
    ? []
    : await fetchPairsForRating([
        String(partido.pareja_local_id),
        String(partido.pareja_visitante_id),
      ]);
  const local = frozenLocal
    ?? pairs.find((p) => p.id === partido.pareja_local_id);
  const visit = frozenVisit
    ?? pairs.find((p) => p.id === partido.pareja_visitante_id);
  if (!local || !visit) return;

  const ganador = puntosLocal > puntosVisitante ? "a" : "b";
  await aplicarRatingDesdePairs(organizadorId, local, visit, ganador, {
    modoJuego: "torneo",
    partidoRef: `te-grupo:${partidoId}`,
    descripcion: torneo?.nombre ? `Torneo: ${torneo.nombre}` : undefined,
  });
}

export async function aplicarRatingTorneoExpressEliminatoriaPartido(
  partidoId: string,
  ganadorSide: "local" | "visitante",
  torneoId: string
): Promise<void> {
  const { data: partido } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select("pareja_local_id, pareja_visitante_id")
    .eq("id", partidoId)
    .maybeSingle();
  if (!partido) return;

  const { data: torneo } = await supabase
    .from("torneo_express")
    .select("organizador_id, nombre")
    .eq("id", torneoId)
    .maybeSingle();
  const organizadorId = torneo?.organizador_id
    ? String(torneo.organizador_id)
    : "";
  if (!organizadorId) return;

  const pairs = await fetchPairsForRating([
    String(partido.pareja_local_id),
    String(partido.pareja_visitante_id),
  ]);
  const local = pairs.find((p) => p.id === partido.pareja_local_id);
  const visit = pairs.find((p) => p.id === partido.pareja_visitante_id);
  if (!local || !visit) return;

  const ganador = ganadorSide === "local" ? "a" : "b";
  await aplicarRatingDesdePairs(organizadorId, local, visit, ganador, {
    modoJuego: "torneo_eliminatoria",
    partidoRef: `te-elim:${partidoId}`,
    descripcion: torneo?.nombre ? `Eliminatoria: ${torneo.nombre}` : undefined,
  });
}

export async function resolveDuelo2v2RatingPlayerIds(
  organizadorId: string,
  duelo: {
    pareja_a_j1_id: string | null;
    pareja_a_j2_id: string | null;
    pareja_b_j1_id: string | null;
    pareja_b_j2_id: string | null;
  }
): Promise<{ j1: string; j2: string; j3: string; j4: string } | null> {
  const [j1, j2, j3, j4] = await Promise.all([
    duelo.pareja_a_j1_id
      ? resolveJugadorIdForRating(organizadorId, duelo.pareja_a_j1_id)
      : Promise.resolve(null),
    duelo.pareja_a_j2_id
      ? resolveJugadorIdForRating(organizadorId, duelo.pareja_a_j2_id)
      : Promise.resolve(null),
    duelo.pareja_b_j1_id
      ? resolveJugadorIdForRating(organizadorId, duelo.pareja_b_j1_id)
      : Promise.resolve(null),
    duelo.pareja_b_j2_id
      ? resolveJugadorIdForRating(organizadorId, duelo.pareja_b_j2_id)
      : Promise.resolve(null),
  ]);
  if (!j1 || !j2 || !j3 || !j4) return null;
  return { j1, j2, j3, j4 };
}

export async function aplicarRatingDuelo2v2(params: {
  id: string;
  nombre: string;
  ganador: "a" | "b" | null;
  j1: string;
  j2: string;
  j3: string;
  j4: string;
}): Promise<boolean> {
  if (!params.ganador) return false;
  const { j1, j2, j3, j4 } = params;
  if (!j1 || !j2 || !j3 || !j4) return false;

  return aplicarRatingPartido({
    j1,
    j2,
    j3,
    j4,
    ganador: params.ganador,
    modoJuego: "duelo_2v2",
    partidoRef: `duelo2v2:${params.id}`,
    descripcion: params.nombre,
  });
}

type LigaPartidoRatingRow = {
  id: string;
  jornada_id?: string | null;
  liga_id?: string | null;
  pareja1_id: string;
  pareja2_id: string;
  estado?: string | null;
  score_pareja1: number | null;
  score_pareja2: number | null;
  set_scores?: unknown;
  ronda?: number | null;
  cancha?: number | null;
  created_at?: string | null;
};

export type LigaRatingMatchContext = {
  ligaId?: string;
  modalidad?: LigaModalidad | string;
  descripcion?: string;
  ligaNombre?: string;
  jornadaNumero?: number;
};

export function resolveLigaPartidoGanadorForRating(partido: {
  estado?: string | null;
  score_pareja1: number | null;
  score_pareja2: number | null;
  set_scores?: unknown;
}): "a" | "b" | null {
  if (partido.estado && partido.estado !== "completed") {
    return null;
  }

  const rawSetScores = partido.set_scores as { wo?: unknown; format?: unknown } | null | undefined;
  if (rawSetScores && rawSetScores.wo === true) {
    return null;
  }

  const playoffsPayload = parsePlayoffsSetScoresJson(partido.set_scores);
  if (playoffsPayload) {
    if (playoffsPayload.wo) return null;
    const score1 =
      partido.score_pareja1 != null ? Number(partido.score_pareja1) : NaN;
    const score2 =
      partido.score_pareja2 != null ? Number(partido.score_pareja2) : NaN;
    if (!Number.isFinite(score1) || !Number.isFinite(score2)) return null;
    const computed = computePlayoffsMatchPoints(score1, score2, playoffsPayload);
    if (!computed.ok || computed.result.viaWo) return null;
    return computed.result.p1Won ? "a" : "b";
  }

  const totals = resolveParejasFijasPartidoTotals({
    score_pareja1:
      partido.score_pareja1 != null ? Number(partido.score_pareja1) : null,
    score_pareja2:
      partido.score_pareja2 != null ? Number(partido.score_pareja2) : null,
    set_scores: parseSetScoresJson(partido.set_scores),
  });
  if (!totals) return null;
  return totals.p1WonMatch ? "a" : "b";
}

function buildLigaRatingDescription(ctx?: LigaRatingMatchContext): string {
  if (ctx?.descripcion?.trim()) return ctx.descripcion.trim();
  const base = ctx?.ligaNombre?.trim() || "Liga";
  if (ctx?.jornadaNumero != null && Number.isFinite(ctx.jornadaNumero)) {
    return `${base} · Jornada ${ctx.jornadaNumero}`;
  }
  return base === "Liga" ? "Liga · jornada" : base;
}

async function resolveLigaContextForPartido(
  partido: LigaPartidoRatingRow,
  fallbackOrgId: string,
  hint?: LigaRatingMatchContext
): Promise<{
  organizadorId: string;
  modoJuego: RatingModoJuego;
  descripcion: string;
}> {
  let modalidad = hint?.modalidad ? String(hint.modalidad) : undefined;
  let ligaNombre = hint?.ligaNombre;
  let jornadaNumero = hint?.jornadaNumero;
  let organizadorId = fallbackOrgId;
  let ligaId = partido.liga_id
    ? String(partido.liga_id)
    : hint?.ligaId
      ? String(hint.ligaId)
      : undefined;

  try {
    if (partido.jornada_id && (!ligaId || jornadaNumero == null)) {
      const { data: jRow } = await supabase
        .from("liga_jornadas")
        .select("liga_id, numero")
        .eq("id", String(partido.jornada_id))
        .maybeSingle();
      if (jRow?.liga_id) ligaId = String(jRow.liga_id);
      if (jRow?.numero != null) jornadaNumero = Number(jRow.numero);
    }

    if (ligaId && (!modalidad || !ligaNombre || !organizadorId)) {
      const { data: lRow } = await supabase
        .from("ligas")
        .select("nombre, modalidad, organizador_id")
        .eq("id", ligaId)
        .maybeSingle();
      if (lRow?.modalidad) modalidad = String(lRow.modalidad);
      if (lRow?.nombre) ligaNombre = String(lRow.nombre);
      if (lRow?.organizador_id) organizadorId = String(lRow.organizador_id);
    }
  } catch {
    // Callers con stubs parciales en tests siguen con los valores provistos
  }

  const modoJuego: RatingModoJuego =
    modalidad === "flex_league" ? "flex_league" : "liga";
  return {
    organizadorId,
    modoJuego,
    descripcion: buildLigaRatingDescription({
      ...hint,
      modalidad,
      ligaNombre,
      jornadaNumero,
    }),
  };
}

export async function aplicarRatingLigaPartidoRow(
  partido: LigaPartidoRatingRow,
  organizadorId: string,
  hint?: LigaRatingMatchContext
): Promise<boolean> {
  const ganador = resolveLigaPartidoGanadorForRating(partido);
  if (!ganador) {
    await quitarRatingPartido(`liga:${partido.id}`);
    return false;
  }

  const ctx = await resolveLigaContextForPartido(partido, organizadorId, hint);
  return aplicarRatingLigaPorGanador(
    partido,
    ctx.organizadorId,
    ganador === "a",
    ctx.modoJuego,
    ctx.descripcion
  );
}

export async function aplicarRatingLigaPartido(
  partidoId: string,
  organizadorId: string,
  hint?: LigaRatingMatchContext
): Promise<boolean> {
  const { data: partido } = await supabase
    .from("liga_partidos")
    .select(
      "id, jornada_id, liga_id, pareja1_id, pareja2_id, estado, score_pareja1, score_pareja2, set_scores"
    )
    .eq("id", partidoId)
    .maybeSingle();
  if (!partido) return false;

  return aplicarRatingLigaPartidoRow(
    partido as LigaPartidoRatingRow,
    organizadorId,
    hint
  );
}

/**
 * Parejas fijas playoffs: el marcador no trae `kind`, así que el helper
 * legacy no puede decidir ganador. Sí mueve el rating de la ficha (excluyendo WO).
 */
export async function aplicarRatingLigaPlayoffsPartido(
  partidoId: string,
  organizadorId: string
): Promise<boolean> {
  return aplicarRatingLigaPartido(partidoId, organizadorId, {
    modalidad: "parejas_fijas_playoffs",
  });
}

async function aplicarRatingLigaPorGanador(
  partido: {
    id: string;
    pareja1_id: string;
    pareja2_id: string;
  },
  organizadorId: string,
  p1Won: boolean,
  modoJuego: RatingModoJuego = "liga",
  descripcion = "Liga · jornada"
): Promise<boolean> {
  const { data: parejas } = await supabase
    .from("liga_jornada_parejas")
    .select(
      "id, jugador1_id, jugador2_id, jugador1:liga_jugadores(nombre), jugador2:liga_jugadores(nombre)"
    )
    .in("id", [partido.pareja1_id, partido.pareja2_id]);

  type ParejaRow = {
    id: string;
    jugador1_id: string;
    jugador2_id: string;
    jugador1?: { nombre?: string } | { nombre?: string }[];
    jugador2?: { nombre?: string } | { nombre?: string }[];
  };

  const list = (parejas ?? []) as ParejaRow[];
  const p1 = list.find((p) => p.id === partido.pareja1_id);
  const p2 = list.find((p) => p.id === partido.pareja2_id);
  if (!p1 || !p2) return false;

  const nombre = (j: { nombre?: string } | { nombre?: string }[] | undefined) => {
    if (!j) return "Jugador";
    if (Array.isArray(j)) return j[0]?.nombre ?? "Jugador";
    return j.nombre ?? "Jugador";
  };

  const [teamA, teamB] = await Promise.all([
    resolverRivieraIdsLigaPareja(
      organizadorId,
      String(p1.jugador1_id),
      String(p1.jugador2_id),
      nombre(p1.jugador1),
      nombre(p1.jugador2)
    ),
    resolverRivieraIdsLigaPareja(
      organizadorId,
      String(p2.jugador1_id),
      String(p2.jugador2_id),
      nombre(p2.jugador1),
      nombre(p2.jugador2)
    ),
  ]);
  if (!teamA || !teamB) return false;
  if (new Set([...teamA, ...teamB]).size !== 4) return false;

  return aplicarRatingPartido({
    j1: teamA[0],
    j2: teamA[1],
    j3: teamB[0],
    j4: teamB[1],
    ganador: p1Won ? "a" : "b",
    modoJuego,
    partidoRef: `liga:${partido.id}`,
    descripcion,
  });
}

const ligaRatingSyncedSignature = new Map<string, string>();

/**
 * Sincroniza rating de todos los partidos finalizados y decididos de CUALQUIER
 * modalidad de Liga (`individual_rotativo`, `parejas_fijas`,
 * `parejas_fijas_playoffs`, `flex_league`), en orden cronológico estricto.
 * Excluye pendientes, cancelados, empates y walkovers (`wo: true`).
 * Idempotente por `liga:{partidoId}`.
 */
export async function aplicarRatingsPendientesLiga(
  ligaId: string,
  organizadorId: string,
  opts?: { jornadaId?: string; force?: boolean }
): Promise<boolean> {
  const cleanLigaId = ligaId?.trim();
  const cleanOrgId = organizadorId?.trim();
  if (!cleanLigaId || !cleanOrgId) return false;

  const authClient = (
    supabase as {
      auth?: {
        getSession?: () => Promise<{
          data?: { session?: { user?: { id?: string } | null } | null };
        }>;
      };
    }
  ).auth;
  if (!authClient || typeof authClient.getSession !== "function") return false;
  const { data: sessionData } = await authClient.getSession();
  if (!sessionData?.session?.user) return false;

  const fromFn = (supabase as { from?: unknown }).from;
  if (typeof fromFn !== "function") return false;

  const { data: liga, error: ligaErr } = await supabase
    .from("ligas")
    .select("id, nombre, modalidad, organizador_id")
    .eq("id", cleanLigaId)
    .maybeSingle();
  if (ligaErr) throw new Error(ligaErr.message);

  const effectiveOrgId = liga?.organizador_id
    ? String(liga.organizador_id)
    : cleanOrgId;
  const modalidad = liga?.modalidad ? String(liga.modalidad) : undefined;
  const ligaNombre = liga?.nombre ? String(liga.nombre) : "Liga";

  let jQuery = supabase
    .from("liga_jornadas")
    .select("id, numero, fecha")
    .eq("liga_id", cleanLigaId);
  if (opts?.jornadaId) {
    jQuery = jQuery.eq("id", opts.jornadaId);
  }
  const { data: jornadas, error: jErr } = await jQuery.order("numero", {
    ascending: true,
  });
  if (jErr) throw new Error(jErr.message);

  const jornadaMeta = new Map(
    (jornadas ?? []).map((j) => [
      String(j.id),
      {
        numero: Number(j.numero ?? 0),
        fecha: j.fecha ? String(j.fecha) : "",
      },
    ])
  );
  const jornadaIds = Array.from(jornadaMeta.keys());
  if (jornadaIds.length === 0) return false;

  const { data: partidos, error: pErr } = await supabase
    .from("liga_partidos")
    .select(
      "id, jornada_id, liga_id, pareja1_id, pareja2_id, ronda, cancha, estado, score_pareja1, score_pareja2, set_scores, created_at"
    )
    .in("jornada_id", jornadaIds)
    .eq("estado", "completed");
  if (pErr) throw new Error(pErr.message);

  const list = ((partidos ?? []) as LigaPartidoRatingRow[])
    .slice()
    .sort((a, b) => {
      const ja = jornadaMeta.get(String(a.jornada_id ?? ""));
      const jb = jornadaMeta.get(String(b.jornada_id ?? ""));
      const fa = ja?.fecha || "";
      const fb = jb?.fecha || "";
      if (fa !== fb) {
        if (!fa) return 1;
        if (!fb) return -1;
        return fa.localeCompare(fb);
      }
      const na = (ja?.numero ?? 0) - (jb?.numero ?? 0);
      if (na !== 0) return na;
      const ra = Number(a.ronda ?? 0) - Number(b.ronda ?? 0);
      if (ra !== 0) return ra;
      const ca = Number(a.cancha ?? 0) - Number(b.cancha ?? 0);
      if (ca !== 0) return ca;
      return String(a.id).localeCompare(String(b.id));
    });

  if (list.length === 0) return false;

  const signature = list
    .map(
      (p) =>
        `${p.id}:${p.score_pareja1 ?? ""}-${p.score_pareja2 ?? ""}:${JSON.stringify(p.set_scores ?? null)}`
    )
    .join("|");
  const cacheKey = `${cleanLigaId}:${opts?.jornadaId ?? "all"}:${effectiveOrgId}`;
  if (!opts?.force && ligaRatingSyncedSignature.get(cacheKey) === signature) {
    return false;
  }

  let appliedCount = 0;
  try {
    for (const partido of list) {
      const jm = jornadaMeta.get(String(partido.jornada_id ?? ""));
      const applied = await aplicarRatingLigaPartidoRow(partido, effectiveOrgId, {
        modalidad,
        ligaNombre,
        jornadaNumero: jm?.numero,
      });
      if (applied) appliedCount += 1;
    }
    ligaRatingSyncedSignature.set(cacheKey, signature);
    return appliedCount > 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("no autorizado")) {
      ligaRatingSyncedSignature.set(cacheKey, signature);
    }
    throw error;
  }
}

/**
 * Compatibilidad: delega al sincronizador unificado de Ligas.
 */
export async function aplicarRatingsPendientesLigaPlayoffs(
  ligaId: string,
  organizadorId: string
): Promise<void> {
  await aplicarRatingsPendientesLiga(ligaId, organizadorId);
}

/**
 * Compatibilidad: delega al sincronizador unificado de Ligas.
 */
export async function aplicarRatingsPendientesFlex(
  ligaId: string,
  organizadorId: string
): Promise<boolean> {
  return aplicarRatingsPendientesLiga(ligaId, organizadorId);
}

export async function aplicarRatingAmericanoPartido(
  organizadorId: string,
  match: {
    id: string;
    scoreA?: number;
    scoreB?: number;
    teamA: [{ id: string; name: string }, { id: string; name: string }];
    teamB: [{ id: string; name: string }, { id: string; name: string }];
  }
): Promise<void> {
  const scoreA = match.scoreA;
  const scoreB = match.scoreB;
  if (
    scoreA == null ||
    scoreB == null ||
    !Number.isFinite(scoreA) ||
    !Number.isFinite(scoreB) ||
    scoreA === scoreB
  ) {
    return;
  }

  const [a1Op, a2Op, b1Op, b2Op] = await Promise.all([
    resolveJugadorIdForParticipacion({
      organizadorId,
      legacyPlayerId: isValidUuid(match.teamA[0].id)
        ? match.teamA[0].id
        : undefined,
      nombre: match.teamA[0].name,
      tipoEvento: "americano",
    }),
    resolveJugadorIdForParticipacion({
      organizadorId,
      legacyPlayerId: isValidUuid(match.teamA[1].id)
        ? match.teamA[1].id
        : undefined,
      nombre: match.teamA[1].name,
      tipoEvento: "americano",
    }),
    resolveJugadorIdForParticipacion({
      organizadorId,
      legacyPlayerId: isValidUuid(match.teamB[0].id)
        ? match.teamB[0].id
        : undefined,
      nombre: match.teamB[0].name,
      tipoEvento: "americano",
    }),
    resolveJugadorIdForParticipacion({
      organizadorId,
      legacyPlayerId: isValidUuid(match.teamB[1].id)
        ? match.teamB[1].id
        : undefined,
      nombre: match.teamB[1].name,
      tipoEvento: "americano",
    }),
  ]);
  if (!a1Op || !a2Op || !b1Op || !b2Op) return;

  const [a1, a2, b1, b2] = await Promise.all([
    resolveJugadorIdForRating(organizadorId, a1Op),
    resolveJugadorIdForRating(organizadorId, a2Op),
    resolveJugadorIdForRating(organizadorId, b1Op),
    resolveJugadorIdForRating(organizadorId, b2Op),
  ]);

  const partidoRef = `americano:${match.id}`;
  await reconcileRatingPartidoRef(partidoRef, [a1, a2, b1, b2]);

  aplicarRatingPartidoSafe({
    j1: a1,
    j2: a2,
    j3: b1,
    j4: b2,
    ganador: scoreA > scoreB ? "a" : "b",
    modoJuego: "americano",
    partidoRef: `americano:${match.id}`,
    descripcion: "Americano",
  });
}

/**
 * Aplica rating a todos los partidos finalizados de una reta (idempotente).
 *
 * Perf batch-1 (2026-08-08): el `for` secuencial se conserva TAL CUAL --
 * cada `aplicarRatingPartido` RPC lee y escribe el rating vigente de 4
 * jugadores, y en round robin un jugador juega varios partidos dentro del
 * mismo cierre, así que el partido N puede depender del rating recién
 * actualizado por el partido N-1. Paralelizar esas llamadas cambiaría el
 * resultado y está explícitamente prohibido. Lo único que cambia es que
 * ahora se le pasa `identityCache` (mismo caché del cierre) a la resolución
 * de identidad de cada pareja -- esa parte no tiene relación con el cálculo
 * de rating, es pura resolución de "quién es este jugador", y por eso es
 * segura de cachear/paralelizar sin alterar el resultado ni el orden.
 */
export async function aplicarRatingRetaFinishedMatches(params: {
  organizadorId: string;
  pairs: Pair[];
  matches: Match[];
  gamesByMatchId: Map<string, Game[]>;
  descripcion?: string;
  identityCache?: CloseIdentityCache;
}): Promise<number> {
  const { organizadorId, pairs, matches, gamesByMatchId, descripcion, identityCache } =
    params;
  const pairById = new Map(pairs.map((p) => [p.id, p]));
  const finished = matches.filter(m => m.status === "finished");
  const ratingHistory = identityCache?.retaRoster
    ? await readRetaRatingIds(finished).catch(() => undefined)
    : undefined;
  let applied = 0;
  // El rating de un partido depende del anterior. Solo se agrupan lecturas.
  for (const match of finished) {
    const pair1 = pairById.get(match.pair1_id);
    const pair2 = pairById.get(match.pair2_id);
    if (!pair1 || !pair2) continue;

    const games = gamesByMatchId.get(match.id) ?? [];
    const { score1, score2 } = getMatchScoresForStandings(match, games);
    if (score1 === score2) continue;

    try {
      await aplicarRatingDesdePairs(
        organizadorId,
        pair1,
        pair2,
        score1 > score2 ? "a" : "b",
        {
          modoJuego: "reta_rr",
          partidoRef: `reta:${match.id}`,
          descripcion: descripcion ?? "Reta Round Robin",
          identityCache,
          ratingHistory,
        }
      );
      applied += 1;
    } catch (e) {
      if (identityCache?.retaRoster) throw e;
      console.warn("[rating] reta partido", match.id, e);
    }
  }

  return applied;
}
