import { supabase } from "../lib/supabaseClient";
import {
  FLEX_DEFAULT_CATEGORIA,
  FLEX_DEFAULT_INSCRIPCION_MXN,
  FLEX_DEFAULT_JORNADA_MXN,
  FLEX_DEFAULT_JORNADAS,
  FLEX_MAX_SEASON_JORNADAS,
  FLEX_MIN_SEASON_JORNADAS,
  FLEX_DEFAULT_PREMIO_CAMPEON,
  FLEX_DEFAULT_PREMIO_SUBCAMPEON,
  FLEX_DEFAULT_PREMIO_TERCER,
  FLEX_DEFAULT_REST_MINUTES,
  FLEX_DEFAULT_ROUND_MINUTES,
  FLEX_DEFAULT_ROUNDS,
} from "../lib/liga/flex/constants";
import {
  assertFlexFinalJornada,
  clampFlexSeasonJornadas,
  resizeFlexSeason,
} from "../lib/liga/flex/season";
import type { FlexSchedule, FlexScheduleQuality } from "../lib/liga/flex/schedule";
import { assertLigaJugadoresDelOrganizador } from "../lib/rivieraJugadores/playerPoolSync";

export type FlexLeagueCreateOptions = {
  jornadas?: number;
  categoria?: string;
  horario?: string;
  inscripcionTemporadaMxn?: number | null;
  participacionJornadaMxn?: number | null;
  premioCampeon?: string;
  premioSubcampeon?: string;
  premioTercer?: string;
  canchas?: number;
};

export type FlexConfigRow = {
  ligaId: string;
  jornadasPlaneadas: number;
  jugadoresMin: number;
  jugadoresMax: number;
  rondasSugeridas: number;
  duracionRondaMin: number;
  descansoMin: number;
  categoria: string | null;
  horarioSugerido: string | null;
  inscripcionTemporadaMxn: number | null;
  participacionJornadaMxn: number | null;
  premioCampeon: string | null;
  premioSubcampeon: string | null;
  premioTercer: string | null;
  jornadaFinalId: string | null;
  cerradoAt: string | null;
};

export type FlexJornadaRow = {
  jornadaId: string;
  ligaId: string;
  canchas: number;
  rondas: number;
  duracionRondaMin: number;
  descansoMin: number;
  horaInicio: string | null;
  horaFin: string | null;
  seed: number | null;
  programacionEstado: "vacia" | "borrador" | "confirmada";
  advertencia: string | null;
  esFinal: boolean;
  calidad: FlexScheduleQuality | null;
  /** Cupo propio de la jornada; null = usa `config.jugadoresMax`. */
  cupoMax?: number | null;
  /** MXN por jugador. Null hereda el precio base de liga y cero es gratis. */
  costoMxn?: number | null;
};

export type FlexPosicionRow = {
  jornadaId: string;
  jugadorId: string;
  posicion: number;
  puntos: number;
  partidos: number;
  gamesFavor: number;
  gamesContra: number;
};

export type FlexHonorRow = {
  campeonId: string;
  subcampeonId: string;
  tercerId: string | null;
  jornadaFinalId: string;
};

export type FlexBundle = {
  config: FlexConfigRow;
  jornadas: FlexJornadaRow[];
  participantes: Record<string, string[]>;
  reservas?: Record<string, string[]>;
  posiciones: FlexPosicionRow[];
  honores: FlexHonorRow | null;
};

async function requireUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("Inicia sesión para continuar.");
  return data.user.id;
}

function rpcError(data: { ok?: boolean; error?: string } | null, fallback: string): void {
  if (!data?.ok) throw new Error(data?.error || fallback);
}

