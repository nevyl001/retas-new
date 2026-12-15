import { supabase } from "../lib/supabaseClient";
import { finalizeCareerEvent } from "../lib/rivieraJugadores/careerEventPipeline";
import type {
  CreateDuelo2v2DraftInput,
  CreateDuelo2v2Input,
  Duelo2v2,
  Duelo2v2Ganador,
  Duelo2v2SetDetalle,
  UpdateDuelo2v2DetailsInput,
  UpdateDuelo2v2ScoreInput,
} from "../lib/duelo2v2/types";
import { computeDueloScore } from "../lib/duelo2v2/scoring";
import { writeDueloLugarPrefs, readDueloLugarPrefs } from "../lib/duelo2v2/dueloLugarPrefs";

function isLugarColumnMissing(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return /lugar|mostrar_lugar/i.test(msg) && /does not exist|42703/i.test(msg);
}

function isCostoPremioColumnMissing(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return (
    /costo|mostrar_costo|premio|mostrar_premio/i.test(msg) &&
    /does not exist|42703/i.test(msg)
  );
}

function isCategoriaColumnMissing(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return /categoria/i.test(msg) && /does not exist|42703/i.test(msg);
}

async function requireUserId(): Promise<string> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    throw new Error("Debes iniciar sesión para gestionar duelos 2 vs 2.");
  }
  return user.id;
}

function isDuelosTableMissing(error: {
  code?: string;
  message?: string;
  status?: number;
} | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.status === 404 ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("duelos_2v2") ||
    msg.includes("could not find the table")
  );
}

function formatDueloDbError(
  error: { code?: string; message?: string; status?: number } | null
): string {
  if (isDuelosTableMissing(error)) {
    return "Falta la tabla duelos_2v2 en Supabase. Abre el SQL Editor del proyecto y ejecuta el archivo supabase/duelos-2v2.sql (una sola vez).";
  }
  return error?.message ?? "Error de base de datos";
}

function parseDetalleSets(raw: unknown): Duelo2v2SetDetalle[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const o = item as Record<string, unknown>;
      const a = Number(o.a);
      const b = Number(o.b);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return { a, b };
    })
    .filter((x): x is Duelo2v2SetDetalle => x !== null);
}