export async function bootstrapFlexLeague(
  ligaId: string,
  options?: FlexLeagueCreateOptions
): Promise<void> {
  await requireUserId();
  const jornadas = clampFlexSeasonJornadas(
    options?.jornadas ?? FLEX_DEFAULT_JORNADAS
  );
  const { data: config, error: cErr } = await supabase
    .from("liga_flex_config")
    .select("liga_id")
    .eq("liga_id", ligaId)
    .maybeSingle();
  if (cErr) throw new Error(cErr.message);
  if (!config) {
    const { error } = await supabase.from("liga_flex_config").insert({
      liga_id: ligaId,
      jornadas_planeadas: jornadas,
      categoria: options?.categoria?.trim() || FLEX_DEFAULT_CATEGORIA,
      horario_sugerido: options?.horario?.trim() || null,
      inscripcion_temporada_mxn: options?.inscripcionTemporadaMxn ?? FLEX_DEFAULT_INSCRIPCION_MXN,
      participacion_jornada_mxn: options?.participacionJornadaMxn ?? FLEX_DEFAULT_JORNADA_MXN,
      premio_campeon: options?.premioCampeon?.trim() || FLEX_DEFAULT_PREMIO_CAMPEON,
      premio_subcampeon: options?.premioSubcampeon?.trim() || FLEX_DEFAULT_PREMIO_SUBCAMPEON,
      premio_tercer: options?.premioTercer?.trim() || FLEX_DEFAULT_PREMIO_TERCER,
      rondas_sugeridas: FLEX_DEFAULT_ROUNDS,
      duracion_ronda_min: FLEX_DEFAULT_ROUND_MINUTES,
      descanso_min: FLEX_DEFAULT_REST_MINUTES,
    });
    if (error) throw new Error(error.message);
  }

  const { data: existing, error: jErr } = await supabase
    .from("liga_jornadas")
    .select("id, numero")
    .eq("liga_id", ligaId);
  if (jErr) throw new Error(jErr.message);
  const have = new Set((existing ?? []).map((row) => Number(row.numero)));
  const missing = Array.from({ length: jornadas }, (_, i) => i + 1).filter((n) => !have.has(n));
  if (missing.length > 0) {
    const { data: inserted, error } = await supabase
      .from("liga_jornadas")
      .insert(missing.map((numero) => ({ liga_id: ligaId, numero, estado: "upcoming" })))
      .select("id");
    if (error) throw new Error(error.message);
    if (inserted?.length) {
      const { error: fErr } = await supabase.from("liga_jornada_flex").insert(
        inserted.map((row) => ({
          jornada_id: row.id,
          liga_id: ligaId,
          canchas: options?.canchas ?? 3,
          rondas: FLEX_DEFAULT_ROUNDS,
          duracion_ronda_min: FLEX_DEFAULT_ROUND_MINUTES,
          descanso_min: FLEX_DEFAULT_REST_MINUTES,
        }))
      );
      if (fErr) throw new Error(fErr.message);
    }
  }
}

const MISSING_COLUMN = "42703";

/** Durante el despliegue, conservar el cupo aunque todavía falte la columna de costo. */
async function loadFlexJornadaRows(ids: string[], withCupo: string, base: string) {
  const current = await supabase.from("liga_jornada_flex").select(`${withCupo},costo_mxn`).in("jornada_id", ids);
  if (current.error?.code !== MISSING_COLUMN) return current;
  const res = await supabase.from("liga_jornada_flex").select(withCupo).in("jornada_id", ids);
  if (res.error?.code !== MISSING_COLUMN) return res;
  return supabase.from("liga_jornada_flex").select(base).in("jornada_id", ids);
}

export async function loadFlexLeague(ligaId: string): Promise<FlexBundle> {
  const flexConfigCols =
    "liga_id,jornadas_planeadas,jugadores_min,jugadores_max,rondas_sugeridas,duracion_ronda_min,descanso_min,categoria,horario_sugerido,inscripcion_temporada_mxn,participacion_jornada_mxn,premio_campeon,premio_subcampeon,premio_tercer,jornada_final_id,cerrado_at";
  const flexJornadaCols =
    "jornada_id,liga_id,canchas,rondas,duracion_ronda_min,descanso_min,hora_inicio,hora_fin,seed,programacion_estado,advertencia,es_final,calidad";
  const flexJornadaColsConCupo = `${flexJornadaCols},cupo_max`;
  const flexPosCols =
    "jornada_id,jugador_id,posicion,puntos,partidos,games_favor,games_contra";
  const flexHonoresCols =
    "campeon_id,subcampeon_id,tercer_id,jornada_final_id";

  const [{ data: config, error: cErr }, { data: jornadas, error: jErr }, { data: honores, error: hErr }] =
    await Promise.all([
      supabase.from("liga_flex_config").select(flexConfigCols).eq("liga_id", ligaId).maybeSingle(),
      supabase.from("liga_jornadas").select("id").eq("liga_id", ligaId),
      supabase.from("liga_flex_honores").select(flexHonoresCols).eq("liga_id", ligaId).maybeSingle(),
    ]);
  if (cErr) throw new Error(cErr.message);
  if (jErr) throw new Error(jErr.message);
  if (hErr) throw new Error(hErr.message);
  if (!config) throw new Error("Esta liga todavía no tiene configuración Flex.");

  const ids = (jornadas ?? []).map((row) => String(row.id));
  const [flexRes, partRes, resRes, posRes] = await Promise.all([
    ids.length
      ? loadFlexJornadaRows(ids, flexJornadaColsConCupo, flexJornadaCols)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? supabase
          .from("liga_jornada_participantes")
          .select("jornada_id, jugador_id")
          .in("jornada_id", ids)
          .order("created_at", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? supabase
          .from("liga_flex_reservas")
          .select("jornada_id, jugador_id")
          .in("jornada_id", ids)
          .order("created_at", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? supabase.from("liga_flex_posiciones").select(flexPosCols).in("jornada_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (flexRes.error) throw new Error(flexRes.error.message);
  if (partRes.error) throw new Error(partRes.error.message);
  if (resRes.error && !resRes.error.message.includes("liga_flex_reservas")) {
    throw new Error(resRes.error.message);
  }
  if (posRes.error) throw new Error(posRes.error.message);

  const participantes: Record<string, string[]> = {};
  for (const row of partRes.data ?? []) {
    const key = String(row.jornada_id);
    participantes[key] = [...(participantes[key] ?? []), String(row.jugador_id)];
  }

  const reservas: Record<string, string[]> = {};
  for (const row of resRes.data ?? []) {
    const key = String(row.jornada_id);
    reservas[key] = [...(reservas[key] ?? []), String(row.jugador_id)];
  }

  return {
    config: mapConfig(config as Record<string, unknown>),
    jornadas: ((flexRes.data ?? []) as unknown as Record<string, unknown>[]).map(mapJornada),
    participantes,
    reservas,
    posiciones: (posRes.data ?? []).map((row) => ({
      jornadaId: String(row.jornada_id),
      jugadorId: String(row.jugador_id),
      posicion: Number(row.posicion),
      puntos: Number(row.puntos),
      partidos: Number(row.partidos),
      gamesFavor: Number(row.games_favor),
      gamesContra: Number(row.games_contra),
    })),
    honores: honores
      ? {
          campeonId: String(honores.campeon_id),
          subcampeonId: String(honores.subcampeon_id),
          tercerId: honores.tercer_id ? String(honores.tercer_id) : null,
          jornadaFinalId: String(honores.jornada_final_id),
        }
      : null,
  };
}

/** Solo datos descriptivos. La fecha de inicio no reprograma jornadas. */
export async function updateFlexLeagueDetails(
  ligaId: string,
  patch: { nombre?: string; fecha_inicio?: string | null }
): Promise<{ nombre: string; fecha_inicio: string | null }> {
  const owner = await requireUserId();
  const row: { nombre?: string; fecha_inicio?: string | null } = {};
  if (patch.nombre !== undefined) {
    row.nombre = patch.nombre.trim();
    if (!row.nombre) throw new Error("El nombre es obligatorio.");
  }
  if (patch.fecha_inicio !== undefined) row.fecha_inicio = patch.fecha_inicio;
  const { data, error } = await supabase
    .from("ligas")
    .update(row)
    .eq("id", ligaId)
    .eq("modalidad", "flex_league")
    .eq("organizador_id", owner)
    .select("nombre,fecha_inicio")
    .single();
  if (error || !data) throw new Error("No se pudo guardar la ficha de la liga.");
  return { nombre: data.nombre, fecha_inicio: data.fecha_inicio };
}

export async function updateFlexSeasonConfig(
  ligaId: string,
  patch: Partial<Pick<FlexConfigRow, "categoria" | "horarioSugerido" | "inscripcionTemporadaMxn" | "participacionJornadaMxn" | "premioCampeon" | "premioSubcampeon" | "premioTercer" | "jornadasPlaneadas">>
): Promise<void> {
  await requireUserId();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.categoria !== undefined) row.categoria = patch.categoria;
  if (patch.horarioSugerido !== undefined) row.horario_sugerido = patch.horarioSugerido;
  if (patch.inscripcionTemporadaMxn !== undefined) row.inscripcion_temporada_mxn = patch.inscripcionTemporadaMxn;
  if (patch.participacionJornadaMxn !== undefined) row.participacion_jornada_mxn = patch.participacionJornadaMxn;
  if (patch.premioCampeon !== undefined) row.premio_campeon = patch.premioCampeon;
  if (patch.premioSubcampeon !== undefined) row.premio_subcampeon = patch.premioSubcampeon;
  if (patch.premioTercer !== undefined) row.premio_tercer = patch.premioTercer;
  if (patch.jornadasPlaneadas !== undefined) {
    const next = Math.floor(patch.jornadasPlaneadas);
    if (
      !Number.isInteger(next) ||
      next < FLEX_MIN_SEASON_JORNADAS ||
      next > FLEX_MAX_SEASON_JORNADAS
    ) {
      throw new Error(
        `La temporada puede tener entre ${FLEX_MIN_SEASON_JORNADAS} y ${FLEX_MAX_SEASON_JORNADAS} jornadas.`
      );
    }
    row.jornadas_planeadas = next;
  }
  const query = supabase.from("liga_flex_config").update(row).eq("liga_id", ligaId);
  // Si RLS no permite la edición, una actualización de cero filas no es éxito.
  const { error } = patch.categoria !== undefined
    ? await query.select("liga_id").single()
    : await query;
  if (error) throw new Error(error.message);
}

export async function updateFlexConvocatoriaCupo(
  jornadaId: string,
  jugadores: number
): Promise<void> {
  await requireUserId();
  const next = Math.floor(jugadores);
  if (!Number.isInteger(next) || next < 4 || next > 16) {
    throw new Error("El cupo de la convocatoria debe ser un número entre 4 y 16.");
  }
  const { data, error } = await supabase
    .from("liga_jornada_flex")
    .update({ cupo_max: next })
    .eq("jornada_id", jornadaId)
    .select("jornada_id");
  if (error?.code === MISSING_COLUMN) {
    throw new Error(
      "Falta aplicar la migración 0200 para guardar el cupo por jornada. No se modificó ninguna jornada."
    );
  }
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("No se encontró la jornada para guardar el cupo.");
}

export async function resizeFlexCalendar(input: {
  ligaId: string;
  jornadas: Array<{ id: string; numero: number; hasOfficialResults: boolean }>;
  targetCount: number;
  canchas: number;
}): Promise<void> {
  await requireUserId();
  const plan = resizeFlexSeason({
    jornadas: input.jornadas.map((j) => ({
      numero: j.numero,
      hasOfficialResults: j.hasOfficialResults,
    })),
    targetCount: input.targetCount,
  });
  if (!plan.ok) throw new Error(plan.error);
  if (plan.removeNumeros.length > 0) {
    const ids = input.jornadas
      .filter((j) => plan.removeNumeros.includes(j.numero))
      .map((j) => j.id);
    const { error } = await supabase.from("liga_jornadas").delete().in("id", ids);
    if (error) throw new Error(error.message);
  }
  if (plan.addNumeros.length > 0) {
    const { data, error } = await supabase
      .from("liga_jornadas")
      .insert(
        plan.addNumeros.map((numero) => ({
          liga_id: input.ligaId,
          numero,
          estado: "upcoming",
        }))
      )
      .select("id");
    if (error) throw new Error(error.message);
    const { error: fErr } = await supabase.from("liga_jornada_flex").insert(
      (data ?? []).map((row) => ({
        jornada_id: row.id,
        liga_id: input.ligaId,
        canchas: input.canchas,
        rondas: FLEX_DEFAULT_ROUNDS,
        duracion_ronda_min: FLEX_DEFAULT_ROUND_MINUTES,
        descanso_min: FLEX_DEFAULT_REST_MINUTES,
      }))
    );
    if (fErr) throw new Error(fErr.message);
  }
  await updateFlexSeasonConfig(input.ligaId, { jornadasPlaneadas: input.targetCount });
}

export async function saveFlexJornadaSetup(
  jornadaId: string,
  patch: {
    fecha: string | null;
    canchas: number;
    rondas: number;
    duracionRondaMin: number;
    descansoMin: number;
    horaInicio: string | null;
    horaFin: string | null;
    /** Omitir al editar solo el horario. Null para heredar la tarifa de liga, 0 para gratis. */
    costoMxn?: number | null;
  }
): Promise<void> {
  await requireUserId();
  const horario = {
    p_jornada_id: jornadaId,
    p_fecha: patch.fecha,
    p_inicio: patch.horaInicio,
    p_fin: patch.horaFin,
    p_canchas: patch.canchas,
    p_rondas: patch.rondas,
    p_duracion: patch.duracionRondaMin,
    p_descanso: patch.descansoMin,
  };
  const { data, error } = patch.costoMxn === undefined
    ? await supabase.rpc("flex_programar_jornada", horario)
    : await supabase.rpc("flex_programar_jornada_con_costo", {
        ...horario, p_costo_mxn: patch.costoMxn,
      });
  if (error?.code === "PGRST202" && patch.costoMxn !== undefined) {
    throw new Error("El servidor aún no permite guardar el costo de esta jornada.");
  }
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo programar la jornada.");
}

export async function setFlexParticipantes(jornadaId: string, jugadorIds: string[]): Promise<void> {
  const uid = await requireUserId();
  if (jugadorIds.length > 0) {
    await assertLigaJugadoresDelOrganizador(uid, jugadorIds);
  }
  const { data, error } = await supabase.rpc("flex_set_participantes", {
    p_jornada_id: jornadaId,
    p_jugadores: jugadorIds,
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo guardar la lista de la jornada.");
}

export async function removeFlexReserva(jornadaId: string, jugadorId: string): Promise<void> {
  await requireUserId();
  const { error } = await supabase
    .from("liga_flex_reservas")
    .delete()
    .eq("jornada_id", jornadaId)
    .eq("jugador_id", jugadorId);
  if (error) throw new Error(error.message);
}

export function computeAutoPromotedParticipantes(input: {
  participantes: readonly string[];
  reservas: readonly string[];
  cupoMax: number;
}): {
  nextParticipantes: string[];
  promotedIds: string[];
  remainingReservas: string[];
} {
  const nextParticipantes = Array.from(new Set(input.participantes));
  const cupo = Number.isInteger(input.cupoMax) && input.cupoMax > 0 ? input.cupoMax : 16;
  const queue = input.reservas.filter((id) => !nextParticipantes.includes(id));
  const promotedIds: string[] = [];

  while (nextParticipantes.length < cupo && queue.length > 0) {
    const nextId = queue.shift();
    if (!nextId) break;
    nextParticipantes.push(nextId);
    promotedIds.push(nextId);
  }

  return {
    nextParticipantes,
    promotedIds,
    remainingReservas: queue,
  };
}

export async function removeFlexParticipanteAndPromote(input: {
  jornadaId: string;
  jugadorId: string;
  currentParticipantes: readonly string[];
  currentReservas: readonly string[];
  cupoMax: number;
}): Promise<{ nextParticipantes: string[]; promotedIds: string[] }> {
  const withoutRemoved = input.currentParticipantes.filter(
    (id) => id !== input.jugadorId
  );
  const { nextParticipantes, promotedIds } = computeAutoPromotedParticipantes({
    participantes: withoutRemoved,
    reservas: input.currentReservas,
    cupoMax: input.cupoMax,
  });

  await setFlexParticipantes(input.jornadaId, nextParticipantes);
  for (const promotedId of promotedIds) {
    await removeFlexReserva(input.jornadaId, promotedId);
  }
  return { nextParticipantes, promotedIds };
}

export async function promoteWaitingFlexReservas(input: {
  jornadaId: string;
  currentParticipantes: readonly string[];
  currentReservas: readonly string[];
  cupoMax: number;
}): Promise<string[]> {
  const { nextParticipantes, promotedIds } = computeAutoPromotedParticipantes({
    participantes: input.currentParticipantes,
    reservas: input.currentReservas,
    cupoMax: input.cupoMax,
  });
  if (promotedIds.length === 0) return [];
  await setFlexParticipantes(input.jornadaId, nextParticipantes);
  for (const promotedId of promotedIds) {
    await removeFlexReserva(input.jornadaId, promotedId);
  }
  return promotedIds;
}

export async function promoteFlexReserva(
  jornadaId: string,
  jugadorId: string,
  currentParticipantes: string[]
): Promise<void> {
  const next = currentParticipantes.includes(jugadorId)
    ? currentParticipantes
    : [...currentParticipantes, jugadorId];
  await setFlexParticipantes(jornadaId, next);
  await removeFlexReserva(jornadaId, jugadorId);
}

export async function loadFlexConfirmedRounds(jornadaId: string): Promise<number[]> {
  const { data, error } = await supabase
    .from("liga_flex_auditoria")
    .select("detalle")
    .eq("jornada_id", jornadaId)
    .eq("accion", "confirmar_ronda");
  if (error) throw new Error(error.message);
  const rounds = new Set<number>();
  for (const row of data ?? []) {
    const detalle = row.detalle as { ronda?: number } | null;
    const ronda = Number(detalle?.ronda);
    if (Number.isInteger(ronda)) rounds.add(ronda);
  }
  return Array.from(rounds).sort((a, b) => a - b);
}

export async function saveFlexRound(input: {
  jornadaId: string;
  round: number;
  schedule: FlexSchedule;
}): Promise<void> {
  await requireUserId();
  const partidos = input.schedule.rounds
    .filter((item) => item.round === input.round)
    .flatMap((item) =>
      item.matches.map((match) => ({
        ronda: match.round,
        cancha: match.court,
        a1: match.pairA[0],
        a2: match.pairA[1],
        b1: match.pairB[0],
        b2: match.pairB[1],
      }))
    );
  const { data, error } = await supabase.rpc("flex_guardar_ronda", {
    p_jornada_id: input.jornadaId,
    p_ronda: input.round,
    p_seed: input.schedule.seed,
    p_partidos: partidos,
    p_calidad: input.schedule.quality,
    p_advertencia: input.schedule.quality.limitations.join(" "),
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo guardar la ronda.");
}

export async function confirmFlexRound(
  jornadaId: string,
  round: number
): Promise<FlexServerResult> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_confirmar_ronda", {
    p_jornada_id: jornadaId,
    p_ronda: round,
  });
  if (error) throw new Error(error.message);
  const body = (data ?? {}) as {
    ok?: boolean;
    error?: string;
    needs_resolution?: boolean;
    ties?: string[][];
    closed?: boolean;
    season_needs_resolution?: boolean;
    season_error?: string;
    tied?: string[];
    season_closed?: boolean;
  };
  if (body.ok === false && !body.needs_resolution) {
    throw new Error(body.error || "No se pudo confirmar la ronda.");
  }
  await syncFlexJornadaRatings(jornadaId);
  return {
    needsResolution: Boolean(body.needs_resolution),
    error: body.season_error || body.error,
    ties: body.ties,
    tied: body.tied,
    closed: Boolean(body.closed),
    seasonNeedsResolution: Boolean(body.season_needs_resolution),
    seasonClosed: Boolean(body.season_closed),
  };
}

export async function adjustFlexRounds(jornadaId: string, rounds: number): Promise<number> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_ajustar_rondas", {
    p_jornada_id: jornadaId,
    p_rondas: rounds,
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo cambiar el número de rondas.");
  return Number((data as { partidos_retirados?: number }).partidos_retirados ?? 0);
}

export async function resetFlexJornada(jornadaId: string, motivo: string): Promise<void> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_reiniciar_jornada", {
    p_jornada_id: jornadaId,
    p_motivo: motivo,
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo reiniciar la jornada.");
}

export async function confirmFlexSchedule(input: {
  jornadaId: string;
  schedule: FlexSchedule;
}): Promise<void> {
  await requireUserId();
  const partidos = input.schedule.rounds.flatMap((round) =>
    round.matches.map((match) => ({
      ronda: match.round,
      cancha: match.court,
      a1: match.pairA[0],
      a2: match.pairA[1],
      b1: match.pairB[0],
      b2: match.pairB[1],
    }))
  );
  const { data, error } = await supabase.rpc("flex_guardar_programacion", {
    p_jornada_id: input.jornadaId,
    p_seed: input.schedule.seed,
    p_partidos: partidos,
    p_calidad: input.schedule.quality,
    p_advertencia: input.schedule.quality.limitations.join(" "),
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo confirmar la jornada.");
}

export async function startFlexJornada(jornadaId: string, ligaId: string): Promise<void> {
  await requireUserId();
  const { error } = await supabase
    .from("liga_jornadas")
    .update({ estado: "in_progress" })
    .eq("id", jornadaId)
    .eq("estado", "upcoming");
  if (error) throw new Error(error.message);
  const { error: ligaError } = await supabase
    .from("ligas")
    .update({ estado: "in_progress" })
    .eq("id", ligaId)
    .eq("estado", "upcoming");
  if (ligaError) throw new Error(ligaError.message);
}

export async function saveFlexMatchScore(
  partidoId: string,
  scoreA: number,
  scoreB: number
): Promise<void> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_guardar_marcador", {
    p_partido_id: partidoId,
    p_score_a: scoreA,
    p_score_b: scoreB,
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo guardar el marcador.");
  await syncFlexMatchRating(partidoId);
}

export type FlexServerResult = {
  needsResolution?: boolean;
  error?: string;
  ties?: string[][];
  tied?: string[];
  closed?: boolean;
  seasonNeedsResolution?: boolean;
  seasonClosed?: boolean;
};

export async function applyFlexJornada(input: {
  jornadaId: string;
  orden?: string[];
  nota?: string;
}): Promise<FlexServerResult> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_aplicar_jornada", {
    p_jornada_id: input.jornadaId,
    p_filas: (input.orden ?? []).map((jugadorId) => ({ jugador_id: jugadorId })),
    p_nota: input.nota ?? null,
  });
  if (error) throw new Error(error.message);
  const body = (data ?? {}) as {
    ok?: boolean;
    error?: string;
    needs_resolution?: boolean;
    ties?: string[][];
    season_needs_resolution?: boolean;
    season_closed?: boolean;
    tied?: string[];
    season_error?: string;
  };
  if (body.needs_resolution) {
    await syncFlexJornadaRatings(input.jornadaId);
    return { needsResolution: true, error: body.error, ties: body.ties };
  }
  if (!body.ok) throw new Error(body.error || "No se pudieron asignar los puntos.");
  await syncFlexJornadaRatings(input.jornadaId);
  return {
    seasonNeedsResolution: Boolean(body.season_needs_resolution),
    seasonClosed: Boolean(body.season_closed),
    tied: body.tied,
    error: body.season_error,
  };
}

async function submitFlexCorrection(
  rpc: "flex_corregir_marcador" | "flex_corregir_jornada",
  params: Record<string, unknown>
) {
  await requireUserId();
  const networkMessage =
    "No se pudo confirmar la corrección. Comprueba tu conexión y verifica el marcador antes de reintentar.";
  const { data, error } = await Promise.resolve(supabase.rpc(rpc, params)).catch(() => {
    throw new Error(networkMessage);
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883" || /schema cache/i.test(error.message)) {
      throw new Error("La corrección de resultados aún no está disponible en el servidor. Avisa al administrador.");
    }
    if (error.code === "42501") throw new Error("Sin permiso para corregir este marcador.");
    if (!error.code || /fetch|network|timeout/i.test(error.message)) throw new Error(networkMessage);
    throw new Error("El servidor no pudo guardar la corrección. Inténtalo de nuevo.");
  }
  return (data ?? {}) as {
    ok?: boolean;
    unchanged?: boolean;
    error?: string;
    needs_resolution?: boolean;
    ties?: string[][];
  };
}

export async function correctFlexJornada(input: {
  jornadaId: string;
  marcadores: Array<{ partidoId: string; scoreA: number; scoreB: number }>;
  motivo: string;
  orden?: string[];
}): Promise<FlexServerResult> {
  const body = await submitFlexCorrection("flex_corregir_jornada", {
    p_jornada_id: input.jornadaId,
    p_marcadores: input.marcadores.map((row) => ({
      partido_id: row.partidoId,
      score_a: row.scoreA,
      score_b: row.scoreB,
    })),
    p_motivo: input.motivo.trim(),
    p_orden: input.orden ?? null,
  });
  if (body.needs_resolution) {
    return { needsResolution: true, error: body.error, ties: body.ties };
  }
  if (!body.ok) throw new Error(body.error || "No se pudo corregir la jornada.");
  if (!body.unchanged) await syncFlexJornadaRatings(input.jornadaId);
  return {};
}

/**
 * Corrige un partido ya confirmado (ronda confirmada o jornada finalizada).
 * El servidor valida permisos, exige motivo, recalcula posiciones y puntos
 * sustituyendo los anteriores y registra la auditoría en una sola transacción.
 */
export async function correctFlexMatch(input: {
  partidoId: string;
  scoreA: number;
  scoreB: number;
  motivo: string;
  orden?: string[];
}): Promise<FlexServerResult> {
  const body = await submitFlexCorrection("flex_corregir_marcador", {
    p_partido_id: input.partidoId,
    p_score_a: input.scoreA,
    p_score_b: input.scoreB,
    p_motivo: input.motivo.trim(),
    p_orden: input.orden && input.orden.length > 0 ? input.orden : null,
  });
  if (body.needs_resolution) {
    return { needsResolution: true, error: body.error, ties: body.ties };
  }
  if (!body.ok) throw new Error(body.error || "No se pudo corregir el marcador.");
  if (!body.unchanged) await syncFlexMatchRating(input.partidoId);
  return {};
}

async function resolveFlexLigaContextByJornada(
  jornadaId: string
): Promise<{ ligaId: string; organizadorId: string } | null> {
  if (typeof supabase.from !== "function") return null;
  const { data: jornada, error: jornadaError } = await supabase
    .from("liga_jornadas")
    .select("liga_id")
    .eq("id", jornadaId)
    .maybeSingle();
  if (jornadaError || !jornada?.liga_id) return null;
  const ligaId = String(jornada.liga_id);
  const { data: liga, error: ligaError } = await supabase
    .from("ligas")
    .select("organizador_id, modalidad")
    .eq("id", ligaId)
    .maybeSingle();
  if (ligaError || !liga?.organizador_id || liga.modalidad !== "flex_league") {
    return null;
  }
  return { ligaId, organizadorId: String(liga.organizador_id) };
}

async function syncFlexMatchRating(partidoId: string): Promise<void> {
  try {
    if (typeof supabase.from !== "function") return;
    const { data: partido, error: partidoError } = await supabase
      .from("liga_partidos")
      .select("jornada_id")
      .eq("id", partidoId)
      .maybeSingle();
    if (partidoError || !partido?.jornada_id) return;
    const ctx = await resolveFlexLigaContextByJornada(String(partido.jornada_id));
    if (!ctx) return;
    const { aplicarRatingLigaPartido } = await import(
      "../lib/rivieraJugadores/aplicarRatingPartido"
    );
    await aplicarRatingLigaPartido(partidoId, ctx.organizadorId, {
      ligaId: ctx.ligaId,
    });
  } catch (error) {
    console.warn("[rating] flex:", error);
  }
}

async function syncFlexJornadaRatings(jornadaId: string): Promise<void> {
  try {
    const ctx = await resolveFlexLigaContextByJornada(jornadaId);
    if (!ctx) return;
    const { aplicarRatingsPendientesLiga } = await import(
      "../lib/rivieraJugadores/aplicarRatingPartido"
    );
    await aplicarRatingsPendientesLiga(ctx.ligaId, ctx.organizadorId, {
      jornadaId,
      force: true,
    });
  } catch (error) {
    console.warn("[rating] flex jornada:", error);
  }
}

export async function markFlexFinal(input: {
  ligaId: string;
  jornadaId: string;
  jornadas: Array<{ id: string; numero: number; hasData: boolean }>;
  numero: number;
}): Promise<void> {
  await requireUserId();
  const check = assertFlexFinalJornada({
    jornadas: input.jornadas,
    numero: input.numero,
  });
  if (!check.ok) throw new Error(check.error);
  const { error: clearErr } = await supabase
    .from("liga_jornada_flex")
    .update({ es_final: false, updated_at: new Date().toISOString() })
    .eq("liga_id", input.ligaId)
    .eq("es_final", true);
  if (clearErr) throw new Error(clearErr.message);
  const { error } = await supabase
    .from("liga_jornada_flex")
    .update({ es_final: true, updated_at: new Date().toISOString() })
    .eq("jornada_id", input.jornadaId);
  if (error) throw new Error(error.message);
  const { error: cfgErr } = await supabase
    .from("liga_flex_config")
    .update({ jornada_final_id: input.jornadaId, updated_at: new Date().toISOString() })
    .eq("liga_id", input.ligaId);
  if (cfgErr) throw new Error(cfgErr.message);
}

export async function closeFlexLeague(
  ligaId: string,
  orden?: string[]
): Promise<{ needsResolution?: boolean; error?: string; tied?: string[] }> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_cerrar_liga", {
    p_liga_id: ligaId,
    p_orden: orden ?? null,
  });
  if (error) throw new Error(error.message);
  const body = (data ?? {}) as {
    ok?: boolean;
    error?: string;
    needs_resolution?: boolean;
    tied?: string[];
  };
  if (body.needs_resolution) {
    return { needsResolution: true, error: body.error, tied: body.tied };
  }
  if (!body.ok) throw new Error(body.error || "No se pudo cerrar la liga.");
  return {};
}