function mapDuelo(row: Record<string, unknown>): Duelo2v2 {
  return {
    id: String(row.id),
    organizador_id: String(row.organizador_id),
    nombre: String(row.nombre),
    descripcion: row.descripcion ? String(row.descripcion) : null,
    categoria: row.categoria != null ? String(row.categoria) : null,
    cancha: row.cancha != null ? String(row.cancha) : null,
    lugar: row.lugar != null ? String(row.lugar) : null,
    mostrar_lugar:
      row.mostrar_lugar == null ? true : Boolean(row.mostrar_lugar),
    costo: row.costo != null ? String(row.costo) : null,
    mostrar_costo: row.mostrar_costo === true,
    premio: row.premio != null ? String(row.premio) : null,
    mostrar_premio: row.mostrar_premio === true,
    programado_en: row.programado_en ? String(row.programado_en) : null,
    programado_hasta: row.programado_hasta ? String(row.programado_hasta) : null,
    estado: row.estado as Duelo2v2["estado"],
    pareja_a_j1_id: row.pareja_a_j1_id ? String(row.pareja_a_j1_id) : null,
    pareja_a_j2_id: row.pareja_a_j2_id ? String(row.pareja_a_j2_id) : null,
    pareja_a_j1_nombre: String(row.pareja_a_j1_nombre),
    pareja_a_j2_nombre: String(row.pareja_a_j2_nombre),
    pareja_b_j1_id: row.pareja_b_j1_id ? String(row.pareja_b_j1_id) : null,
    pareja_b_j2_id: row.pareja_b_j2_id ? String(row.pareja_b_j2_id) : null,
    pareja_b_j1_nombre: String(row.pareja_b_j1_nombre),
    pareja_b_j2_nombre: String(row.pareja_b_j2_nombre),
    sets_pareja_a: Number(row.sets_pareja_a ?? 0),
    sets_pareja_b: Number(row.sets_pareja_b ?? 0),
    detalle_sets: parseDetalleSets(row.detalle_sets),
    ganador: (row.ganador as Duelo2v2Ganador | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    finalizado_at: row.finalizado_at ? String(row.finalizado_at) : null,
    archived_at: row.archived_at ? String(row.archived_at) : null,
  };
}

function resolveGanadorFromDetalle(
  detalle: Duelo2v2SetDetalle[]
): {
  setsA: number;
  setsB: number;
  ganador: Duelo2v2Ganador | null;
} {
  const summary = computeDueloScore(detalle);
  return {
    setsA: summary.setsWonA,
    setsB: summary.setsWonB,
    ganador: summary.ganador,
  };
}

export async function getDuelos2v2(opts?: {
  includeArchived?: boolean;
}): Promise<Duelo2v2[]> {
  const uid = await requireUserId();
  const includeArchived = opts?.includeArchived === true;
  let query = supabase
    .from("duelos_2v2")
    .select("*")
    .eq("organizador_id", uid);

  if (!includeArchived) {
    query = query.is("archived_at", null);
  }

  let { data, error } = await query.order("created_at", { ascending: false });

  // Compat: columna archived_at aún no aplicada
  if (
    error &&
    /archived_at|column .* does not exist|42703/i.test(error.message ?? "")
  ) {
    const fallback = await supabase
      .from("duelos_2v2")
      .select("*")
      .eq("organizador_id", uid)
      .order("created_at", { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw new Error(formatDueloDbError(error));
  return (data ?? []).map((row) => mapDuelo(row as Record<string, unknown>));
}

export async function getDuelo2v2ById(id: string): Promise<Duelo2v2 | null> {
  const { data, error } = await supabase
    .from("duelos_2v2")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(formatDueloDbError(error));
  if (!data) return null;
  return mapDuelo(data as Record<string, unknown>);
}

export async function createDuelo2v2OpenDraft(
  input: CreateDuelo2v2DraftInput
): Promise<Duelo2v2> {
  const uid = await requireUserId();
  const nombre = input.nombre.trim();
  if (!nombre) {
    throw new Error("El nombre del encuentro es obligatorio.");
  }

  const insertBase = {
    organizador_id: uid,
    nombre,
    descripcion: input.descripcion?.trim() || null,
    cancha: input.cancha?.trim() || null,
    programado_en: input.programado_en ?? null,
    programado_hasta: input.programado_hasta ?? null,
    estado: "configuracion" as const,
    pareja_a_j1_id: null,
    pareja_a_j2_id: null,
    pareja_a_j1_nombre: "",
    pareja_a_j2_nombre: "",
    pareja_b_j1_id: null,
    pareja_b_j2_id: null,
    pareja_b_j1_nombre: "",
    pareja_b_j2_nombre: "",
    sets_pareja_a: 0,
    sets_pareja_b: 0,
    detalle_sets: [],
  };

  const categoriaTrim =
    input.categoria !== undefined
      ? input.categoria?.trim() || null
      : undefined;
  const lugarTrim = input.lugar?.trim() || null;
  const mostrarLugar = input.mostrar_lugar !== false;
  const costoTrim =
    input.costo !== undefined ? input.costo?.trim() || null : undefined;
  const mostrarCosto = input.mostrar_costo === true;
  const premioTrim =
    input.premio !== undefined ? input.premio?.trim() || null : undefined;
  const mostrarPremio = input.mostrar_premio === true;
  const insertFull = {
    ...insertBase,
    ...(categoriaTrim !== undefined ? { categoria: categoriaTrim } : {}),
    ...(lugarTrim != null ? { lugar: lugarTrim } : {}),
    mostrar_lugar: mostrarLugar,
    ...(costoTrim !== undefined ? { costo: costoTrim } : {}),
    mostrar_costo: mostrarCosto,
    ...(premioTrim !== undefined ? { premio: premioTrim } : {}),
    mostrar_premio: mostrarPremio,
  };

  let { data, error } = await supabase
    .from("duelos_2v2")
    .insert(insertFull)
    .select()
    .single();

  if (error && isCategoriaColumnMissing(error)) {
    const { categoria: _c, ...withoutCategoria } = insertFull as Record<
      string,
      unknown
    > & { categoria?: unknown };
    void _c;
    const fallback = await supabase
      .from("duelos_2v2")
      .insert(withoutCategoria)
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error && isLugarColumnMissing(error)) {
    const fallback = await supabase
      .from("duelos_2v2")
      .insert({
        ...insertBase,
        ...(categoriaTrim !== undefined ? { categoria: categoriaTrim } : {}),
        ...(costoTrim !== undefined ? { costo: costoTrim } : {}),
        mostrar_costo: mostrarCosto,
        ...(premioTrim !== undefined ? { premio: premioTrim } : {}),
        mostrar_premio: mostrarPremio,
      })
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
    if (error && isCategoriaColumnMissing(error)) {
      const fallback2 = await supabase
        .from("duelos_2v2")
        .insert({
          ...insertBase,
          ...(costoTrim !== undefined ? { costo: costoTrim } : {}),
          mostrar_costo: mostrarCosto,
          ...(premioTrim !== undefined ? { premio: premioTrim } : {}),
          mostrar_premio: mostrarPremio,
        })
        .select()
        .single();
      data = fallback2.data;
      error = fallback2.error;
    }
  }

  if (error && isCostoPremioColumnMissing(error)) {
    const {
      costo: _co,
      mostrar_costo: _mc,
      premio: _pr,
      mostrar_premio: _mp,
      ...withoutCostoPremio
    } = insertFull as Record<string, unknown> & {
      costo?: unknown;
      mostrar_costo?: unknown;
      premio?: unknown;
      mostrar_premio?: unknown;
    };
    void _co;
    void _mc;
    void _pr;
    void _mp;
    const fallback = await supabase
      .from("duelos_2v2")
      .insert(withoutCostoPremio)
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
    if (error && isCategoriaColumnMissing(error)) {
      const { categoria: _c, ...rest } = withoutCostoPremio as Record<
        string,
        unknown
      > & { categoria?: unknown };
      void _c;
      const fallback2 = await supabase
        .from("duelos_2v2")
        .insert(rest)
        .select()
        .single();
      data = fallback2.data;
      error = fallback2.error;
    }
    if (error && isLugarColumnMissing(error)) {
      const fallback3 = await supabase
        .from("duelos_2v2")
        .insert(insertBase)
        .select()
        .single();
      data = fallback3.data;
      error = fallback3.error;
    }
  }

  if (error) throw new Error(formatDueloDbError(error));
  const mapped = mapDuelo(data as Record<string, unknown>);
  writeDueloLugarPrefs(mapped.id, {
    lugar: lugarTrim ?? "",
    mostrarLugar,
    categoria: categoriaTrim ?? "",
  });
  return {
    ...mapped,
    lugar: lugarTrim ?? mapped.lugar,
    mostrar_lugar: mostrarLugar,
    categoria:
      categoriaTrim !== undefined ? categoriaTrim : mapped.categoria,
    costo: costoTrim !== undefined ? costoTrim : mapped.costo,
    mostrar_costo: mostrarCosto,
    premio: premioTrim !== undefined ? premioTrim : mapped.premio,
    mostrar_premio: mostrarPremio,
  };
}

/**
 * Reutiliza un duelo en configuracion si sigue siendo del organizador y sin marcador.
 * Si no existe o no es reutilizable, crea uno nuevo.
 */
export async function ensureDuelo2v2OpenDraft(opts: {
  existingId?: string | null;
  input: CreateDuelo2v2DraftInput;
}): Promise<Duelo2v2> {
  const uid = await requireUserId();
  const existingId = opts.existingId?.trim();
  if (existingId) {
    const current = await getDuelo2v2ById(existingId);
    if (
      current &&
      current.organizador_id === uid &&
      current.estado === "configuracion" &&
      current.sets_pareja_a === 0 &&
      current.sets_pareja_b === 0
    ) {
      return updateDuelo2v2Details(current.id, {
        nombre: opts.input.nombre,
        descripcion: opts.input.descripcion,
        categoria: opts.input.categoria,
        cancha: opts.input.cancha,
        lugar: opts.input.lugar,
        mostrar_lugar: opts.input.mostrar_lugar,
        costo: opts.input.costo,
        mostrar_costo: opts.input.mostrar_costo,
        premio: opts.input.premio,
        mostrar_premio: opts.input.mostrar_premio,
        programado_en: opts.input.programado_en ?? null,
        programado_hasta: opts.input.programado_hasta ?? null,
      });
    }
  }
  return createDuelo2v2OpenDraft(opts.input);
}

export async function createDuelo2v2(
  input: CreateDuelo2v2Input
): Promise<Duelo2v2> {
  const uid = await requireUserId();
  const ids = [
    input.pareja_a_j1_id,
    input.pareja_a_j2_id,
    input.pareja_b_j1_id,
    input.pareja_b_j2_id,
  ];
  if (new Set(ids).size !== 4) {
    throw new Error("Los cuatro jugadores deben ser distintos.");
  }

  const { data, error } = await supabase
    .from("duelos_2v2")
    .insert({
      organizador_id: uid,
      nombre: input.nombre.trim(),
      descripcion: input.descripcion?.trim() || null,
      cancha: input.cancha?.trim() || null,
      programado_en: input.programado_en ?? null,
      programado_hasta: input.programado_hasta ?? null,
      estado: "en_juego",
      pareja_a_j1_id: input.pareja_a_j1_id,
      pareja_a_j2_id: input.pareja_a_j2_id,
      pareja_a_j1_nombre: input.pareja_a_j1_nombre.trim(),
      pareja_a_j2_nombre: input.pareja_a_j2_nombre.trim(),
      pareja_b_j1_id: input.pareja_b_j1_id,
      pareja_b_j2_id: input.pareja_b_j2_id,
      pareja_b_j1_nombre: input.pareja_b_j1_nombre.trim(),
      pareja_b_j2_nombre: input.pareja_b_j2_nombre.trim(),
    })
    .select()
    .single();

  if (error) throw new Error(formatDueloDbError(error));
  return mapDuelo(data as Record<string, unknown>);
}

/**
 * Inicia el duelo reutilizando el borrador de convocatoria si existe.
 * Nunca crea un segundo duelo cuando ya hay openDueloId en configuracion.
 */
export async function startDuelo2v2(opts: {
  input: CreateDuelo2v2Input;
  existingDraftId?: string | null;
}): Promise<Duelo2v2> {
  const { closeOpenGameRegistration } = await import(
    "../lib/retaAbierta/retaAbiertaService"
  );
  const uid = await requireUserId();
  const input = opts.input;
  const ids = [
    input.pareja_a_j1_id,
    input.pareja_a_j2_id,
    input.pareja_b_j1_id,
    input.pareja_b_j2_id,
  ];
  if (new Set(ids).size !== 4) {
    throw new Error("Los cuatro jugadores deben ser distintos.");
  }

  let duelo: Duelo2v2;

  if (opts.existingDraftId) {
    const { data: current, error: readErr } = await supabase
      .from("duelos_2v2")
      .select("*")
      .eq("id", opts.existingDraftId)
      .maybeSingle();
    if (readErr) throw new Error(formatDueloDbError(readErr));

    if (
      current &&
      String(current.organizador_id) === uid &&
      current.estado === "configuracion"
    ) {
      const { data, error } = await supabase
        .from("duelos_2v2")
        .update({
          nombre: input.nombre.trim(),
          descripcion: input.descripcion?.trim() || null,
          cancha: input.cancha?.trim() || null,
          programado_en: input.programado_en ?? null,
          programado_hasta: input.programado_hasta ?? null,
          estado: "en_juego",
          pareja_a_j1_id: input.pareja_a_j1_id,
          pareja_a_j2_id: input.pareja_a_j2_id,
          pareja_a_j1_nombre: input.pareja_a_j1_nombre.trim(),
          pareja_a_j2_nombre: input.pareja_a_j2_nombre.trim(),
          pareja_b_j1_id: input.pareja_b_j1_id,
          pareja_b_j2_id: input.pareja_b_j2_id,
          pareja_b_j1_nombre: input.pareja_b_j1_nombre.trim(),
          pareja_b_j2_nombre: input.pareja_b_j2_nombre.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", opts.existingDraftId)
        .select()
        .single();
      if (error) throw new Error(formatDueloDbError(error));
      duelo = mapDuelo(data as Record<string, unknown>);
    } else {
      duelo = await createDuelo2v2(input);
    }
  } else {
    duelo = await createDuelo2v2(input);
  }

  await closeOpenGameRegistration("duelo_2v2", duelo.id);
  try {
    const { clearDuelo2v2CreateSession } = await import(
      "../lib/duelo2v2/duelo2v2CreateDraft"
    );
    clearDuelo2v2CreateSession(uid);
  } catch {
    /* ignore */
  }
  return duelo;
}

export async function updateDuelo2v2Details(
  id: string,
  input: UpdateDuelo2v2DetailsInput
): Promise<Duelo2v2> {
  await requireUserId();
  const nombre = input.nombre.trim();
  if (!nombre) {
    throw new Error("El nombre del encuentro es obligatorio.");
  }

  const basePayload: Record<string, unknown> = {
    nombre,
    ...(input.descripcion !== undefined
      ? { descripcion: input.descripcion?.trim() || null }
      : {}),
    cancha: input.cancha?.trim() || null,
    programado_en: input.programado_en ?? null,
    programado_hasta: input.programado_hasta ?? null,
    updated_at: new Date().toISOString(),
  };

  const wantsLugar =
    input.lugar !== undefined || input.mostrar_lugar !== undefined;
  const wantsCategoria = input.categoria !== undefined;
  const wantsCostoPremio =
    input.costo !== undefined ||
    input.mostrar_costo !== undefined ||
    input.premio !== undefined ||
    input.mostrar_premio !== undefined;
  const lugarValue =
    input.lugar !== undefined ? input.lugar?.trim() || null : undefined;
  const mostrarLugarValue =
    input.mostrar_lugar !== undefined ? input.mostrar_lugar !== false : undefined;
  const categoriaValue = wantsCategoria
    ? input.categoria?.trim() || null
    : undefined;
  const costoValue =
    input.costo !== undefined ? input.costo?.trim() || null : undefined;
  const mostrarCostoValue =
    input.mostrar_costo !== undefined ? input.mostrar_costo === true : undefined;
  const premioValue =
    input.premio !== undefined ? input.premio?.trim() || null : undefined;
  const mostrarPremioValue =
    input.mostrar_premio !== undefined
      ? input.mostrar_premio === true
      : undefined;

  const fullPayload: Record<string, unknown> = {
    ...basePayload,
    ...(lugarValue !== undefined ? { lugar: lugarValue } : {}),
    ...(mostrarLugarValue !== undefined
      ? { mostrar_lugar: mostrarLugarValue }
      : {}),
    ...(categoriaValue !== undefined ? { categoria: categoriaValue } : {}),
    ...(costoValue !== undefined ? { costo: costoValue } : {}),
    ...(mostrarCostoValue !== undefined
      ? { mostrar_costo: mostrarCostoValue }
      : {}),
    ...(premioValue !== undefined ? { premio: premioValue } : {}),
    ...(mostrarPremioValue !== undefined
      ? { mostrar_premio: mostrarPremioValue }
      : {}),
  };

  let { data, error } = await supabase
    .from("duelos_2v2")
    .update(fullPayload)
    .eq("id", id)
    .select()
    .single();

  if (error && isCategoriaColumnMissing(error)) {
    const { categoria: _c, ...withoutCategoria } = fullPayload;
    void _c;
    const fallback = await supabase
      .from("duelos_2v2")
      .update(withoutCategoria)
      .eq("id", id)
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error && wantsLugar && isLugarColumnMissing(error)) {
    const withoutLugar: Record<string, unknown> = { ...basePayload };
    if (categoriaValue !== undefined) {
      withoutLugar.categoria = categoriaValue;
    }
    if (costoValue !== undefined) withoutLugar.costo = costoValue;
    if (mostrarCostoValue !== undefined) {
      withoutLugar.mostrar_costo = mostrarCostoValue;
    }
    if (premioValue !== undefined) withoutLugar.premio = premioValue;
    if (mostrarPremioValue !== undefined) {
      withoutLugar.mostrar_premio = mostrarPremioValue;
    }
    const fallback = await supabase
      .from("duelos_2v2")
      .update(withoutLugar)
      .eq("id", id)
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
    if (error && isCategoriaColumnMissing(error)) {
      const { categoria: _c, ...rest } = withoutLugar;
      void _c;
      const fallback2 = await supabase
        .from("duelos_2v2")
        .update(rest)
        .eq("id", id)
        .select()
        .single();
      data = fallback2.data;
      error = fallback2.error;
    }
  }

  if (error && wantsCostoPremio && isCostoPremioColumnMissing(error)) {
    const {
      costo: _co,
      mostrar_costo: _mc,
      premio: _pr,
      mostrar_premio: _mp,
      ...withoutCostoPremio
    } = fullPayload;
    void _co;
    void _mc;
    void _pr;
    void _mp;
    const fallback = await supabase
      .from("duelos_2v2")
      .update(withoutCostoPremio)
      .eq("id", id)
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw new Error(formatDueloDbError(error));

  const mapped = mapDuelo(data as Record<string, unknown>);
  const resolvedCategoria =
    categoriaValue !== undefined
      ? categoriaValue
      : mapped.categoria ?? readDueloLugarPrefs(id)?.categoria ?? null;

  writeDueloLugarPrefs(id, {
    lugar: lugarValue ?? mapped.lugar ?? "",
    mostrarLugar: mostrarLugarValue ?? mapped.mostrar_lugar !== false,
    categoria: resolvedCategoria?.trim() || "",
  });

  return {
    ...mapped,
    lugar: lugarValue !== undefined ? lugarValue : mapped.lugar,
    mostrar_lugar:
      mostrarLugarValue !== undefined
        ? mostrarLugarValue
        : mapped.mostrar_lugar,
    categoria: resolvedCategoria,
    costo: costoValue !== undefined ? costoValue : mapped.costo,
    mostrar_costo:
      mostrarCostoValue !== undefined
        ? mostrarCostoValue
        : mapped.mostrar_costo,
    premio: premioValue !== undefined ? premioValue : mapped.premio,
    mostrar_premio:
      mostrarPremioValue !== undefined
        ? mostrarPremioValue
        : mapped.mostrar_premio,
  };
}

export async function updateDuelo2v2Score(
  id: string,
  input: UpdateDuelo2v2ScoreInput
): Promise<Duelo2v2> {
  await requireUserId();
  const detalle = input.detalle_sets ?? [];
  const { setsA, setsB, ganador } = resolveGanadorFromDetalle(detalle);

  const { data, error } = await supabase
    .from("duelos_2v2")
    .update({
      sets_pareja_a: setsA,
      sets_pareja_b: setsB,
      detalle_sets: detalle,
      ganador,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select()
    .single();

  if (error) throw new Error(formatDueloDbError(error));
  return mapDuelo(data as Record<string, unknown>);
}

export type FinalizarDuelo2v2Result = {
  duelo: Duelo2v2;
  careerSyncOk: boolean;
  careerSyncMessage?: string;
  resultSaved: boolean;
  careerSynced: boolean;
  warnings: string[];
  criticalFailures: string[];
};

export async function finalizarDuelo2v2(id: string): Promise<FinalizarDuelo2v2Result> {
  const uid = await requireUserId();
  const duelo = await getDuelo2v2ById(id);
  if (!duelo) throw new Error("Duelo no encontrado.");
  if (!duelo.ganador) {
    throw new Error(
      "Registra los sets con al menos 2 ganados por una pareja (al mejor de 3). Si van 1–1, el set decisivo debe tener ganador."
    );
  }

  const hostOrganizadorId = duelo.organizador_id || uid;

  const runCareer = async (dueloForSync: Duelo2v2) => {
    const pipelineResult = await finalizeCareerEvent({
      kind: "duelo_2v2",
      organizadorId: dueloForSync.organizador_id || hostOrganizadorId,
      duelo: dueloForSync,
      // Perf batch-1 (2026-08-08): mismo patrón que Reta (identityCache evita
      // resolver la misma identidad 3-4 veces en pre-close/sync/assertions;
      // telemetry es instrumentación temporal solo para medir este batch, no
      // cambia ningún resultado). Ver careerEventPipeline/pipelineTelemetry.ts.
      options: { telemetry: true, identityCache: true },
    });

    const careerSyncOk = pipelineResult.ok;
    const warnings = pipelineResult.warnings.map((f) => f.message);
    const criticalFailures = pipelineResult.criticalFailures.map((f) => f.message);
    let careerSyncMessage: string | undefined;
    if (!careerSyncOk) {
      careerSyncMessage =
        criticalFailures.join("; ") ||
        "No se pudo registrar el historial del duelo.";
      console.error(
        "[career-event-pipeline] duelo 2v2 incompleto:",
        pipelineResult.criticalFailures
      );
    } else if (warnings.length > 0 && process.env.NODE_ENV !== "production") {
      console.warn(
        "[career-event-pipeline] duelo 2v2 warnings:",
        pipelineResult.warnings
      );
    }

    return {
      careerSyncOk,
      careerSyncMessage,
      resultSaved: pipelineResult.resultSaved,
      careerSynced: pipelineResult.careerSynced,
      warnings,
      criticalFailures,
    };
  };

  // Ya finalizado: reintento idempotente de carrera/ROMC. Nunca inventar
  // careerSyncOk=true sin ejecutar (o verificar) el pipeline.
  if (duelo.estado === "finalizado") {
    const career = await runCareer(duelo);
    return {
      duelo,
      ...career,
    };
  }

  // Primer cierre: carrera ANTES de marcar finalizado. Si falla, el evento
  // permanece recuperable (no queda "cerrado" con historial perdido).
  // Pasamos estado="finalizado" y finalizado_at al pipeline para que
  // syncDuelo2v2Participaciones acredite puntos/historial antes de persistir el cierre.
  const now = new Date().toISOString();
  const dueloParaCierre: Duelo2v2 = {
    ...duelo,
    estado: "finalizado",
    finalizado_at: duelo.finalizado_at ?? now,
    updated_at: now,
  };
  const career = await runCareer(dueloParaCierre);
  if (!career.careerSyncOk) {
    return {
      duelo,
      ...career,
    };
  }

  const { data, error } = await supabase
    .from("duelos_2v2")
    .update({
      estado: "finalizado",
      finalizado_at: dueloParaCierre.finalizado_at,
      updated_at: now,
    })
    .eq("id", id)
    .select()
    .single();

  if (error) throw new Error(formatDueloDbError(error));
  const finalizado = mapDuelo(data as Record<string, unknown>);

  try {
    const { clearDuelo2v2CreateSession } = await import(
      "../lib/duelo2v2/duelo2v2CreateDraft"
    );
    clearDuelo2v2CreateSession(uid);
  } catch {
    /* ignore */
  }

  return {
    duelo: finalizado,
    ...career,
  };
}

/**
 * Soft-archive: oculta el duelo de Mis retas / listados admin.
 * Conserva fila padre, participaciones, puntos, rating y ledger.
 * No es DELETE físico.
 * Permitido en cualquier estado (config / en juego / finalizado): el organizador
 * puede ocultar un duelo que no se jugó o que quiere sacar de la lista.
 */
export async function archiveDuelo2v2(id: string): Promise<Duelo2v2> {
  const uid = await requireUserId();
  const current = await getDuelo2v2ById(id);
  if (!current) throw new Error("Duelo no encontrado.");
  if (current.archived_at) return current;

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("duelos_2v2")
    .update({ archived_at: now, updated_at: now })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    if (/archived_at|column .* does not exist|42703/i.test(error.message ?? "")) {
      throw new Error(
        "Falta aplicar supabase/sql/patch-soft-archive-mis-retas.sql en Supabase para archivar sin borrar la carrera."
      );
    }
    throw new Error(formatDueloDbError(error));
  }

  try {
    const { clearDuelo2v2CreateSession } = await import(
      "../lib/duelo2v2/duelo2v2CreateDraft"
    );
    clearDuelo2v2CreateSession(uid);
  } catch {
    /* ignore */
  }

  return mapDuelo(data as Record<string, unknown>);
}

/** @deprecated Usar archiveDuelo2v2 — ya no hace DELETE físico. */
export async function deleteDuelo2v2(id: string): Promise<void> {
  await archiveDuelo2v2(id);
}

export async function restoreArchivedDuelo2v2(id: string): Promise<Duelo2v2> {
  await requireUserId();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("duelos_2v2")
    .update({ archived_at: null, updated_at: now })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(formatDueloDbError(error));
  return mapDuelo(data as Record<string, unknown>);
}

export function publicDuelo2v2Path(id: string): string {
  return `/public/duelo-2v2/${id}`;
}

export function publicDuelo2v2Url(id: string): string {
  if (typeof window === "undefined") return publicDuelo2v2Path(id);
  return `${window.location.origin}${publicDuelo2v2Path(id)}`;
}

export function parejaLabel(j1: string, j2: string): string {
  return `${j1} / ${j2}`;
}

export function duelo2v2GestionarPath(id: string): string {
  return `/duelo-2v2/${id}/gestionar`;
}

/** Realtime para vista pública (marcador en vivo). */
export function subscribeDuelo2v2(
  dueloId: string,
  onChange: () => void
): () => void {
  let cancelled = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let ready = false;

  const channel = supabase.channel(`duelo-2v2:${dueloId}`);

  const handler = () => {
    if (cancelled || !ready) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!cancelled) onChange();
    }, 500);
  };

  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "duelos_2v2",
      filter: `id=eq.${dueloId}`,
    },
    handler
  );

  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      setTimeout(() => {
        ready = true;
      }, 600);
    }
  });

  return () => {
    cancelled = true;
    ready = false;
    if (debounceTimer) clearTimeout(debounceTimer);
    supabase.removeChannel(channel);
  };
}