export async function reopenFlexLeague(ligaId: string, motivo: string): Promise<void> {
  await requireUserId();
  const { data, error } = await supabase.rpc("flex_reabrir_liga", {
    p_liga_id: ligaId,
    p_motivo: motivo,
  });
  if (error) throw new Error(error.message);
  rpcError(data as { ok?: boolean; error?: string }, "No se pudo reabrir la liga.");
}

function mapConfig(row: Record<string, unknown>): FlexConfigRow {
  return {
    ligaId: String(row.liga_id),
    jornadasPlaneadas: Number(row.jornadas_planeadas),
    jugadoresMin: Number(row.jugadores_min),
    jugadoresMax: Number(row.jugadores_max),
    rondasSugeridas: Number(row.rondas_sugeridas),
    duracionRondaMin: Number(row.duracion_ronda_min),
    descansoMin: Number(row.descanso_min),
    categoria: (row.categoria as string | null) ?? null,
    horarioSugerido: (row.horario_sugerido as string | null) ?? null,
    inscripcionTemporadaMxn: row.inscripcion_temporada_mxn == null ? null : Number(row.inscripcion_temporada_mxn),
    participacionJornadaMxn: row.participacion_jornada_mxn == null ? null : Number(row.participacion_jornada_mxn),
    premioCampeon: (row.premio_campeon as string | null) ?? null,
    premioSubcampeon: (row.premio_subcampeon as string | null) ?? null,
    premioTercer: (row.premio_tercer as string | null) ?? null,
    jornadaFinalId: (row.jornada_final_id as string | null) ?? null,
    cerradoAt: (row.cerrado_at as string | null) ?? null,
  };
}

function mapJornada(row: Record<string, unknown>): FlexJornadaRow {
  const estado = String(row.programacion_estado ?? "vacia");
  return {
    jornadaId: String(row.jornada_id),
    ligaId: String(row.liga_id),
    canchas: Number(row.canchas),
    rondas: Number(row.rondas),
    duracionRondaMin: Number(row.duracion_ronda_min),
    descansoMin: Number(row.descanso_min),
    horaInicio: row.hora_inicio ? String(row.hora_inicio).slice(0, 5) : null,
    horaFin: row.hora_fin ? String(row.hora_fin).slice(0, 5) : null,
    seed: row.seed == null ? null : Number(row.seed),
    programacionEstado: estado === "confirmada" || estado === "borrador" ? estado : "vacia",
    advertencia: (row.advertencia as string | null) ?? null,
    esFinal: Boolean(row.es_final),
    calidad: (row.calidad as FlexScheduleQuality | null) ?? null,
    cupoMax: row.cupo_max == null ? null : Number(row.cupo_max),
    costoMxn: row.costo_mxn == null ? null : Number(row.costo_mxn),
  };
}
