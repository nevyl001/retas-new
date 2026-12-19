import { anonRestGet, supabase, supabasePublicRead } from "../lib/supabaseClient";
import { isMissingColumnError } from "../lib/db/schemaHelpers";
import {
  normalizeCanchaForSave,
} from "../lib/torneoExpress/canchaDisplay";
import {
  assignRoundRobinSchedule,
  normalizeCourtNames,
} from "../lib/torneoExpress/assignRoundRobinSchedule";
import {
  buildDraftScheduleMatches,
  buildGrupoAssignmentsFromBundle,
  buildScheduleMatchesFromBundle,
  mapPersistedScheduleToPartidoUpdates,
} from "../lib/torneoExpress/draftScheduleMatch";
import { parseEliminatoriaInicio } from "../lib/torneoExpress/eliminatoriaCategoriaOrden";
import {
  matchSlotsFromFaseTimeline,
  projectEliminatoriaMatchSlots,
} from "../lib/torneoExpress/eliminatoriaPreviewBracket";
import type { ProjectedEliminatoriaMatchSlot } from "../lib/torneoExpress/eliminatoriaPreviewBracket";
import {
  buildEliminatoriaRoundScheduleMatches,
  eliminatoriaRoundPendingCount,
} from "../lib/torneoExpress/eliminatoriaRoundSchedule";
import {
  resolveScheduledPlayDays,
  type TeScheduleDayWindow,
} from "../lib/torneoExpress/scheduleDayWindows";
import {
  validateScheduleInvariants,
  ScheduleInvariantError,
} from "../lib/torneoExpress/scheduleInvariants";
import { dedupePartidosExpress } from "../lib/torneoExpress/roundRobin";
import {
  courtSlotsFromPartidos,
  eliminatoriaAsCourtCheckPartido,
  formatCourtOccupiedError,
  getCourtCheckMeta,
  withCourtCheckMeta,
  type TeCourtCheckPartido,
  type TeOccupiedCourtSlot,
} from "../lib/torneoExpress/courtCheckScope";
import { formatTorneoExpressCategoria } from "../lib/torneoExpress/formatCategoria";
import { partidoScheduleIso } from "../lib/torneoExpress/partidoSchedule";
import {
  findPartidoCourtSlotConflict,
  planCanchaChange,
  planProgramadoChange,
  planScheduleSlotChange,
  PARTIDO_CANCHA_OCUPADA_MSG,
  type CanchaChangePlan,
  type ProgramadoChangePlan,
  type ScheduleSlotChangePlan,
} from "../lib/torneoExpress/partidoCourtSlotConflict";
import { crucesPrimeraRonda } from "../lib/torneoExpress/bracket";
import type { BracketFase, BracketSlotEntry } from "../lib/torneoExpress/bracketTypes";
import {
  buildSiguienteRondaPartidos,
  buildTercerLugarPartido,
  computeEliminatoriaAdvancePlan,
  computeWinnerChangePropagation,
  eliminatoriaBracketSize,
  eliminatoriaIncluyeTercerLugar,
  eliminatoriaThirdPlaceMatchEnabled,
  eliminatoriaUltimaRondaCompleta,
  isRondaTercerLugar,
  maxRondaActual,
  rondaCompleta,
  totalRondasEliminatoria,
  type EliminatoriaPartidoInsert,
} from "../lib/torneoExpress/bracketRounds";
import {
  parseBracketSlotsDocument,
  serializeBracketSlotsDocument,
} from "../lib/torneoExpress/bracketPersistence";
import { resolveBracketAlgorithmVersion } from "../lib/torneoExpress/bracketAlgorithmVersion";
import type { FormatoClasificacion } from "../lib/torneoExpress/reglaClasificacion";
import { validarAntesDeConfirmar } from "../lib/torneoExpress/bracket";
import {
  buildPersistPayload,
  getSetsValidationMessage,
} from "../lib/torneoExpress/partidoSets";
import { resolveEventoEstadoFromCategorias } from "../lib/torneoExpress/eventoEstadoFromCategorias";
import type {
  ExpectedPairs,
  GrupoAssignmentDraft,
  PartidoSetScore,
  TorneoExpress,
  TorneoExpressBundle,
  TorneoExpressEliminatoriaPartido,
  TorneoExpressClasificacionModo,
  TorneoExpressEvento,
  TorneoExpressEventoConCategorias,
  TorneoExpressEventoEstado,
  TorneoExpressEventoLogoSource,
  TorneoExpressEventoPublico,
  TorneoExpressPartidoFormato,
  TorneoExpressFaseEliminacion,
  TorneoExpressGrupo,
  TorneoExpressGrupoPareja,
  TorneoExpressPartido,
} from "../lib/torneoExpress/types";
import { deletePair, updatePair } from "../lib/database";
import { pairIdentityFromRow } from "../lib/torneoExpress/pairIdentity";
import {
  resolveClasificacionModo,
  resolvePartidoFormato,
} from "../lib/torneoExpress/clasificacionModo";
import type { TorneoExpressPairRow } from "../lib/torneoExpress/types";
import { splitParejaDraftsByPlayerName } from "../lib/rivieraJugadores/playerNameKey";
import type { Player } from "../lib/db/types";

const readClient = supabasePublicRead;

const PAIRS_SELECT =
  "id, tournament_id, player1_id, player2_id, player1_name, player2_name, is_virtual, virtual_label, created_at";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function formatSupabaseError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: string }).message);
  }
  return "Error desconocido";
}

function throwIfError(
  error: { message: string } | null,
  operation: string
): void {
  if (error) {
    throw new Error(`Error en ${operation}: ${error.message}`);
  }
}

async function requireAuthUser() {
  const { data: sessionData, error: sessionErr } =
    await supabase.auth.getSession();
  throwIfError(sessionErr, "auth.getSession");
  if (sessionData.session?.user) return sessionData.session.user;

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  throwIfError(error, "auth.getUser");
  if (!user) throw new Error("No autenticado");
  return user;
}

async function fetchPlayerNamesByIds(
  playerIds: Array<string | null | undefined>,
  client = supabase
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(playerIds.filter(Boolean)));
  const map = new Map<string, string>();
  if (!unique.length) return map;

  const { data, error } = await client
    .from("players")
    .select("id, name")
    .in("id", unique);
  if (error) {
    console.warn("[torneoExpress] fetchPlayerNamesByIds:", error.message);
    return map;
  }
  for (const row of data ?? []) {
    const r = row as { id: string; name: string };
    if (r.id && r.name) map.set(r.id, r.name.trim());
  }
  return map;
}

/** Sincroniza player1_name / player2_name desde la tabla players (evita Carlos Co vs Carlos R). */
async function syncPairsNamesFromPlayers(
  pairs: Array<{
    id: string;
    player1_id: string | null;
    player2_id: string | null;
    player1_name: string | null;
    player2_name: string | null;
  }>,
  client = supabase
): Promise<void> {
  const playerIds = pairs.flatMap((p) => [p.player1_id, p.player2_id]);
  const names = await fetchPlayerNamesByIds(playerIds, client);

  for (const p of pairs) {
    if (!p.player1_id || !p.player2_id) continue;
    const n1 = names.get(p.player1_id);
    const n2 = names.get(p.player2_id);
    if (!n1 || !n2) continue;
    if (p.player1_name === n1 && p.player2_name === n2) continue;
    try {
      await updatePair(p.id, {
        player1_name: n1,
        player2_name: n2,
      });
      p.player1_name = n1;
      p.player2_name = n2;
    } catch (e) {
      console.warn("[torneoExpress] syncPairsNamesFromPlayers:", p.id, e);
    }
  }
}

function enrichParejasWithLabels(
  rows: TorneoExpressGrupoPareja[],
  rosters: Map<string, PairRoster>
): TorneoExpressGrupoPareja[] {
  return rows.map((row) => {
    const roster = rosters.get(row.pareja_id);
    return {
      ...row,
      pareja_display: roster?.display ?? row.pareja_display ?? row.pareja_id,
      player1_id: roster ? roster.player1Id : (row.player1_id ?? null),
      player2_id: roster ? roster.player2Id : (row.player2_id ?? null),
      is_virtual: roster ? roster.isVirtual : row.is_virtual,
      virtual_label: roster?.isVirtual ? roster.display : row.virtual_label,
    };
  });
}

export type TeCreateScheduleInput = {
  /** Días de juego. Cada día puede traer sus propias canchas. */
  days: TeScheduleDayWindow[];
  durationMinutes: number;
  /** Respaldo si algún día no trae canchas propias. */
  courtNames: string[];
};

function resolveCreateSchedule(schedule: TeCreateScheduleInput): {
  days: TeScheduleDayWindow[];
  courts: string[];
  durationMinutes: number;
} {
  const durationMinutes = Math.floor(schedule.durationMinutes);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error("La duración por partido debe ser mayor a 0 minutos.");
  }
  const resolved = resolveScheduledPlayDays(
    schedule.days,
    normalizeCourtNames(schedule.courtNames),
    durationMinutes
  );
  return { ...resolved, durationMinutes };
}

export const TE_SCHEDULE_COLUMNS_MISSING_MSG =
  "La base de datos no tiene las columnas de programación necesarias (orden, cancha, programado_en). Aplica la migración del proyecto.";

type PartidoScheduledInsertRow = {
  grupo_id: string;
  pareja_local_id: string;
  pareja_visitante_id: string;
  estado: "pendiente";
  orden: number;
  ronda: number;
  cancha: string;
  programado_en: string;
};

/** Torneos nuevos con programación: exige columnas; sin fallback silencioso. */
async function assertScheduleColumnsAvailableForCreate(): Promise<void> {
  const [orden, cancha, programado] = await Promise.all([
    checkPartidosOrdenColumnAvailable(),
    checkPartidosCanchaColumnAvailable(),
    checkPartidosProgramadoColumnAvailable(),
  ]);
  if (!orden || !cancha || !programado) {
    throw new Error(TE_SCHEDULE_COLUMNS_MISSING_MSG);
  }
}

async function insertScheduledPartidosRows(
  rows: PartidoScheduledInsertRow[],
  grupoLabel: string
): Promise<void> {
  if (rows.length === 0) return;

  const { error } = await supabase.from("torneo_express_partidos").insert(rows);
  if (error) {
    if (
      isMissingColumnError(error, "torneo_express_partidos", "programado_en") ||
      isMissingColumnError(error, "torneo_express_partidos", "cancha") ||
      isMissingColumnError(error, "torneo_express_partidos", "orden") ||
      isMissingColumnError(error, "torneo_express_partidos", "ronda")
    ) {
      partidosProgramadoColumnKnown = false;
      partidosCanchaColumnKnown = false;
      partidosOrdenColumnKnown = false;
      throw new Error(TE_SCHEDULE_COLUMNS_MISSING_MSG);
    }
    throwIfError(error, `insert torneo_express_partidos (${grupoLabel})`);
  }
}

let partidosOrdenColumnKnown: boolean | null = null;

export function partidosOrdenColumnIsAvailable(): boolean {
  return partidosOrdenColumnKnown !== false;
}

export const PARTIDOS_EXTRAS_MIGRATION_HINT =
  "Faltan columnas de partidos en Supabase (orden, ronda, cancha o programado_en). Revisa el esquema del proyecto.";

/** @deprecated Use PARTIDOS_EXTRAS_MIGRATION_HINT */
export const PARTIDOS_ORDEN_MIGRATION_HINT = PARTIDOS_EXTRAS_MIGRATION_HINT;

export async function checkPartidosOrdenColumnAvailable(
  client: typeof supabase | typeof readClient = supabase
): Promise<boolean> {
  if (partidosOrdenColumnKnown !== null) return partidosOrdenColumnKnown;

  const { error } = await client
    .from("torneo_express_partidos")
    .select("orden")
    .limit(1);

  if (!error) {
    partidosOrdenColumnKnown = true;
    return true;
  }

  if (isMissingColumnError(error, "torneo_express_partidos", "orden")) {
    partidosOrdenColumnKnown = false;
    return false;
  }

  partidosOrdenColumnKnown = true;
  return true;
}

let partidosCanchaColumnKnown: boolean | null = null;

export function partidosCanchaColumnIsAvailable(): boolean {
  return partidosCanchaColumnKnown !== false;
}

export async function checkPartidosCanchaColumnAvailable(
  client: typeof supabase | typeof readClient = supabase
): Promise<boolean> {
  if (partidosCanchaColumnKnown !== null) return partidosCanchaColumnKnown;

  const { error } = await client
    .from("torneo_express_partidos")
    .select("cancha")
    .limit(1);

  if (!error) {
    partidosCanchaColumnKnown = true;
    return true;
  }

  if (isMissingColumnError(error, "torneo_express_partidos", "cancha")) {
    partidosCanchaColumnKnown = false;
    return false;
  }

  partidosCanchaColumnKnown = true;
  return true;
}

let partidosProgramadoColumnKnown: boolean | null = null;

export function partidosProgramadoColumnIsAvailable(): boolean {
  return partidosProgramadoColumnKnown !== false;
}

export async function checkPartidosProgramadoColumnAvailable(
  client: typeof supabase | typeof readClient = supabase
): Promise<boolean> {
  if (partidosProgramadoColumnKnown !== null) {
    return partidosProgramadoColumnKnown;
  }

  const { error } = await client
    .from("torneo_express_partidos")
    .select("programado_en")
    .limit(1);

  if (!error) {
    partidosProgramadoColumnKnown = true;
    return true;
  }

  if (isMissingColumnError(error, "torneo_express_partidos", "programado_en")) {
    partidosProgramadoColumnKnown = false;
    return false;
  }

  partidosProgramadoColumnKnown = true;
  return true;
}

async function fetchPartidosForGrupoIds(
  client: typeof supabase | typeof readClient,
  grupoIds: string[]
): Promise<TorneoExpressPartido[]> {
  if (grupoIds.length === 0) return [];

  let { data, error } = await client
    .from("torneo_express_partidos")
    .select("*")
    .in("grupo_id", grupoIds)
    .order("orden", { ascending: true });

  if (isMissingColumnError(error, "torneo_express_partidos", "orden")) {
    partidosOrdenColumnKnown = false;
    ({ data, error } = await client
      .from("torneo_express_partidos")
      .select("*")
      .in("grupo_id", grupoIds)
      .order("created_at", { ascending: true }));
  } else if (!error) {
    partidosOrdenColumnKnown = true;
  }

  throwIfError(error, "fetchTorneoExpressBundle.partidos");
  return dedupePartidosExpress((data ?? []) as TorneoExpressPartido[]);
}

async function insertTorneoExpressRow(
  nombre: string,
  organizador_id: string,
  categoria?: string | null
): Promise<TorneoExpress> {
  const cat =
    categoria != null && String(categoria).trim() !== ""
      ? String(categoria).trim()
      : null;

  const attempts: Record<string, unknown>[] = [
    { nombre, organizador_id, estado: "en_curso", categoria: cat },
    { nombre, organizador_id, estado: "pendiente", categoria: cat },
    { nombre, organizador_id, categoria: cat },
    { nombre, organizador_id, estado: "en_curso" },
    { nombre, organizador_id, estado: "pendiente" },
    { nombre, organizador_id },
  ];

  let lastError: { message: string; code?: string } | null = null;

  for (const payload of attempts) {
    const { data, error } = await supabase
      .from("torneo_express")
      .insert(payload)
      .select()
      .single();

    if (!error && data) {
      return data as TorneoExpress;
    }

    lastError = error;
    if (!error) continue;
    if (
      "estado" in payload &&
      isMissingColumnError(error, "torneo_express", "estado")
    ) {
      continue;
    }
    if (
      "categoria" in payload &&
      isMissingColumnError(error, "torneo_express", "categoria")
    ) {
      continue;
    }
    if (error) break;
  }

  throw new Error(
    `Error en insert torneo_express: ${lastError?.message ?? "sin detalle"}`
  );
}

// ---------------------------------------------------------------------------
// Lectura: tabla `pairs` (solo lectura)
// ---------------------------------------------------------------------------

export async function fetchPairsForTournament(
  tournamentId: string,
  client = supabase
): Promise<TorneoExpressPairRow[]> {
  const { data, error } = await client
    .from("pairs")
    .select(PAIRS_SELECT)
    .eq("tournament_id", tournamentId)
    .order("created_at", { ascending: true });
  throwIfError(error, "fetchPairsForTournament");
  return (data ?? []) as TorneoExpressPairRow[];
}

/**
 * Borra parejas huérfanas del borrador y duplicados por jugador (nombre).
 * La UI (`keepPairIds`) es la fuente de verdad al crear el torneo.
 */
function persistedRealPairs(rows: TorneoExpressPairRow[]) {
  return rows.filter(
    (
      row
    ): row is TorneoExpressPairRow & {
      player1_id: string;
      player2_id: string;
    } => row.is_virtual !== true && Boolean(row.player1_id) && Boolean(row.player2_id)
  );
}

export async function pruneDraftPairsForTournament(
  tournamentId: string,
  keepPairIds: string[] = []
): Promise<TorneoExpressPairRow[]> {
  const keep = new Set(keepPairIds.filter(Boolean));
  let rows = await fetchPairsForTournament(tournamentId);
  await syncPairsNamesFromPlayers(persistedRealPairs(rows));

  for (const row of rows) {
    if (keep.size > 0 && !keep.has(row.id)) {
      await deletePair(row.id);
    }
  }

  rows = await fetchPairsForTournament(tournamentId);
  await syncPairsNamesFromPlayers(persistedRealPairs(rows));

  const drafts = persistedRealPairs(rows).map((row) => ({
    id: row.id,
    jugador1: {
      id: row.player1_id,
      name: row.player1_name ?? "",
      email: "",
      created_at: row.created_at,
    } as Player,
    jugador2: {
      id: row.player2_id,
      name: row.player2_name ?? "",
      email: "",
      created_at: row.created_at,
    } as Player,
  }));

  const { droppedIds } = splitParejaDraftsByPlayerName(
    drafts,
    Array.from(keep)
  );
  for (const id of droppedIds) {
    await deletePair(id);
  }

  const final = await fetchPairsForTournament(tournamentId);
  await syncPairsNamesFromPlayers(persistedRealPairs(final));
  return final;
}

export interface PairRoster {
  pairId: string;
  player1Id: string | null;
  player2Id: string | null;
  isVirtual: boolean;
  display: string;
}

export async function fetchPairRostersByIds(
  pairIds: string[],
  client = supabase
): Promise<Map<string, PairRoster>> {
  const unique = Array.from(new Set(pairIds.filter(Boolean)));
  const map = new Map<string, PairRoster>();
  if (unique.length === 0) return map;

  const { data, error } = await client
    .from("pairs")
    .select(PAIRS_SELECT)
    .in("id", unique);
  if (error) {
    console.warn("[torneoExpress] fetchPairRostersByIds:", error.message);
    return map;
  }
  const pairs = (data ?? []) as TorneoExpressPairRow[];
  const names = await fetchPlayerNamesByIds(
    pairs.flatMap((p) => [p.player1_id, p.player2_id]),
    client
  );
  pairs.forEach((p) => {
    const identity = pairIdentityFromRow(p, names);
    map.set(p.id, {
      pairId: identity.pairId,
      player1Id: identity.player1Id,
      player2Id: identity.player2Id,
      isVirtual: identity.isVirtual,
      display: identity.display,
    });
  });
  return map;
}

export async function fetchPairLabelsByIds(
  pairIds: string[],
  client = supabase
): Promise<Map<string, string>> {
  const rosters = await fetchPairRostersByIds(pairIds, client);
  const map = new Map<string, string>();
  rosters.forEach((roster, id) => map.set(id, roster.display));
  return map;
}

/** Parejas completas (con nombres) para vista pública del bracket. */
export async function fetchPairsByIdsPublic(
  pairIds: string[]
): Promise<TorneoExpressPairRow[]> {
  const unique = Array.from(new Set(pairIds.filter(Boolean)));
  if (unique.length === 0) return [];

  const { data, error } = await readClient
    .from("pairs")
    .select(PAIRS_SELECT)
    .in("id", unique);
  if (error) {
    console.warn("[torneoExpress] fetchPairsByIdsPublic:", error.message);
    return [];
  }

  const pairs = (data ?? []) as TorneoExpressPairRow[];
  const names = await fetchPlayerNamesByIds(
    pairs.flatMap((p) => [p.player1_id, p.player2_id]),
    readClient
  );

  return pairs.map((p) => {
    if (p.is_virtual || !p.player1_id || !p.player2_id) return p;
    return {
      ...p,
      player1_name: names.get(p.player1_id) ?? p.player1_name,
      player2_name: names.get(p.player2_id) ?? p.player2_name,
    };
  });
}

// ---------------------------------------------------------------------------
// Lectura: torneo express
// ---------------------------------------------------------------------------

export type TorneoExpressListItem = TorneoExpress & {
  grupoCount: number;
  parejaCount: number;
};

export async function fetchTorneosExpressByOrganizador(
  opts?: { standaloneOnly?: boolean }
): Promise<TorneoExpressListItem[]> {
  const user = await requireAuthUser();
  // Default: solo torneos sueltos (sin Evento). Categorías van en el detalle del Evento.
  const standaloneOnly = opts?.standaloneOnly !== false;

  const applyStandaloneFilter = <T extends { is: (col: string, val: null) => T }>(
    query: T,
    enabled: boolean
  ): T => (enabled ? query.is("evento_id", null) : query);

  const mapJoinedRows = (
    rows: Record<string, unknown>[]
  ): TorneoExpressListItem[] => {
    const mapped = rows.map((row) => {
      const grupos = (
        row as { torneo_express_grupos?: { id: string }[] }
      ).torneo_express_grupos;
      const { torneo_express_grupos: _g, ...torneo } = row as unknown as TorneoExpress & {
        torneo_express_grupos?: { id: string }[];
      };
      void _g;
      return {
        ...(torneo as TorneoExpress),
        grupoCount: Array.isArray(grupos) ? grupos.length : 0,
        parejaCount: 0,
      };
    });
    // Cinturón: si el filtro SQL falló o no aplicó, no listar categorías de Evento.
    const scoped = standaloneOnly
      ? mapped.filter((t) => !t.evento_id)
      : mapped;
    return scoped;
  };

  let joined = applyStandaloneFilter(
    supabase
      .from("torneo_express")
      .select("*, torneo_express_grupos(id)")
      .eq("organizador_id", user.id)
      .order("created_at", { ascending: false }),
    standaloneOnly
  );
  let { data, error } = await joined;

  // Solo si la columna evento_id no existe: reintentar sin filtro (todo es “suelto”).
  if (
    error &&
    standaloneOnly &&
    isMissingColumnError(error, "torneo_express", "evento_id")
  ) {
    ({ data, error } = await supabase
      .from("torneo_express")
      .select("*, torneo_express_grupos(id)")
      .eq("organizador_id", user.id)
      .order("created_at", { ascending: false }));
  }

  if (!error && data) {
    return enrichTorneoListWithParejaCounts(
      mapJoinedRows(data as Record<string, unknown>[])
    );
  }

  let flat = applyStandaloneFilter(
    supabase
      .from("torneo_express")
      .select("*")
      .eq("organizador_id", user.id)
      .order("created_at", { ascending: false }),
    standaloneOnly
  );
  let { data: torneos, error: tErr } = await flat;

  if (
    tErr &&
    standaloneOnly &&
    isMissingColumnError(tErr, "torneo_express", "evento_id")
  ) {
    ({ data: torneos, error: tErr } = await supabase
      .from("torneo_express")
      .select("*")
      .eq("organizador_id", user.id)
      .order("created_at", { ascending: false }));
  }

  throwIfError(tErr ?? error, "fetchTorneosExpressByOrganizador");

  let list = (torneos ?? []) as TorneoExpress[];
  if (standaloneOnly) {
    list = list.filter((t) => !t.evento_id);
  }
  if (list.length === 0) return [];

  const ids = list.map((t) => t.id);
  const { data: grupos, error: gErr } = await supabase
    .from("torneo_express_grupos")
    .select("id, torneo_id")
    .in("torneo_id", ids);
  throwIfError(gErr, "fetchTorneosExpressByOrganizador.grupos");

  const countByTorneo = new Map<string, number>();
  (grupos ?? []).forEach((g: { torneo_id: string }) => {
    countByTorneo.set(g.torneo_id, (countByTorneo.get(g.torneo_id) ?? 0) + 1);
  });

  const withGrupos = list.map((t) => ({
    ...t,
    grupoCount: countByTorneo.get(t.id) ?? 0,
    parejaCount: 0,
  }));
  return enrichTorneoListWithParejaCounts(withGrupos);
}

async function enrichTorneoListWithParejaCounts(
  list: TorneoExpressListItem[]
): Promise<TorneoExpressListItem[]> {
  if (list.length === 0) return list;
  const ids = list.map((t) => t.id);
  const { data: grupos, error: gErr } = await supabase
    .from("torneo_express_grupos")
    .select("id, torneo_id")
    .in("torneo_id", ids);
  throwIfError(gErr, "fetchTorneosExpress.parejaCounts.grupos");

  const grupoRows = (grupos ?? []) as { id: string; torneo_id: string }[];
  const grupoToTorneo = new Map(
    grupoRows.map((g) => [g.id, g.torneo_id] as const)
  );
  const grupoIds = grupoRows.map((g) => g.id);
  if (grupoIds.length === 0) return list;

  const { data: parejas, error: pErr } = await supabase
    .from("torneo_express_grupo_parejas")
    .select("grupo_id")
    .in("grupo_id", grupoIds);
  throwIfError(pErr, "fetchTorneosExpress.parejaCounts.parejas");

  const countByTorneo = new Map<string, number>();
  (parejas ?? []).forEach((row: { grupo_id: string }) => {
    const torneoId = grupoToTorneo.get(row.grupo_id);
    if (!torneoId) return;
    countByTorneo.set(torneoId, (countByTorneo.get(torneoId) ?? 0) + 1);
  });

  return list.map((t) => ({
    ...t,
    parejaCount: countByTorneo.get(t.id) ?? 0,
  }));
}

export async function finalizeTorneoExpress(
  torneoId: string
): Promise<TorneoExpress> {
  await requireAuthUser();

  const payloads: Record<string, unknown>[] = [
    { estado: "finalizado", fecha_fin: new Date().toISOString() },
    { estado: "finalizado" },
  ];

  let lastError: { message: string } | null = null;
  for (const payload of payloads) {
    const { data, error } = await supabase
      .from("torneo_express")
      .update(payload)
      .eq("id", torneoId)
      .select()
      .single();
    if (!error && data) return data as TorneoExpress;
    lastError = error;
    if (
      isMissingColumnError(error, "torneo_express", "fecha_fin") ||
      (error?.code === "PGRST204" &&
        typeof error.message === "string" &&
        error.message.includes("fecha_fin"))
    ) {
      continue;
    }
    throwIfError(error, "finalizeTorneoExpress");
  }

  throw new Error(
    `No se pudo finalizar el torneo: ${lastError?.message ?? "sin detalle"}`
  );
}

export async function fetchTorneoExpress(
  torneoId: string,
  usePublicClient = false
): Promise<TorneoExpress | null> {
  const client = usePublicClient ? readClient : supabase;
  const { data, error } = await client
    .from("torneo_express")
    .select("*")
    .eq("id", torneoId)
    .maybeSingle();
  throwIfError(error, "fetchTorneoExpress");
  return data as TorneoExpress | null;
}

async function resolveEventoReglasForTorneo(
  torneo: Pick<TorneoExpress, "evento_id">,
  usePublicClient = false
): Promise<{
  clasificacion_modo: TorneoExpressClasificacionModo;
  partido_formato: TorneoExpressPartidoFormato;
}> {
  const eventoId = torneo.evento_id?.trim();
  if (!eventoId) {
    return {
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    };
  }

  const fromRow = (row: Record<string, unknown>) => ({
    clasificacion_modo: resolveClasificacionModo(
      row.clasificacion_modo == null ? null : String(row.clasificacion_modo)
    ),
    partido_formato: resolvePartidoFormato(
      row.partido_formato == null ? null : String(row.partido_formato)
    ),
  });

  if (usePublicClient) {
    const published = await anonRestGet<Record<string, unknown>>(
      "torneo_express_evento",
      {
        id: `eq.${eventoId}`,
        select: "clasificacion_modo,partido_formato",
      }
    );
    if (published?.[0]) return fromRow(published[0]);
  }

  const client = usePublicClient ? readClient : supabase;
  const { data, error } = await client
    .from("torneo_express_evento")
    .select("clasificacion_modo, partido_formato")
    .eq("id", eventoId)
    .maybeSingle();
  if (error || !data) {
    return {
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    };
  }
  return fromRow(data as Record<string, unknown>);
}

export async function fetchTorneoExpressBundle(
  torneoId: string,
  usePublicClient = false
): Promise<TorneoExpressBundle | null> {
  const client = usePublicClient ? readClient : supabase;
  const torneo = await fetchTorneoExpress(torneoId, usePublicClient);
  if (!torneo) return null;

  const eventoReglas = await resolveEventoReglasForTorneo(torneo, usePublicClient);

  const { data: grupos, error: gErr } = await client
    .from("torneo_express_grupos")
    .select("*")
    .eq("torneo_id", torneoId)
    .order("orden", { ascending: true });
  throwIfError(gErr, "fetchTorneoExpressBundle.grupos");

  const grupoList = (grupos ?? []) as TorneoExpressGrupo[];
  const grupoIds = grupoList.map((g) => g.id);

  let eliminatoriaPartidos = await fetchEliminatoriaPartidos(
    torneoId,
    usePublicClient
  );

  if (
    !usePublicClient &&
    torneo.fase_torneo === "eliminatoria" &&
    torneo.fase_eliminacion
  ) {
    await ensureTercerLugarPartidoSiAplica(
      torneoId,
      torneo,
      eliminatoriaPartidos
    );
    eliminatoriaPartidos = await fetchEliminatoriaPartidos(torneoId);
  }

  if (grupoIds.length === 0) {
    return {
      torneo,
      grupos: grupoList,
      parejasPorGrupo: {},
      partidosPorGrupo: {},
      eliminatoriaPartidos,
      ...eventoReglas,
    };
  }

  const { data: parejasRows, error: pErr } = await client
    .from("torneo_express_grupo_parejas")
    .select("*")
    .in("grupo_id", grupoIds);
  throwIfError(pErr, "fetchTorneoExpressBundle.grupo_parejas");

  const partidosRows = await fetchPartidosForGrupoIds(client, grupoIds);

  const parejasPorGrupo: Record<string, TorneoExpressGrupoPareja[]> = {};
  const partidosPorGrupo: Record<string, TorneoExpressPartido[]> = {};
  const allParejaIds: string[] = [];

  grupoIds.forEach((id) => {
    parejasPorGrupo[id] = [];
    partidosPorGrupo[id] = [];
  });

  (parejasRows ?? []).forEach((row) => {
    const p = row as TorneoExpressGrupoPareja;
    if (!parejasPorGrupo[p.grupo_id]) parejasPorGrupo[p.grupo_id] = [];
    parejasPorGrupo[p.grupo_id].push(p);
    allParejaIds.push(p.pareja_id);
  });

  const rosters = await fetchPairRostersByIds(allParejaIds, client);
  Object.keys(parejasPorGrupo).forEach((grupoId) => {
    parejasPorGrupo[grupoId] = enrichParejasWithLabels(
      parejasPorGrupo[grupoId],
      rosters
    );
  });

  partidosRows.forEach((m) => {
    if (!partidosPorGrupo[m.grupo_id]) partidosPorGrupo[m.grupo_id] = [];
    partidosPorGrupo[m.grupo_id].push(m);
  });

  return {
    torneo,
    grupos: grupoList,
    parejasPorGrupo,
    partidosPorGrupo,
    eliminatoriaPartidos,
    ...eventoReglas,
  };
}

export async function fetchEliminatoriaPartidos(
  torneoId: string,
  usePublicClient = false
): Promise<TorneoExpressEliminatoriaPartido[]> {
  const client = usePublicClient ? readClient : supabase;
  const { data, error } = await client
    .from("torneo_express_eliminatoria_partidos")
    .select("*")
    .eq("torneo_id", torneoId)
    .order("ronda", { ascending: true })
    .order("orden", { ascending: true });

  if (error) {
    if (isBracketSchemaError(error)) return [];
    throwIfError(error, "fetchEliminatoriaPartidos");
  }
  return (data ?? []) as TorneoExpressEliminatoriaPartido[];
}

// ---------------------------------------------------------------------------
// Creación (orden: torneo → grupos → parejas → partidos)
// ---------------------------------------------------------------------------

export async function createTorneoExpressWithGroups(input: {
  nombre: string;
  categoria?: string | null;
  sourceTournamentId: string;
  grupos: GrupoAssignmentDraft[];
  /** Parejas visibles en la UI; borra huérfanas del borrador en `pairs`. */
  keepPairIds?: string[];
  schedule: TeCreateScheduleInput;
  /** Si se crea dentro de un evento, evita canchas ya ocupadas por otras categorías. */
  eventoId?: string | null;
}): Promise<string> {
  const user = await requireAuthUser();
  const organizador_id = user.id;

  const { days, courts, durationMinutes } = resolveCreateSchedule(input.schedule);

  const keepPairIds =
    input.keepPairIds?.length
      ? input.keepPairIds
      : input.grupos.flatMap((g) => g.parejaIds);
  const pairsFromDb = await pruneDraftPairsForTournament(
    input.sourceTournamentId,
    keepPairIds
  );

  if (pairsFromDb.length === 0) {
    throw new Error(
      "La reta no tiene parejas en la tabla pairs. Crea parejas antes de continuar."
    );
  }
  const validPairIds = new Set(pairsFromDb.map((p) => p.id));

  for (const g of input.grupos) {
    if (g.parejaIds.length < 2) {
      throw new Error(`El grupo "${g.nombre}" debe tener al menos 2 parejas.`);
    }
    for (const pid of g.parejaIds) {
      if (!validPairIds.has(pid)) {
        throw new Error(
          `Pareja no válida para esta reta. Recarga y vuelve a asignar parejas.`
        );
      }
    }
  }

  const draftMatches = buildDraftScheduleMatches(input.grupos);
  const eventoId = input.eventoId?.trim() || null;
  const occupiedCourtSlots = eventoId
    ? courtSlotsFromPartidos(await fetchCourtCheckPartidosForEvento(eventoId))
    : [];
  let scheduledMatches;
  try {
    scheduledMatches = assignRoundRobinSchedule({
      matches: draftMatches,
      courts,
      days,
      durationMinutes,
      occupiedCourtSlots,
    });
    validateScheduleInvariants(draftMatches, scheduledMatches);
  } catch (err) {
    if (err instanceof ScheduleInvariantError) {
      throw new Error(err.message);
    }
    throw err;
  }

  await assertScheduleColumnsAvailableForCreate();

  const scheduledByGroupKey = new Map<number, typeof scheduledMatches>();
  for (const match of scheduledMatches) {
    const list = scheduledByGroupKey.get(match.groupKey) ?? [];
    list.push(match);
    scheduledByGroupKey.set(match.groupKey, list);
  }

  // Paso 1: torneo_express
  const torneoRow = await insertTorneoExpressRow(
    input.nombre.trim(),
    organizador_id,
    input.categoria
  );
  const torneoId = torneoRow.id;
  if (!torneoId) {
    throw new Error("Error en insert torneo_express: no se recibió id");
  }

  for (const draft of input.grupos) {
    // Paso 2: grupo
    const { data: grupoRow, error: grupoErr } = await supabase
      .from("torneo_express_grupos")
      .insert({
        torneo_id: torneoId,
        nombre: draft.nombre,
        orden: draft.orden,
      })
      .select()
      .single();
    throwIfError(grupoErr, `insert torneo_express_grupos (${draft.nombre})`);

    const grupoId = (grupoRow as TorneoExpressGrupo).id;
    if (!grupoId) {
      throw new Error(
        `Error en insert torneo_express_grupos (${draft.nombre}): no se recibió id`
      );
    }

    // Paso 3: parejas del grupo (solo grupo_id + pareja_id)
    for (const parejaId of draft.parejaIds) {
      const { error: parejaErr } = await supabase
        .from("torneo_express_grupo_parejas")
        .insert({
          grupo_id: grupoId,
          pareja_id: parejaId,
        });
      throwIfError(
        parejaErr,
        `insert torneo_express_grupo_parejas (grupo ${draft.nombre})`
      );
    }

    // Paso 4: partidos programados (round robin pre-calculado)
    const groupScheduled = scheduledByGroupKey.get(draft.orden) ?? [];
    const partidoRows: PartidoScheduledInsertRow[] = groupScheduled.map((m) => ({
      grupo_id: grupoId,
      pareja_local_id: m.parejaLocalId,
      pareja_visitante_id: m.parejaVisitanteId,
      estado: "pendiente",
      orden: m.orden,
      ronda: m.ronda,
      cancha: normalizeCanchaForSave(m.cancha!),
      programado_en: m.programado_en!,
    }));
    await insertScheduledPartidosRows(partidoRows, draft.nombre);
  }

  return torneoId;
}

// ---------------------------------------------------------------------------
// Resultados
// ---------------------------------------------------------------------------

export const TORNEO_CERRADO_RESULTADO_MSG =
  "Este torneo ya fue cerrado. Para modificar resultados primero debe reabrirse.";

export const SETS_RESULTADO_MISSING_MSG =
  "La base de datos no tiene habilitado el soporte multi-set de Torneo Express.";

/** True si el torneo no admite más correcciones de resultados. */
export function isTorneoExpressClosed(torneo: {
  fase_torneo?: string | null;
  estado?: string | null;
}): boolean {
  return torneo.fase_torneo === "cerrado" || torneo.estado === "finalizado";
}

async function assertTorneoExpressNotClosed(torneoId: string): Promise<void> {
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo) {
    throw new Error("Torneo no encontrado");
  }
  if (isTorneoExpressClosed(torneo)) {
    throw new Error(TORNEO_CERRADO_RESULTADO_MSG);
  }
}

function throwIfSetsResultadoColumnMissing(
  error: { code?: string; message?: string } | null,
  table: "torneo_express_partidos" | "torneo_express_eliminatoria_partidos"
): void {
  if (error && isMissingColumnError(error, table, "sets_resultado")) {
    throw new Error(SETS_RESULTADO_MISSING_MSG);
  }
}

interface ApplyTorneoExpressGrupoResultadoRpcResult {
  ok: boolean;
  status?: "updated" | "unchanged";
  error?: string;
  partido_id?: string;
  grupo_id?: string;
  torneo_id?: string;
  puntos_local?: number | null;
  puntos_visitante?: number | null;
  sets_resultado?: PartidoSetScore[] | null;
}

/** Conflicto explícito: otro guardado ya cerró este partido con otro resultado. */
export class TorneoExpressResultadoConflictError extends Error {
  readonly code = "conflict" as const;
  readonly current: {
    puntosLocal: number | null;
    puntosVisitante: number | null;
  };

  constructor(current: { puntosLocal: number | null; puntosVisitante: number | null }) {
    super(
      `Este partido ya tiene resultado (${current.puntosLocal ?? "?"}-${current.puntosVisitante ?? "?"}). ` +
        "Recarga para revisar el marcador actual antes de sobrescribir."
    );
    this.name = "TorneoExpressResultadoConflictError";
    this.current = current;
  }
}

/** El formulario de resultado se abrió con otra composición de pareja. */
export const PAIR_COMPOSITION_CHANGED_MSG =
  "La composición de una pareja cambió mientras capturabas el resultado. Actualizamos la categoría; vuelve a abrir el partido para registrar el marcador.";

export class TorneoExpressComposicionCambiadaError extends Error {
  readonly code = "PAIR_COMPOSITION_CHANGED" as const;

  constructor() {
    super(PAIR_COMPOSITION_CHANGED_MSG);
    this.name = "TorneoExpressComposicionCambiadaError";
  }
}

/**
 * Guardado atómico server-side (BLK-06): RPC con SELECT...FOR UPDATE +
 * ownership + detección de conflicto, mismo patrón usado en Liga (rotativa y
 * parejas fijas) y en la fase eliminatoria de Torneo Express — ver
 * supabase/migrations/0044_torneo_express_categoria_edicion.sql.
 */
async function resolvePartidoFormatoForGrupoPartido(
  partidoId: string
): Promise<TorneoExpressPartidoFormato> {
  try {
    const { data: partido } = await supabase
      .from("torneo_express_partidos")
      .select("grupo_id")
      .eq("id", partidoId)
      .maybeSingle();
    const grupoId = (partido as { grupo_id?: string } | null)?.grupo_id;
    if (!grupoId) return "flexible";

    const { data: grupo } = await supabase
      .from("torneo_express_grupos")
      .select("torneo_id")
      .eq("id", grupoId)
      .maybeSingle();
    const torneoId = (grupo as { torneo_id?: string } | null)?.torneo_id;
    if (!torneoId) return "flexible";

    const torneo = await fetchTorneoExpress(torneoId);
    if (!torneo) return "flexible";
    const reglas = await resolveEventoReglasForTorneo(torneo);
    return reglas.partido_formato;
  } catch {
    return "flexible";
  }
}

export async function savePartidoResultado(
  partidoId: string,
  sets: PartidoSetScore[],
  expectedPairs: ExpectedPairs,
  force = false
): Promise<TorneoExpressPartido> {
  await requireAuthUser();

  const partidoFormato = await resolvePartidoFormatoForGrupoPartido(partidoId);
  const validationOpts = { partidoFormato };
  const validation = getSetsValidationMessage(sets, validationOpts);
  const payload = buildPersistPayload(sets, validationOpts);
  if (!payload || validation) {
    throw new Error(
      validation ??
        "Completa todos los sets y asegúrate de que haya un ganador"
    );
  }

  const { data, error: rpcErr } = await supabase.rpc(
    "apply_torneo_express_grupo_resultado",
    {
      p_partido_id: partidoId,
      p_puntos_local: payload.puntos_local,
      p_puntos_visitante: payload.puntos_visitante,
      p_ganador_side: payload.ganadorSide ?? "empate",
      p_sets_resultado: payload.sets_resultado,
      p_force: force,
      p_expected_pairs: expectedPairs,
    }
  );

  if (rpcErr) throw new Error(rpcErr.message);

  const result = data as ApplyTorneoExpressGrupoResultadoRpcResult | null;
  if (!result) throw new Error("Respuesta inválida del servidor.");

  if (!result.ok) {
    if (result.error === "not_found") {
      throw new Error("Partido no encontrado.");
    }
    if (result.error === "invalid_score") {
      throw new Error(
        "No se pudo guardar ese marcador. Revisa el resultado e inténtalo de nuevo."
      );
    }
    if (result.error === "torneo_cerrado") {
      throw new Error(TORNEO_CERRADO_RESULTADO_MSG);
    }
    if (result.error === "PAIR_COMPOSITION_CHANGED") {
      throw new TorneoExpressComposicionCambiadaError();
    }
    if (result.error === "conflict") {
      throw new TorneoExpressResultadoConflictError({
        puntosLocal: result.puntos_local ?? null,
        puntosVisitante: result.puntos_visitante ?? null,
      });
    }
    throw new Error(result.error ?? "No se pudo guardar el resultado.");
  }

  if (result.status !== "unchanged") {
    if (payload.ganadorSide) {
      void import("../lib/rivieraJugadores/aplicarRatingPartido").then(
        ({ aplicarRatingTorneoExpressGrupoPartido }) =>
          aplicarRatingTorneoExpressGrupoPartido(
            partidoId,
            payload.puntos_local,
            payload.puntos_visitante
          ).catch((e) => console.warn("[rating] torneo express grupo:", e))
      );
    }
  }

  const fresh = await fetchPartidoResultadoById(partidoId);
  if (!fresh) {
    throw new Error("No se pudo recargar el partido tras guardar el resultado");
  }
  return fresh;
}

type ResetTorneoExpressGrupoPartidoRpcResult = {
  ok: boolean;
  status?: string;
  error?: string;
  partido_id?: string;
};

function isMissingResetGrupoPartidoRpc(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    msg.includes("reset_torneo_express_grupo_partido") ||
    msg.includes("could not find the function")
  );
}

async function assertGrupoPartidoResetable(partidoId: string): Promise<void> {
  const { data: partido, error: partidoErr } = await supabase
    .from("torneo_express_partidos")
    .select("grupo_id")
    .eq("id", partidoId)
    .maybeSingle();
  throwIfError(partidoErr, "fetch partido para borrar resultado");
  const grupoId = (partido as { grupo_id?: string } | null)?.grupo_id;
  if (!grupoId) throw new Error("Partido no encontrado.");

  const { data: grupo, error: grupoErr } = await supabase
    .from("torneo_express_grupos")
    .select("torneo_id")
    .eq("id", grupoId)
    .maybeSingle();
  throwIfError(grupoErr, "fetch grupo para borrar resultado");
  const torneoId = (grupo as { torneo_id?: string } | null)?.torneo_id;
  if (!torneoId) throw new Error("Partido no encontrado.");

  const { data: torneo, error: torneoErr } = await supabase
    .from("torneo_express")
    .select("fase_torneo, estado")
    .eq("id", torneoId)
    .maybeSingle();
  throwIfError(torneoErr, "fetch categoría para borrar resultado");
  if (!torneo) throw new Error("Partido no encontrado.");
  if (isTorneoExpressClosed(torneo)) {
    throw new Error(TORNEO_CERRADO_RESULTADO_MSG);
  }
  if ((torneo as { fase_torneo?: string | null }).fase_torneo !== "grupos") {
    throw new Error(
      "No se puede borrar el resultado: la fase de grupos ya no está abierta."
    );
  }
}

export async function resetPartidoResultado(
  partidoId: string
): Promise<TorneoExpressPartido> {
  await requireAuthUser();

  const { data, error: rpcErr } = await supabase.rpc(
    "reset_torneo_express_grupo_partido",
    { p_partido_id: partidoId }
  );

  if (rpcErr && !isMissingResetGrupoPartidoRpc(rpcErr)) {
    throw new Error(rpcErr.message);
  }

  if (!rpcErr) {
    const result = data as ResetTorneoExpressGrupoPartidoRpcResult | null;
    if (!result) throw new Error("Respuesta inválida del servidor.");
    if (!result.ok) {
      if (result.error === "not_found") {
        throw new Error("Partido no encontrado.");
      }
      if (result.error === "torneo_cerrado") {
        throw new Error(TORNEO_CERRADO_RESULTADO_MSG);
      }
      if (result.error === "group_not_editable") {
        throw new Error(
          "No se puede borrar el resultado: la fase de grupos ya no está abierta."
        );
      }
      throw new Error(result.error ?? "No se pudo borrar el resultado.");
    }
  } else {
    await assertGrupoPartidoResetable(partidoId);
    const { error: updateErr } = await supabase
      .from("torneo_express_partidos")
      .update({
        puntos_local: null,
        puntos_visitante: null,
        sets_resultado: null,
        ganador_id: null,
        estado: "pendiente",
      })
      .eq("id", partidoId);
    if (updateErr) throw new Error(updateErr.message);
  }

  const fresh = await fetchPartidoResultadoById(partidoId);
  if (!fresh) {
    throw new Error("No se pudo recargar el partido tras borrar el resultado");
  }
  return fresh;
}

async function fetchPartidoResultadoById(
  partidoId: string
): Promise<TorneoExpressPartido | null> {
  const { data, error } = await supabase
    .from("torneo_express_partidos")
    .select("*")
    .eq("id", partidoId)
    .maybeSingle();
  throwIfError(error, "fetch partido tras guardar resultado");
  return (data as TorneoExpressPartido) ?? null;
}

export class PartidosOrdenColumnMissingError extends Error {
  constructor() {
    super(PARTIDOS_EXTRAS_MIGRATION_HINT);
    this.name = "PartidosOrdenColumnMissingError";
  }
}

export class PartidosCanchaColumnMissingError extends Error {
  constructor() {
    super(PARTIDOS_EXTRAS_MIGRATION_HINT);
    this.name = "PartidosCanchaColumnMissingError";
  }
}

export class PartidosProgramadoColumnMissingError extends Error {
  constructor() {
    super(PARTIDOS_EXTRAS_MIGRATION_HINT);
    this.name = "PartidosProgramadoColumnMissingError";
  }
}

export { PARTIDO_CANCHA_OCUPADA_MSG };

type CourtScopeTorneo = { id: string; categoria: string | null };

function categoriaLabelForCourtScope(
  categoria: string | null | undefined
): string {
  return formatTorneoExpressCategoria(categoria) || "Sin categoría";
}

async function resolveCourtScopeTorneos(
  torneoId: string
): Promise<CourtScopeTorneo[]> {
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo) return [];

  const eventoId = torneo.evento_id?.trim();
  if (!eventoId) {
    return [{ id: torneo.id, categoria: torneo.categoria ?? null }];
  }

  const { data, error } = await supabase
    .from("torneo_express")
    .select("id, categoria")
    .eq("evento_id", eventoId);
  if (error && isMissingColumnError(error, "torneo_express", "evento_id")) {
    return [{ id: torneo.id, categoria: torneo.categoria ?? null }];
  }
  throwIfError(error, "resolveCourtScopeTorneos");

  const rows = (data ?? []) as Array<{ id: string; categoria?: string | null }>;
  if (rows.length === 0) {
    return [{ id: torneo.id, categoria: torneo.categoria ?? null }];
  }
  return rows.map((row) => ({
    id: row.id,
    categoria: row.categoria ?? null,
  }));
}

async function loadCourtCheckPartidosForTorneos(
  torneos: CourtScopeTorneo[]
): Promise<TeCourtCheckPartido[]> {
  if (torneos.length === 0) return [];

  const torneoIds = torneos.map((t) => t.id);
  const labelByTorneo = new Map(
    torneos.map((t) => [t.id, categoriaLabelForCourtScope(t.categoria)])
  );

  const { data: grupos, error: gruposErr } = await supabase
    .from("torneo_express_grupos")
    .select("id, torneo_id")
    .in("torneo_id", torneoIds);
  throwIfError(gruposErr, "loadCourtCheckPartidos.grupos");

  const grupoToTorneo = new Map<string, string>();
  for (const row of grupos ?? []) {
    const g = row as { id: string; torneo_id: string };
    grupoToTorneo.set(g.id, g.torneo_id);
  }
  const grupoIds = Array.from(grupoToTorneo.keys());
  const grupoPartidos =
    grupoIds.length > 0
      ? await fetchPartidosForGrupoIds(supabase, grupoIds)
      : [];

  let elimPartidos: TorneoExpressEliminatoriaPartido[] = [];
  const { data: elimRows, error: elimErr } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select("*")
    .in("torneo_id", torneoIds);
  if (elimErr) {
    if (!isBracketSchemaError(elimErr)) {
      throwIfError(elimErr, "loadCourtCheckPartidos.eliminatoria");
    }
  } else {
    elimPartidos = (elimRows ?? []) as TorneoExpressEliminatoriaPartido[];
  }

  const pairIds = new Set<string>();
  for (const p of grupoPartidos) {
    if (p.pareja_local_id) pairIds.add(p.pareja_local_id);
    if (p.pareja_visitante_id) pairIds.add(p.pareja_visitante_id);
  }
  for (const p of elimPartidos) {
    if (p.pareja_local_id) pairIds.add(p.pareja_local_id);
    if (p.pareja_visitante_id) pairIds.add(p.pareja_visitante_id);
  }
  const pairLabels = await fetchPairLabelsByIds(Array.from(pairIds));

  const out: TeCourtCheckPartido[] = [];

  for (const partido of grupoPartidos) {
    const torneoId = grupoToTorneo.get(partido.grupo_id) ?? "";
    out.push(
      withCourtCheckMeta(partido, {
        categoriaLabel: labelByTorneo.get(torneoId) ?? "Sin categoría",
        parejaLocalLabel:
          pairLabels.get(partido.pareja_local_id) ?? "Pareja",
        parejaVisitanteLabel:
          pairLabels.get(partido.pareja_visitante_id) ?? "Pareja",
        source: "grupo",
        torneoId,
      })
    );
  }

  for (const partido of elimPartidos) {
    const torneoId = partido.torneo_id;
    out.push(
      eliminatoriaAsCourtCheckPartido(partido, {
        categoriaLabel: labelByTorneo.get(torneoId) ?? "Sin categoría",
        parejaLocalLabel: partido.pareja_local_id
          ? pairLabels.get(partido.pareja_local_id) ?? "Pareja"
          : "Por definir",
        parejaVisitanteLabel: partido.pareja_visitante_id
          ? pairLabels.get(partido.pareja_visitante_id) ?? "Pareja"
          : "Por definir",
        source: "eliminatoria",
        torneoId,
      })
    );
  }

  return out;
}

/**
 * Partidos programados del torneo y, si pertenece a un evento,
 * de todas las categorías hermanas (grupos + eliminatoria).
 */
export async function fetchCourtCheckPartidosForTorneo(
  torneoId: string
): Promise<TeCourtCheckPartido[]> {
  const torneos = await resolveCourtScopeTorneos(torneoId);
  return loadCourtCheckPartidosForTorneos(torneos);
}

/** Partidos programados de todas las categorías de un evento. */
export async function fetchCourtCheckPartidosForEvento(
  eventoId: string
): Promise<TeCourtCheckPartido[]> {
  const trimmed = eventoId.trim();
  if (!trimmed) return [];

  const { data, error } = await supabase
    .from("torneo_express")
    .select("id, categoria")
    .eq("evento_id", trimmed);
  if (error && isMissingColumnError(error, "torneo_express", "evento_id")) {
    return [];
  }
  throwIfError(error, "fetchCourtCheckPartidosForEvento");

  const torneos = ((data ?? []) as Array<{ id: string; categoria?: string | null }>).map(
    (row) => ({
      id: row.id,
      categoria: row.categoria ?? null,
    })
  );
  return loadCourtCheckPartidosForTorneos(torneos);
}

async function fetchTorneoPartidosForConflictCheck(
  partidoId: string
): Promise<TeCourtCheckPartido[]> {
  const { data: partidoRow, error: partidoErr } = await supabase
    .from("torneo_express_partidos")
    .select("grupo_id")
    .eq("id", partidoId)
    .maybeSingle();
  throwIfError(partidoErr, "fetch partido for court conflict");
  if (!partidoRow?.grupo_id) return [];

  const { data: grupoRow, error: grupoErr } = await supabase
    .from("torneo_express_grupos")
    .select("torneo_id")
    .eq("id", partidoRow.grupo_id)
    .maybeSingle();
  throwIfError(grupoErr, "fetch grupo for court conflict");
  if (!grupoRow?.torneo_id) return [];

  return fetchCourtCheckPartidosForTorneo(String(grupoRow.torneo_id));
}

async function fetchEliminatoriaPartidosForConflictCheck(
  partidoId: string
): Promise<TeCourtCheckPartido[]> {
  const { data: partidoRow, error: partidoErr } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select("torneo_id")
    .eq("id", partidoId)
    .maybeSingle();
  if (isBracketSchemaError(partidoErr)) {
    return [];
  }
  throwIfError(partidoErr, "fetch elim for court conflict");
  if (!partidoRow?.torneo_id) return [];
  return fetchCourtCheckPartidosForTorneo(String(partidoRow.torneo_id));
}

function throwCourtOccupied(conflict: TorneoExpressPartido | TeCourtCheckPartido): never {
  throw new Error(formatCourtOccupiedError(conflict));
}

async function updateCourtFieldBySource(
  partidoId: string,
  source: "grupo" | "eliminatoria",
  patch: { cancha?: string; programado_en?: string | null }
): Promise<void> {
  const table =
    source === "eliminatoria"
      ? "torneo_express_eliminatoria_partidos"
      : "torneo_express_partidos";
  const { error } = await supabase.from(table).update(patch).eq("id", partidoId);
  if (source === "eliminatoria" && isBracketSchemaError(error)) {
    throw new BracketSchemaMissingError();
  }
  if (
    error &&
    patch.cancha !== undefined &&
    isMissingColumnError(error, table, "cancha")
  ) {
    if (source === "grupo") partidosCanchaColumnKnown = false;
    throw new PartidosCanchaColumnMissingError();
  }
  if (
    error &&
    patch.programado_en !== undefined &&
    isMissingColumnError(error, table, "programado_en")
  ) {
    if (source === "grupo") partidosProgramadoColumnKnown = false;
    throw new PartidosProgramadoColumnMissingError();
  }
  throwIfError(error, `update ${table} court field`);
}

function occupiedSlotsExcluding(
  partidos: TeCourtCheckPartido[],
  excludeIds: ReadonlySet<string>
): TeOccupiedCourtSlot[] {
  return courtSlotsFromPartidos(partidos, { excludeIds });
}

export async function savePartidoCancha(
  partidoId: string,
  cancha: string | null
): Promise<TorneoExpressPartido> {
  await requireAuthUser();

  const disponible = await checkPartidosCanchaColumnAvailable();
  if (!disponible) {
    throw new PartidosCanchaColumnMissingError();
  }

  const value = normalizeCanchaForSave(cancha ?? "");
  const torneoPartidos = await fetchTorneoPartidosForConflictCheck(partidoId);
  const currentPartido = torneoPartidos.find((p) => p.id === partidoId);

  if (!currentPartido) {
    const { data: fallback, error: fallbackErr } = await supabase
      .from("torneo_express_partidos")
      .select("*")
      .eq("id", partidoId)
      .maybeSingle();
    throwIfError(fallbackErr, "fetch partido cancha");
    if (!fallback) {
      throw new Error("Partido no encontrado");
    }
    const { data, error } = await supabase
      .from("torneo_express_partidos")
      .update({ cancha: value })
      .eq("id", partidoId)
      .select()
      .single();
    if (error) {
      if (isMissingColumnError(error, "torneo_express_partidos", "cancha")) {
        partidosCanchaColumnKnown = false;
        throw new PartidosCanchaColumnMissingError();
      }
      throwIfError(error, "update cancha torneo_express_partidos");
    }
    if (!data) {
      throw new Error("Error en update cancha: sin datos");
    }
    return data as TorneoExpressPartido;
  }

  let plan: CanchaChangePlan;
  try {
    plan = planCanchaChange(currentPartido, value, torneoPartidos);
  } catch (e) {
    if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
      const hit = findPartidoCourtSlotConflict(
        partidoId,
        partidoScheduleIso(currentPartido),
        value,
        torneoPartidos
      );
      if (hit) throwCourtOccupied(hit);
    }
    throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
  }

  if (plan.kind === "noop") {
    return currentPartido;
  }

  if (plan.kind === "swap") {
    const swapWithId = plan.swapWithId;
    const swapCancha = plan.swapCancha;
    const other = torneoPartidos.find((p) => p.id === swapWithId);
    const source = getCourtCheckMeta(other!)?.source ?? "grupo";
    await updateCourtFieldBySource(swapWithId, source, {
      cancha: swapCancha,
    });
  }

  const { data, error } = await supabase
    .from("torneo_express_partidos")
    .update({ cancha: plan.cancha })
    .eq("id", partidoId)
    .select()
    .single();

  if (error) {
    if (isMissingColumnError(error, "torneo_express_partidos", "cancha")) {
      partidosCanchaColumnKnown = false;
      throw new PartidosCanchaColumnMissingError();
    }
    throwIfError(error, "update cancha torneo_express_partidos");
  }
  if (!data) {
    throw new Error("Error en update cancha: sin datos");
  }
  return data as TorneoExpressPartido;
}

export async function savePartidoProgramado(
  partidoId: string,
  programadoEn: string | null
): Promise<TorneoExpressPartido> {
  await requireAuthUser();

  const disponible = await checkPartidosProgramadoColumnAvailable();
  if (!disponible) {
    throw new PartidosProgramadoColumnMissingError();
  }

  if (programadoEn) {
    const { data: current, error: currentErr } = await supabase
      .from("torneo_express_partidos")
      .select("*")
      .eq("id", partidoId)
      .maybeSingle();
    throwIfError(currentErr, "fetch partido programado conflict");
    if (!current) {
      throw new Error("Partido no encontrado");
    }
    const currentPartido = current as TorneoExpressPartido;
    const torneoPartidos = await fetchTorneoPartidosForConflictCheck(partidoId);

    let plan: ProgramadoChangePlan;
    try {
      plan = planProgramadoChange(
        currentPartido,
        programadoEn,
        torneoPartidos
      );
    } catch (e) {
      if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
        const hit = findPartidoCourtSlotConflict(
          partidoId,
          programadoEn,
          currentPartido.cancha,
          torneoPartidos
        );
        if (hit) throwCourtOccupied(hit);
      }
      throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
    }

    if (plan.kind === "noop") {
      return currentPartido;
    }

    if (plan.kind === "swap") {
      const swapWithId = plan.swapWithId;
      const swapProgramadoEn = plan.swapProgramadoEn;
      const other = torneoPartidos.find((p) => p.id === swapWithId);
      const source = getCourtCheckMeta(other!)?.source ?? "grupo";
      await updateCourtFieldBySource(swapWithId, source, {
        programado_en: swapProgramadoEn,
      });
    }

    const { data, error } = await supabase
      .from("torneo_express_partidos")
      .update({ programado_en: plan.programado_en })
      .eq("id", partidoId)
      .select()
      .single();

    if (error) {
      if (
        isMissingColumnError(error, "torneo_express_partidos", "programado_en")
      ) {
        partidosProgramadoColumnKnown = false;
        throw new PartidosProgramadoColumnMissingError();
      }
      throwIfError(error, "update programado_en torneo_express_partidos");
    }
    if (!data) {
      throw new Error("Error en update programado: sin datos");
    }
    return data as TorneoExpressPartido;
  }

  const { data, error } = await supabase
    .from("torneo_express_partidos")
    .update({ programado_en: programadoEn })
    .eq("id", partidoId)
    .select()
    .single();

  if (error) {
    if (isMissingColumnError(error, "torneo_express_partidos", "programado_en")) {
      partidosProgramadoColumnKnown = false;
      throw new PartidosProgramadoColumnMissingError();
    }
    throwIfError(error, "update programado_en torneo_express_partidos");
  }
  if (!data) {
    throw new Error("Error en update programado: sin datos");
  }
  return data as TorneoExpressPartido;
}

export async function savePartidoProgramacion(
  partidoId: string,
  programadoEn: string,
  cancha: string | null
): Promise<TorneoExpressPartido> {
  await requireAuthUser();

  const canchaDisponible = await checkPartidosCanchaColumnAvailable();
  if (!canchaDisponible) {
    throw new PartidosCanchaColumnMissingError();
  }
  const horarioDisponible = await checkPartidosProgramadoColumnAvailable();
  if (!horarioDisponible) {
    throw new PartidosProgramadoColumnMissingError();
  }

  const torneoPartidos = await fetchTorneoPartidosForConflictCheck(partidoId);
  const currentPartido = torneoPartidos.find((p) => p.id === partidoId);
  if (!currentPartido) {
    throw new Error("Partido no encontrado");
  }

  let plan: ScheduleSlotChangePlan;
  try {
    plan = planScheduleSlotChange(
      currentPartido,
      programadoEn,
      cancha ?? "",
      torneoPartidos
    );
  } catch (e) {
    if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
      const hit = findPartidoCourtSlotConflict(
        partidoId,
        programadoEn,
        cancha,
        torneoPartidos
      );
      if (hit) throwCourtOccupied(hit);
    }
    throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
  }

  if (plan.kind === "noop") {
    return currentPartido;
  }

  if (plan.kind === "swap") {
    const swap = plan;
    const other = torneoPartidos.find((p) => p.id === swap.swapWithId);
    const source = getCourtCheckMeta(other!)?.source ?? "grupo";
    await updateCourtFieldBySource(swap.swapWithId, source, {
      cancha: swap.swapCancha,
      programado_en: swap.swapProgramadoEn,
    });
  }

  const { data, error } = await supabase
    .from("torneo_express_partidos")
    .update({
      cancha: plan.cancha,
      programado_en: plan.programado_en,
    })
    .eq("id", partidoId)
    .select()
    .single();

  if (error) {
    if (isMissingColumnError(error, "torneo_express_partidos", "cancha")) {
      partidosCanchaColumnKnown = false;
      throw new PartidosCanchaColumnMissingError();
    }
    if (
      isMissingColumnError(error, "torneo_express_partidos", "programado_en")
    ) {
      partidosProgramadoColumnKnown = false;
      throw new PartidosProgramadoColumnMissingError();
    }
    throwIfError(error, "update programacion torneo_express_partidos");
  }
  if (!data) {
    throw new Error("Error en update programacion: sin datos");
  }
  return data as TorneoExpressPartido;
}

export type GruposRescheduleResult = {
  scheduled: number;
  unscheduled: number;
};

export async function rescheduleTorneoExpressGruposPartidos(
  torneoId: string,
  schedule: TeCreateScheduleInput
): Promise<GruposRescheduleResult> {
  await requireAuthUser();

  const { days, courts, durationMinutes } = resolveCreateSchedule(schedule);

  const [ordenOk, canchaOk, programadoOk] = await Promise.all([
    checkPartidosOrdenColumnAvailable(),
    checkPartidosCanchaColumnAvailable(),
    checkPartidosProgramadoColumnAvailable(),
  ]);
  if (!ordenOk || !canchaOk || !programadoOk) {
    throw new Error(TE_SCHEDULE_COLUMNS_MISSING_MSG);
  }

  const bundle = await fetchTorneoExpressBundle(torneoId);
  if (!bundle) {
    throw new Error("Torneo no encontrado");
  }
  if (bundle.torneo.fase_torneo === "eliminatoria") {
    throw new Error(
      "No se puede reprogramar: la eliminatoria ya comenzó. Reinicia la fase eliminatoria primero."
    );
  }
  if (bundle.torneo.estado === "finalizado") {
    throw new Error("No se puede reprogramar un torneo finalizado.");
  }

  const assignments = buildGrupoAssignmentsFromBundle(bundle);
  if (assignments.length === 0) {
    throw new Error("No hay grupos para reprogramar.");
  }
  if (assignments.some((g) => g.parejaIds.length < 2)) {
    throw new Error("Cada grupo debe tener al menos 2 parejas para reprogramar.");
  }

  const persistedMatches = buildScheduleMatchesFromBundle(
    bundle.grupos,
    bundle.partidosPorGrupo
  );
  if (persistedMatches.length === 0) {
    throw new Error("No hay partidos para reprogramar.");
  }

  const pendingIds = new Set<string>();
  for (const list of Object.values(bundle.partidosPorGrupo)) {
    for (const partido of list) {
      if (partido.estado !== "jugado") pendingIds.add(partido.id);
    }
  }
  if (pendingIds.size === 0) {
    throw new Error("No hay partidos pendientes para reprogramar.");
  }

  const pendingMatches = persistedMatches.filter((match) =>
    pendingIds.has(match.partidoId)
  );

  const eventoScope = await fetchCourtCheckPartidosForTorneo(torneoId);
  const occupiedCourtSlots = occupiedSlotsExcluding(
    eventoScope,
    pendingIds
  );

  let scheduled;
  try {
    scheduled = assignRoundRobinSchedule({
      matches: pendingMatches,
      courts,
      days,
      durationMinutes,
      occupiedCourtSlots,
      allowPartial: true,
    });
    validateScheduleInvariants(pendingMatches, scheduled, { allowPartial: true });
  } catch (e) {
    if (e instanceof ScheduleInvariantError) {
      throw new Error(e.message);
    }
    throw e;
  }

  const updates = mapPersistedScheduleToPartidoUpdates(scheduled);
  const updatedIds = new Set(updates.map((row) => row.partidoId));
  const unscheduledIds = Array.from(pendingIds).filter((id) => !updatedIds.has(id));

  await Promise.all(
    updates.map(async (row) => {
      const payload: {
        programado_en: string;
        cancha: string;
        ronda?: number;
        orden?: number;
      } = {
        programado_en: row.programado_en,
        cancha: row.cancha,
      };
      // ronda/orden solo si la columna orden está disponible (ya validada arriba)
      if (ordenOk) {
        payload.ronda = row.ronda;
        payload.orden = row.orden;
      }
      const { error } = await supabase
        .from("torneo_express_partidos")
        .update(payload)
        .eq("id", row.partidoId);
      if (error) {
        // Fallback: al menos guarda horario/cancha para no bloquear la UI
        const { error: fallbackErr } = await supabase
          .from("torneo_express_partidos")
          .update({
            programado_en: row.programado_en,
            cancha: row.cancha,
          })
          .eq("id", row.partidoId);
        if (fallbackErr) {
          throwIfError(fallbackErr, "reschedule torneo_express_partidos");
        }
      }
    })
  );

  await Promise.all(
    unscheduledIds.map(async (partidoId) => {
      const { error } = await supabase
        .from("torneo_express_partidos")
        .update({ programado_en: null, cancha: null })
        .eq("id", partidoId);
      if (error) {
        throwIfError(error, "clear torneo_express_partidos schedule");
      }
    })
  );

  return {
    scheduled: updates.length,
    unscheduled: unscheduledIds.length,
  };
}

/**
 * Reprograma todos los partidos pendientes de una ronda eliminatoria
 * (octavos, cuartos, semis, final, 3.er lugar).
 */
export async function rescheduleTorneoExpressEliminatoriaRonda(
  torneoId: string,
  ronda: number,
  schedule: TeCreateScheduleInput
): Promise<number> {
  await requireAuthUser();

  const { days, courts, durationMinutes } = resolveCreateSchedule(schedule);

  const bundle = await fetchTorneoExpressBundle(torneoId);
  if (!bundle) {
    throw new Error("Torneo no encontrado");
  }
  if (bundle.torneo.fase_torneo !== "eliminatoria") {
    throw new Error("La categoría no está en fase eliminatoria.");
  }
  if (bundle.torneo.estado === "finalizado") {
    throw new Error("No se puede reprogramar un torneo finalizado.");
  }

  const partidos = bundle.eliminatoriaPartidos ?? [];
  if (eliminatoriaRoundPendingCount(partidos, ronda) === 0) {
    throw new Error("No hay partidos pendientes para reprogramar en esta ronda.");
  }

  const draftMatches = buildEliminatoriaRoundScheduleMatches(partidos, ronda);
  if (draftMatches.length === 0) {
    throw new Error("No hay partidos programables en esta ronda.");
  }

  const jugadoIds = new Set(
    partidos
      .filter((p) => p.ronda === ronda && p.estado === "jugado")
      .map((p) => p.id)
  );
  const rewritingIds = new Set(
    partidos
      .filter((p) => p.ronda === ronda && p.estado !== "jugado" && !p.es_bye)
      .map((p) => p.id)
  );
  const eventoScope = await fetchCourtCheckPartidosForTorneo(torneoId);
  const occupiedCourtSlots = occupiedSlotsExcluding(eventoScope, rewritingIds);

  let scheduled;
  try {
    scheduled = assignRoundRobinSchedule({
      matches: draftMatches,
      courts,
      days,
      durationMinutes,
      occupiedCourtSlots,
    });
    validateScheduleInvariants(draftMatches, scheduled);
  } catch (e) {
    if (e instanceof ScheduleInvariantError) {
      throw new Error(e.message);
    }
    throw e;
  }

  const updates = mapPersistedScheduleToPartidoUpdates(scheduled).filter(
    (row) => !jugadoIds.has(row.partidoId)
  );

  if (updates.length === 0) {
    throw new Error("No hay partidos pendientes para reprogramar en esta ronda.");
  }

  await Promise.all(
    updates.map(async (row) => {
      const { error } = await supabase
        .from("torneo_express_eliminatoria_partidos")
        .update({
          programado_en: row.programado_en,
          cancha: row.cancha,
        })
        .eq("id", row.partidoId)
        .eq("torneo_id", torneoId);
      if (isBracketSchemaError(error)) {
        throw new BracketSchemaMissingError();
      }
      throwIfError(error, "reschedule eliminatoria ronda");
    })
  );

  return updates.length;
}

export async function applyEliminatoriaProjectedSchedule(
  torneoId: string,
  slots: ProjectedEliminatoriaMatchSlot[]
): Promise<number> {
  if (!torneoId.trim() || slots.length === 0) return 0;
  const byKey = new Map(
    slots.map((slot) => [`${slot.ronda}:${slot.cruceIndex}`, slot])
  );
  const { data, error } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select("id, ronda, cruce_index, estado, es_bye")
    .eq("torneo_id", torneoId);
  throwIfError(error, "fetch eliminatoria para horario del evento");
  const updates = (
    (data ?? []) as Array<{
      id: string;
      ronda: number;
      cruce_index: number;
      estado: string;
      es_bye: boolean;
    }>
  )
    .filter((row) => !row.es_bye && row.estado !== "jugado")
    .map((row) => {
      const slot = byKey.get(`${row.ronda}:${row.cruce_index}`);
      if (!slot?.startMs) return null;
      return {
        id: row.id,
        programado_en: new Date(slot.startMs).toISOString(),
        cancha: slot.cancha,
      };
    })
    .filter(
      (
        row
      ): row is { id: string; programado_en: string; cancha: string | null } =>
        row != null
    );

  await Promise.all(
    updates.map(async (row) => {
      const { error: updateErr } = await supabase
        .from("torneo_express_eliminatoria_partidos")
        .update({
          programado_en: row.programado_en,
          cancha: row.cancha,
        })
        .eq("id", row.id)
        .eq("torneo_id", torneoId);
      if (isBracketSchemaError(updateErr)) {
        throw new BracketSchemaMissingError();
      }
      throwIfError(updateErr, "apply horario eliminatoria");
    })
  );
  return updates.length;
}

export async function applyEventoEliminatoriaHorario(
  eventoId: string,
  onlyTorneoId?: string
): Promise<number> {
  const data = await fetchEventoConCategorias(eventoId, false);
  if (!data) return 0;
  const slotsByTorneo = matchSlotsFromFaseTimeline({
    categorias: data.categorias,
    categoriaOrden: data.evento.eliminatoria_categoria_orden,
    startAt: parseEliminatoriaInicio(data.evento.eliminatoria_inicio),
    courts: data.evento.eliminatoria_canchas,
    duraciones: data.evento.eliminatoria_duraciones,
  });
  let stamped = 0;
  for (const cat of data.categorias) {
    if (onlyTorneoId && cat.id !== onlyTorneoId) continue;
    if (cat.fase_torneo !== "eliminatoria") continue;
    stamped += await applyEliminatoriaProjectedSchedule(
      cat.id,
      slotsByTorneo[cat.id] ?? []
    );
  }
  return stamped;
}

/** Estampa horario/cancha tentativos en la eliminatoria de un torneo sin evento. */
export async function applyTorneoEliminatoriaHorario(
  torneoId: string
): Promise<number> {
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo || torneo.evento_id?.trim()) return 0;
  if (torneo.fase_torneo !== "eliminatoria") return 0;
  const startAt = parseEliminatoriaInicio(torneo.eliminatoria_inicio);
  if (!startAt) return 0;
  const { slots } = projectEliminatoriaMatchSlots({
    fase: torneo.fase_eliminacion,
    startAt,
    courts: torneo.eliminatoria_canchas,
    duraciones: torneo.eliminatoria_duraciones,
  });
  return applyEliminatoriaProjectedSchedule(torneo.id, slots);
}

export async function saveTorneoEliminatoriaPlan(
  torneoId: string,
  plan: {
    inicio: string | null;
    canchas: string[];
    duraciones: unknown;
    fase: TorneoExpressFaseEliminacion;
    thirdPlaceMatchEnabled?: boolean;
  }
): Promise<TorneoExpress> {
  const user = await requireAuthUser();
  const id = torneoId.trim();
  if (!id) throw new Error("torneoId inválido");

  const current = await fetchTorneoExpress(id);
  if (!current) throw new Error("Torneo no encontrado");
  if (current.organizador_id !== user.id) {
    throw new Error("No tienes permiso para editar este torneo");
  }

  const payload: Record<string, unknown> = {
    eliminatoria_inicio: plan.inicio,
    eliminatoria_canchas: plan.canchas.length > 0 ? plan.canchas : null,
    eliminatoria_duraciones: plan.duraciones,
  };
  const faseTorneo = String(current.fase_torneo ?? "grupos");
  if (faseTorneo !== "eliminatoria" && faseTorneo !== "cerrado") {
    payload.fase_eliminacion = plan.fase;
  }
  if (plan.thirdPlaceMatchEnabled !== undefined && faseTorneo !== "cerrado") {
    const existingSlots = parseBracketSlotsDocument(current.bracket_slots).slots;
    payload.bracket_slots = serializeBracketSlotsDocument(
      existingSlots,
      plan.thirdPlaceMatchEnabled
    );
  }

  const { data, error } = await supabase
    .from("torneo_express")
    .update(payload)
    .eq("id", id)
    .select()
    .single();
  if (
    error &&
    (isMissingColumnError(error, "torneo_express", "eliminatoria_inicio") ||
      isMissingColumnError(error, "torneo_express", "eliminatoria_canchas") ||
      isMissingColumnError(error, "torneo_express", "eliminatoria_duraciones"))
  ) {
    throw new Error(
      "Falta aplicar la migración 0182_torneo_express_eliminatoria_horario.sql en la base de datos."
    );
  }
  throwIfError(error, "saveTorneoEliminatoriaPlan");
  if (!data) throw new Error("No se pudo guardar la eliminatoria.");

  await applyTorneoEliminatoriaHorario(id);
  return data as TorneoExpress;
}

export async function saveGrupoNombre(
  grupoId: string,
  nombre: string
): Promise<TorneoExpressGrupo> {
  const user = await requireAuthUser();
  const trimmed = nombre.trim();
  if (!trimmed) {
    throw new Error("El nombre del grupo no puede estar vacío");
  }
  if (trimmed.length > 80) {
    throw new Error("El nombre del grupo es demasiado largo (máx. 80 caracteres)");
  }

  const { data: grupo, error: gErr } = await supabase
    .from("torneo_express_grupos")
    .select("id, torneo_id, nombre")
    .eq("id", grupoId)
    .maybeSingle();
  throwIfError(gErr, "saveGrupoNombre.fetch");
  if (!grupo) {
    throw new Error("Grupo no encontrado");
  }

  const { data: torneo, error: tErr } = await supabase
    .from("torneo_express")
    .select("organizador_id")
    .eq("id", grupo.torneo_id)
    .maybeSingle();
  throwIfError(tErr, "saveGrupoNombre.torneo");
  if (!torneo || torneo.organizador_id !== user.id) {
    throw new Error("No tienes permiso para editar este grupo");
  }

  const { data: siblings, error: sErr } = await supabase
    .from("torneo_express_grupos")
    .select("id, nombre")
    .eq("torneo_id", grupo.torneo_id)
    .neq("id", grupoId);
  throwIfError(sErr, "saveGrupoNombre.siblings");

  const duplicate = (siblings ?? []).some(
    (row: { nombre: string }) =>
      row.nombre.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Ya existe un grupo llamado «${trimmed}» en este torneo`);
  }

  const { data, error } = await supabase
    .from("torneo_express_grupos")
    .update({ nombre: trimmed })
    .eq("id", grupoId)
    .select()
    .single();
  throwIfError(error, "saveGrupoNombre.update");
  if (!data) {
    throw new Error("No se pudo actualizar el nombre del grupo");
  }
  return data as TorneoExpressGrupo;
}

export async function saveTorneoExpressCategoria(
  torneoId: string,
  categoria: string
): Promise<TorneoExpress> {
  const user = await requireAuthUser();
  const trimmed = categoria.trim();
  if (!trimmed) {
    throw new Error("La categoría no puede estar vacía");
  }
  if (trimmed.length > 80) {
    throw new Error(
      "El nombre de la categoría es demasiado largo (máx. 80 caracteres)"
    );
  }

  const { data: torneo, error: tErr } = await supabase
    .from("torneo_express")
    .select("id, organizador_id, evento_id, categoria")
    .eq("id", torneoId)
    .maybeSingle();
  throwIfError(tErr, "saveTorneoExpressCategoria.fetch");
  if (!torneo) {
    throw new Error("Categoría no encontrada");
  }
  if (torneo.organizador_id !== user.id) {
    throw new Error("No tienes permiso para editar esta categoría");
  }

  const current = (torneo.categoria as string | null)?.trim() ?? "";
  if (current.toLowerCase() === trimmed.toLowerCase()) {
    const { data: full, error: fErr } = await supabase
      .from("torneo_express")
      .select("*")
      .eq("id", torneoId)
      .single();
    throwIfError(fErr, "saveTorneoExpressCategoria.refetch");
    if (!full) throw new Error("Categoría no encontrada");
    return full as TorneoExpress;
  }

  if (torneo.evento_id) {
    const { data: siblings, error: sErr } = await supabase
      .from("torneo_express")
      .select("id, categoria")
      .eq("evento_id", torneo.evento_id)
      .neq("id", torneoId);
    throwIfError(sErr, "saveTorneoExpressCategoria.siblings");

    const duplicate = (siblings ?? []).some((row: { categoria?: string | null }) => {
      const other = row.categoria?.trim().toLowerCase() ?? "";
      return other !== "" && other === trimmed.toLowerCase();
    });
    if (duplicate) {
      throw new Error(`Ya existe una categoría «${trimmed}» en este evento`);
    }
  }

  const { data, error } = await supabase
    .from("torneo_express")
    .update({ categoria: trimmed })
    .eq("id", torneoId)
    .select()
    .single();

  if (error && isMissingColumnError(error, "torneo_express", "categoria")) {
    throw new Error(
      "Falta la columna torneo_express.categoria en la base de datos"
    );
  }
  throwIfError(error, "saveTorneoExpressCategoria.update");
  if (!data) {
    throw new Error("No se pudo actualizar la categoría");
  }
  return data as TorneoExpress;
}

/** Plan de cuadro (octavos/cuartos/semis) sin generar partidos. */
export async function saveCategoriaFaseEliminacionPlan(
  torneoId: string,
  fase: TorneoExpressFaseEliminacion
): Promise<TorneoExpress | null> {
  const user = await requireAuthUser();
  const id = torneoId.trim();
  if (!id) throw new Error("torneoId inválido");
  if (fase !== "octavos" && fase !== "cuartos" && fase !== "semifinal") {
    throw new Error("Fase eliminatoria inválida");
  }

  const { data: torneo, error: tErr } = await supabase
    .from("torneo_express")
    .select("id, organizador_id, fase_torneo, fase_eliminacion")
    .eq("id", id)
    .maybeSingle();
  throwIfError(tErr, "saveCategoriaFaseEliminacionPlan.fetch");
  if (!torneo) throw new Error("Categoría no encontrada");
  if (torneo.organizador_id !== user.id) {
    throw new Error("No tienes permiso para editar esta categoría");
  }
  const faseTorneo = String(torneo.fase_torneo ?? "grupos");
  if (faseTorneo === "eliminatoria" || faseTorneo === "cerrado") {
    return null;
  }

  const { data, error } = await supabase
    .from("torneo_express")
    .update({ fase_eliminacion: fase })
    .eq("id", id)
    .select()
    .single();
  throwIfError(error, "saveCategoriaFaseEliminacionPlan.update");
  return (data as TorneoExpress) ?? null;
}

export async function savePartidosOrden(
  updates: Array<{
    id: string;
    orden: number;
    programado_en?: string | null;
    cancha?: string | null;
  }>
): Promise<void> {
  await requireAuthUser();
  if (updates.length === 0) return;

  const disponible = await checkPartidosOrdenColumnAvailable();
  if (!disponible) {
    throw new PartidosOrdenColumnMissingError();
  }

  const results = await Promise.all(
    updates.map(({ id, orden, programado_en, cancha }) => {
      const patch: {
        orden: number;
        programado_en?: string | null;
        cancha?: string | null;
      } = { orden };
      if (programado_en !== undefined) patch.programado_en = programado_en;
      if (cancha !== undefined) patch.cancha = cancha;
      return supabase.from("torneo_express_partidos").update(patch).eq("id", id);
    })
  );

  for (let i = 0; i < results.length; i++) {
    const { error } = results[i];
    if (error) {
      if (isMissingColumnError(error, "torneo_express_partidos", "orden")) {
        partidosOrdenColumnKnown = false;
        throw new PartidosOrdenColumnMissingError();
      }
      throwIfError(error, `update orden partido ${updates[i].id}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Realtime y utilidades
// ---------------------------------------------------------------------------

export type TorneoExpressRealtimeStatus =
  | "SUBSCRIBED"
  | "CHANNEL_ERROR"
  | "TIMED_OUT"
  | "CLOSED";

export function subscribeTorneoExpress(
  torneoId: string,
  grupoIds: string[],
  onChange: () => void,
  onStatusChange?: (status: TorneoExpressRealtimeStatus) => void
): () => void {
  let cancelled = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let ready = false;

  const channel = supabase.channel(
    `torneo-express:${torneoId}:${grupoIds.slice(0, 8).join("-") || "solo"}`
  );

  const handler = () => {
    if (cancelled || !ready) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!cancelled) onChange();
    }, 500);
  };

  grupoIds.forEach((grupoId) => {
    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "torneo_express_partidos",
        filter: `grupo_id=eq.${grupoId}`,
      },
      handler
    );
    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "torneo_express_grupo_parejas",
        filter: `grupo_id=eq.${grupoId}`,
      },
      handler
    );
  });

  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "torneo_express_grupos",
      filter: `torneo_id=eq.${torneoId}`,
    },
    handler
  );

  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "torneo_express_eliminatoria_partidos",
      filter: `torneo_id=eq.${torneoId}`,
    },
    handler
  );

  channel.on(
    "postgres_changes",
    {
      event: "*",
      schema: "public",
      table: "torneo_express",
      filter: `id=eq.${torneoId}`,
    },
    handler
  );

  channel.subscribe((status) => {
    if (cancelled) return;
    if (status === "SUBSCRIBED") {
      setTimeout(() => {
        if (!cancelled) ready = true;
      }, 600);
      onStatusChange?.("SUBSCRIBED");
      return;
    }
    // Degradar sin romper: no hay reintento aquí, la vista sigue funcionando
    // con el bundle ya cargado + polling/recarga manual como respaldo.
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      ready = false;
      onStatusChange?.(status);
    }
  });

  return () => {
    cancelled = true;
    ready = false;
    if (debounceTimer) clearTimeout(debounceTimer);
    supabase.removeChannel(channel);
  };
}

/**
 * Elimina un torneo (categoría) completo vía RPC transaccional -- revierte
 * rating/ledger/totales de sus participaciones antes de borrar el árbol
 * (RANK-002, supabase/fix-rank002-safe-delete-cascade-20260729.sql). El
 * árbol de tablas hijas (grupos/partidos/parejas/notificaciones) se borra
 * solo por ON DELETE CASCADE dentro de la misma RPC -- ya no se hace paso a
 * paso desde aquí.
 */
export async function deleteTorneoExpress(torneoId: string): Promise<void> {
  const user = await requireAuthUser();

  const { data, error } = await supabase.rpc(
    "admin_delete_torneo_express_categoria_cascade",
    { p_organizador_id: user.id, p_torneo_id: torneoId }
  );
  throwIfError(error, "deleteTorneoExpress");

  const status = (data as { status?: string } | null)?.status;
  if (status === "not_found") {
    throw new Error("Torneo no encontrado");
  }
}

/**
 * Elimina el Evento y todas sus categorías hijas (torneo_express + datos deportivos).
 * El FK es ON DELETE SET NULL: por eso las categorías se borran explícitamente primero.
 */
export async function deleteEvento(eventoId: string): Promise<void> {
  const user = await requireAuthUser();
  const id = eventoId.trim();
  if (!id) throw new Error("eventoId inválido");

  const evento = await fetchEventoById(id);
  if (!evento) {
    throw new Error("Evento no encontrado");
  }
  if (evento.organizador_id !== user.id) {
    throw new Error("No tienes permiso para eliminar este evento");
  }

  const { data: categorias, error: catErr } = await supabase
    .from("torneo_express")
    .select("id")
    .eq("evento_id", id);
  if (catErr && isMissingColumnError(catErr, "torneo_express", "evento_id")) {
    // Sin columna: solo borrar el contenedor.
  } else {
    throwIfError(catErr, "deleteEvento.categorias");
    for (const row of categorias ?? []) {
      const catId = String((row as { id?: string }).id ?? "");
      if (catId) await deleteTorneoExpress(catId);
    }
  }

  const { error: delErr } = await supabase
    .from("torneo_express_evento")
    .delete()
    .eq("id", id);

  if (isEventoTableMissing(delErr)) {
    throw new Error(
      "Falta la tabla torneo_express_evento. Ejecuta supabase/torneo-express-evento-fase1.sql"
    );
  }
  throwIfError(delErr, "deleteEvento");
}

/** Vista pública: hub de categorías del Evento (`/eventos/{slug}`). */
export function publicEventoUrl(slug: string): string {
  const s = slug.trim();
  if (!s) return `${window.location.origin}/eventos`;
  return `${window.location.origin}/eventos/${encodeURIComponent(s)}`;
}

export function publicGrupoUrl(torneoId: string, grupoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}/grupo/${grupoId}`;
}

export function publicGeneralUrl(torneoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}/general`;
}

/** Vista pública: tabla de clasificación de cada grupo del torneo. */
export function publicGruposUrl(torneoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}/grupos`;
}

/** Entrada principal pública para compartir con jugadores por WhatsApp (`/torneo-express/:id`). */
export function publicJugadoresUrl(torneoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}`;
}

/** Vista pública: cuadro eliminatorio y partidos. */
export function publicEliminatoriaUrl(torneoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}/eliminatoria`;
}

/** Vista pública: pantalla de canchas para TV / proyector. */
export function publicEnVivoUrl(torneoId: string): string {
  return `${window.location.origin}/torneo-express/${torneoId}/en-vivo`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export class BracketSchemaMissingError extends Error {
  constructor() {
    super(
      "Faltan columnas de fase eliminatoria en Supabase. Revisa el esquema del proyecto."
    );
    this.name = "BracketSchemaMissingError";
  }
}

function isBracketSchemaError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return (
    isMissingColumnError(error, "torneo_express", "fase_torneo") ||
    isMissingColumnError(error, "torneo_express", "bracket_slots") ||
    msg.includes("torneo_express_eliminatoria_partidos") ||
    error.code === "42P01"
  );
}

/** Confirma el cuadro eliminatorio y genera partidos de la primera ronda. */
export async function confirmarFaseEliminatoria(
  torneoId: string,
  fase: BracketFase,
  slots: BracketSlotEntry[],
  thirdPlaceMatchEnabled: boolean = true,
  formatoClasificacion?: FormatoClasificacion
): Promise<TorneoExpress> {
  await requireAuthUser();

  const integrity = validarAntesDeConfirmar(slots);
  if (!integrity.ok) {
    throw new Error(integrity.error);
  }

  const { data: torneoActual, error: versionErr } = await supabase
    .from("torneo_express")
    .select("*")
    .eq("id", torneoId)
    .single();
  throwIfError(versionErr, "confirmarFaseEliminatoria.version");
  const version = resolveBracketAlgorithmVersion(
    (torneoActual as { bracket_algorithm_version?: number | null } | null)
      ?.bracket_algorithm_version
  );
  if (version === 2) {
    const ids = slots
      .filter((slot) => slot.type === "team")
      .map((slot) => (slot.type === "team" ? slot.qualifier.parejaId : ""));
    if (new Set(ids).size !== ids.length) {
      throw new Error("El cuadro tiene una pareja repetida.");
    }
    for (let i = 0; i < slots.length; i += 2) {
      const local = slots[i];
      const visit = slots[i + 1];
      if (
        local?.type === "team" &&
        visit?.type === "team" &&
        local.qualifier.parejaId === visit.qualifier.parejaId
      ) {
        throw new Error("Una pareja no puede enfrentarse a sí misma.");
      }
    }
  }

  const cruces = crucesPrimeraRonda(slots);
  const partidosInsert = cruces
    .map((c, idx) => {
      if (c.esBye && !c.local && !c.visitante) return null;
      const local = c.local;
      const visit = c.visitante;
      const esBye = c.esBye;
      let ganadorId: string | null = null;
      if (esBye) {
        ganadorId = local?.parejaId ?? visit?.parejaId ?? null;
      }
      return {
        torneo_id: torneoId,
        ronda: 1,
        orden: idx + 1,
        cruce_index: c.cruceIndex,
        pareja_local_id: local?.parejaId ?? null,
        pareja_visitante_id: visit?.parejaId ?? null,
        puntos_local: esBye && ganadorId ? 1 : null,
        puntos_visitante: null,
        ganador_id: esBye ? ganadorId : null,
        estado: esBye ? "jugado" : "pendiente",
        es_bye: esBye,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row != null);

  // Transición atómica de fase (BLK-06): evita que dos clics/llamadas
  // concurrentes generen la fase eliminatoria dos veces — solo transiciona
  // si el torneo sigue en 'grupos' en el momento exacto del UPDATE. Ver
  // supabase/migrations/0003_apply_torneo_express_grupo_resultado.sql.
  const { data: transicionData, error: transicionErr } = await supabase.rpc(
    "confirmar_torneo_express_fase_eliminatoria_transicion",
    {
      p_torneo_id: torneoId,
      p_fase_eliminacion: fase as TorneoExpressFaseEliminacion,
      p_bracket_slots: serializeBracketSlotsDocument(
        slots,
        thirdPlaceMatchEnabled,
        formatoClasificacion
      ),
    }
  );

  if (isBracketSchemaError(transicionErr)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(transicionErr, "confirmarFaseEliminatoria.torneo");

  const transicion = transicionData as
    | { ok: boolean; error?: string; torneo_id?: string }
    | null;
  if (!transicion?.ok) {
    if (transicion?.error === "ya_en_eliminatoria") {
      throw new Error(
        "El cuadro eliminatorio ya fue generado (por otra pestaña o guardado simultáneo). Recarga para verlo."
      );
    }
    throw new Error("No se pudo actualizar el torneo");
  }

  const { data: torneo, error: tErr } = await supabase
    .from("torneo_express")
    .select("*")
    .eq("id", torneoId)
    .single();
  throwIfError(tErr, "confirmarFaseEliminatoria.recargar_torneo");
  if (!torneo) throw new Error("No se pudo recargar el torneo");

  await supabase
    .from("torneo_express_eliminatoria_partidos")
    .delete()
    .eq("torneo_id", torneoId);

  if (partidosInsert.length > 0) {
    const { error: pErr } = await supabase
      .from("torneo_express_eliminatoria_partidos")
      .insert(partidosInsert);
    if (isBracketSchemaError(pErr)) {
      throw new BracketSchemaMissingError();
    }
    throwIfError(pErr, "confirmarFaseEliminatoria.partidos");
  }

  const mappedTorneo = torneo as TorneoExpress;
  const eventoId = mappedTorneo.evento_id?.trim();
  if (eventoId) {
    await applyEventoEliminatoriaHorario(eventoId, mappedTorneo.id);
  } else {
    await applyTorneoEliminatoriaHorario(mappedTorneo.id).catch((e) =>
      console.warn("[torneo-express] horario eliminatoria:", e)
    );
  }

  return mappedTorneo;
}

async function cerrarTorneoEliminatoria(torneoId: string): Promise<void> {
  const payloads: Record<string, unknown>[] = [
    {
      fase_torneo: "cerrado",
      estado: "finalizado",
      fecha_fin: new Date().toISOString(),
    },
    { fase_torneo: "cerrado", estado: "finalizado" },
  ];

  for (const payload of payloads) {
    const { error } = await supabase
      .from("torneo_express")
      .update(payload)
      .eq("id", torneoId);
    if (!error) return;
    if (
      isMissingColumnError(error, "torneo_express", "fecha_fin") ||
      (error?.code === "PGRST204" &&
        typeof error.message === "string" &&
        error.message.includes("fecha_fin"))
    ) {
      continue;
    }
    throwIfError(error, "cerrarTorneoEliminatoria");
  }
}

/** Crea el partido por el 3.er lugar cuando las semifinales ya tienen resultado. */
export async function ensureTercerLugarPartidoSiAplica(
  torneoId: string,
  torneo: TorneoExpress,
  partidos: TorneoExpressEliminatoriaPartido[]
): Promise<void> {
  if (!torneo.fase_eliminacion) return;
  const bracketSize = eliminatoriaBracketSize(
    torneo.fase_eliminacion,
    torneo.bracket_slots
  );
  const thirdPlaceEnabled = eliminatoriaThirdPlaceMatchEnabled(
    torneo.bracket_slots
  );
  if (
    !eliminatoriaIncluyeTercerLugar(
      torneo.fase_eliminacion,
      bracketSize,
      thirdPlaceEnabled
    )
  ) {
    return;
  }
  if (partidos.some((p) => isRondaTercerLugar(p.ronda))) return;

  const totalRondas = totalRondasEliminatoria(
    torneo.fase_eliminacion,
    bracketSize
  );
  const semiRonda = totalRondas - 1;
  if (!rondaCompleta(partidos, semiRonda)) return;

  const tercerRow = buildTercerLugarPartido(torneoId, partidos, semiRonda);
  if (!tercerRow) return;

  // FC-03 (Fase C1): antes hacía un INSERT directo sin lock ni dedupe, desde
  // un camino de LECTURA (fetchTorneoExpressBundle) que se dispara en cada
  // carga del bundle -- dos dispositivos cargando justo tras completarse
  // ambas semifinales podían duplicar el partido de 3.er lugar. Se reutiliza
  // el mismo RPC atómico que ya usa saveEliminatoriaResultado (lock del
  // bracket completo + dedupe server-side de (ronda, cruce_index), ver
  // hotfix-torneo-express-eliminatoria-atomic.sql punto 11) — sin mecanismo
  // nuevo.
  const { data: rpcData, error } = await supabase.rpc(
    "apply_torneo_express_eliminatoria_writes",
    {
      p_torneo_id: torneoId,
      p_updates: [],
      p_inserts: [tercerRow],
    }
  );
  if (isBracketSchemaError(error)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(error, "ensureTercerLugarPartidoSiAplica");
  if (!rpcData || !(rpcData as { ok?: boolean }).ok) {
    throw new Error("No se pudo crear el partido de 3.er lugar");
  }
}

/** Tras completar una ronda, genera la siguiente. Nunca cierra el torneo solo. */
export async function avanzarEliminatoriaSiCompleta(
  torneoId: string
): Promise<void> {
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo?.fase_eliminacion) return;
  if (torneo.fase_torneo === "cerrado" || torneo.estado === "finalizado") {
    return;
  }

  let partidos = await fetchEliminatoriaPartidos(torneoId);
  const bracketSize = eliminatoriaBracketSize(
    torneo.fase_eliminacion,
    torneo.bracket_slots
  );
  const thirdPlaceEnabled = eliminatoriaThirdPlaceMatchEnabled(
    torneo.bracket_slots
  );
  const totalRondas = totalRondasEliminatoria(
    torneo.fase_eliminacion,
    bracketSize
  );

  let ronda = maxRondaActual(
    partidos.filter((p) => !isRondaTercerLugar(p.ronda))
  );
  if (ronda === 0 || !rondaCompleta(partidos, ronda)) {
    await ensureTercerLugarPartidoSiAplica(torneoId, torneo, partidos);
    return;
  }

  if (ronda < totalRondas) {
    if (!partidos.some((p) => p.ronda === ronda + 1)) {
      const nextRows = buildSiguienteRondaPartidos(torneoId, ronda, partidos);
      if (nextRows.length > 0) {
        const inserts = [...nextRows];
        const nextRonda = ronda + 1;
        if (
          nextRonda === totalRondas &&
          eliminatoriaIncluyeTercerLugar(
            torneo.fase_eliminacion,
            bracketSize,
            thirdPlaceEnabled
          )
        ) {
          const tercerRow = buildTercerLugarPartido(
            torneoId,
            partidos,
            ronda
          );
          if (tercerRow) inserts.push(tercerRow);
        }

        const { error } = await supabase
          .from("torneo_express_eliminatoria_partidos")
          .insert(inserts);
        if (isBracketSchemaError(error)) {
          throw new BracketSchemaMissingError();
        }
        throwIfError(error, "avanzarEliminatoriaSiCompleta.insert");

        if (nextRonda === totalRondas) {
          const finalistPairIds = nextRows.flatMap((row) => [
            row.pareja_local_id,
            row.pareja_visitante_id,
          ]);
          const { notifyFinalPhase } = await import(
            "./torneoExpressNotificacionesService"
          );
          void notifyFinalPhase(torneoId, finalistPairIds as string[]).catch(
            () => {
              /* no bloquear avance de ronda */
            }
          );
        }

        partidos = await fetchEliminatoriaPartidos(torneoId);
      }
    }
  }

  await ensureTercerLugarPartidoSiAplica(torneoId, torneo, partidos);
}

/** Reabre un torneo cerrado antes de tiempo (p. ej. auto-finalizado por error). */
export async function reabrirTorneoExpressEliminatoria(
  torneoId: string
): Promise<TorneoExpress> {
  await requireAuthUser();

  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo?.fase_eliminacion) {
    throw new Error("El torneo no tiene fase eliminatoria configurada");
  }

  const partidos = await fetchEliminatoriaPartidos(torneoId);
  if (
    eliminatoriaUltimaRondaCompleta(
      partidos,
      torneo.fase_eliminacion,
      eliminatoriaBracketSize(torneo.fase_eliminacion, torneo.bracket_slots),
      eliminatoriaThirdPlaceMatchEnabled(torneo.bracket_slots)
    )
  ) {
    throw new Error(
      "La final ya está jugada. Usa «Finalizar torneo» si aún no lo cerraste."
    );
  }

  const payloads: Record<string, unknown>[] = [
    { estado: "en_curso", fase_torneo: "eliminatoria", fecha_fin: null },
    { estado: "en_curso", fase_torneo: "eliminatoria" },
  ];

  let updated: TorneoExpress | null = null;
  for (const payload of payloads) {
    const { data, error } = await supabase
      .from("torneo_express")
      .update(payload)
      .eq("id", torneoId)
      .select()
      .single();
    if (!error && data) {
      updated = data as TorneoExpress;
      break;
    }
    if (
      isMissingColumnError(error, "torneo_express", "fecha_fin") ||
      (error?.code === "PGRST204" &&
        typeof error?.message === "string" &&
        error.message.includes("fecha_fin"))
    ) {
      continue;
    }
    throwIfError(error, "reabrirTorneoExpressEliminatoria");
  }

  if (!updated) {
    throw new Error("No se pudo reabrir el torneo");
  }

  await avanzarEliminatoriaSiCompleta(torneoId);
  const fresh = await fetchTorneoExpress(torneoId);
  const result = fresh ?? updated;
  await syncParentEventoAfterCategoriaChange(result);
  return result;
}

/** Borra eliminatoria y vuelve a «grupos listos para bracket». No toca fase de grupos. */
export async function resetEliminatoriaTorneoExpress(
  torneoId: string
): Promise<TorneoExpress> {
  const user = await requireAuthUser();

  const { data: torneo, error: tErr } = await supabase
    .from("torneo_express")
    .select("id, organizador_id, fase_torneo, estado")
    .eq("id", torneoId)
    .maybeSingle();
  throwIfError(tErr, "resetEliminatoria.verificar");
  if (!torneo) {
    throw new Error("Torneo no encontrado");
  }
  if (torneo.organizador_id !== user.id) {
    throw new Error("No tienes permiso para reiniciar este torneo");
  }
  if (torneo.fase_torneo !== "eliminatoria") {
    throw new Error("El torneo no está en fase eliminatoria");
  }
  if (torneo.estado === "finalizado") {
    throw new Error("No se puede reiniciar un torneo finalizado");
  }

  // Auditoría de acción destructiva/irreversible (no es error, se conserva
  // como console.warn para trazabilidad de quién reinició la eliminatoria).
  console.warn("[torneo-express] resetEliminatoria", {
    torneoId,
    userId: user.id,
    at: new Date().toISOString(),
  });

  const { error: delErr } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .delete()
    .eq("torneo_id", torneoId);
  if (isBracketSchemaError(delErr)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(delErr, "resetEliminatoria.partidos");

  const payloads: Record<string, unknown>[] = [
    {
      fase_torneo: "grupos",
      fase_eliminacion: null,
      bracket_slots: null,
      estado: "en_curso",
      fecha_fin: null,
    },
    {
      fase_torneo: "grupos",
      fase_eliminacion: null,
      bracket_slots: null,
      estado: "en_curso",
    },
  ];

  let updated: TorneoExpress | null = null;
  for (const payload of payloads) {
    const { data, error } = await supabase
      .from("torneo_express")
      .update(payload)
      .eq("id", torneoId)
      .select()
      .single();

    if (!error && data) {
      updated = data as TorneoExpress;
      break;
    }
    if (isBracketSchemaError(error)) {
      throw new BracketSchemaMissingError();
    }
    if (
      isMissingColumnError(error, "torneo_express", "fecha_fin") ||
      (error?.code === "PGRST204" &&
        typeof error.message === "string" &&
        error.message.includes("fecha_fin"))
    ) {
      continue;
    }
    throwIfError(error, "resetEliminatoria.torneo");
  }

  if (!updated) {
    throw new Error("No se pudo reiniciar la eliminatoria");
  }

  const fresh = await fetchTorneoExpress(torneoId);
  return fresh ?? updated;
}

async function syncTorneoExpressCareerAfterClose(
  torneoId: string,
  organizadorId: string
): Promise<{ careerSyncOk: boolean; careerSyncMessage?: string }> {
  try {
    const { repairTorneoExpressCareerSync } = await import(
      "../lib/rivieraJugadores/repairCareerClose"
    );
    const outcome = await repairTorneoExpressCareerSync({
      organizadorId,
      torneoId,
    });
    if (!outcome.careerSyncOk) {
      console.error(
        "[riviera-jugadores] sync torneo express incompleto:",
        {
          torneoId,
          organizadorId,
          failures: outcome.pipeline.failures,
        }
      );
    }
    return {
      careerSyncOk: outcome.careerSyncOk,
      careerSyncMessage: outcome.careerSyncMessage,
    };
  } catch (err) {
    console.error(
      "[riviera-jugadores] sync tras finalizar torneo express:",
      err
    );
    return {
      careerSyncOk: false,
      careerSyncMessage:
        err instanceof Error
          ? err.message
          : "El torneo se cerró, pero no se registró el historial de jugadores.",
    };
  }
}

/**
 * Repara carrera/ROMC/rating de un Express ya cerrado sin reabrir ni
 * volver a jugar. Idempotente (re-ejecuta finalizeCareerEvent).
 */
export async function resyncTorneoExpressCareer(torneoId: string): Promise<{
  torneo: TorneoExpress;
  careerSyncOk: boolean;
  careerSyncMessage?: string;
}> {
  const user = await requireAuthUser();
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo) {
    throw new Error("Torneo no encontrado");
  }
  if (torneo.fase_torneo !== "cerrado" && torneo.estado !== "finalizado") {
    throw new Error(
      "El torneo aún no está cerrado. Usa «Finalizar torneo» primero."
    );
  }
  const sync = await syncTorneoExpressCareerAfterClose(torneoId, user.id);
  return { torneo, ...sync };
}

/** Cierra eliminatoria y marca torneo finalizado — solo vía acción explícita del organizador. */
export async function finalizarTorneoExpressEliminatoria(
  torneoId: string
): Promise<{
  torneo: TorneoExpress;
  careerSyncOk: boolean;
  careerSyncMessage?: string;
}> {
  const user = await requireAuthUser();

  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo?.fase_eliminacion) {
    throw new Error("El torneo no tiene fase eliminatoria configurada");
  }
  // Ya cerrado + carrera incompleta → retry reparable (no reabrir).
  if (torneo.fase_torneo === "cerrado" || torneo.estado === "finalizado") {
    return resyncTorneoExpressCareer(torneoId);
  }

  const partidos = await fetchEliminatoriaPartidos(torneoId);
  const thirdPlaceEnabled = eliminatoriaThirdPlaceMatchEnabled(
    torneo.bracket_slots
  );
  if (
    !eliminatoriaUltimaRondaCompleta(
      partidos,
      torneo.fase_eliminacion,
      eliminatoriaBracketSize(torneo.fase_eliminacion, torneo.bracket_slots),
      thirdPlaceEnabled
    )
  ) {
    throw new Error(
      thirdPlaceEnabled
        ? "Completa la final y el partido por el tercer lugar antes de finalizar el torneo"
        : "Completa la final antes de finalizar el torneo"
    );
  }

  await cerrarTorneoEliminatoria(torneoId);
  const updated = await fetchTorneoExpress(torneoId);
  if (!updated) {
    throw new Error("No se pudo cargar el torneo tras finalizar");
  }

  await syncParentEventoAfterCategoriaChange(updated);

  // Carrera/ROMC: await (no fire-and-forget). El torneo ya está cerrado porque
  // syncTorneoExpressParticipaciones exige estado finalizado/cerrado; si falla
  // la sync, devolvemos careerSyncOk=false para retry/recuperación explícita.
  const sync = await syncTorneoExpressCareerAfterClose(torneoId, user.id);
  return { torneo: updated, ...sync };
}

export async function saveEliminatoriaResultado(
  partidoId: string,
  sets: PartidoSetScore[]
): Promise<TorneoExpressEliminatoriaPartido> {
  await requireAuthUser();

  const { data: existing, error: fetchErr } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select(
      "id, torneo_id, ronda, cruce_index, pareja_local_id, pareja_visitante_id, ganador_id, es_bye, estado"
    )
    .eq("id", partidoId)
    .single();

  if (isBracketSchemaError(fetchErr)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(fetchErr, "fetch eliminatoria partido para resultado");
  if (!existing) {
    throw new Error("Partido eliminatorio no encontrado");
  }
  if (existing.es_bye) {
    throw new Error("Este cruce es BYE y no admite edición de resultado");
  }

  await assertTorneoExpressNotClosed(existing.torneo_id as string);

  const torneoId = existing.torneo_id as string;
  const torneo = await fetchTorneoExpress(torneoId);
  if (!torneo) {
    throw new Error("No se pudo resolver el torneo del partido");
  }
  const partidoFormato = (
    await resolveEventoReglasForTorneo(torneo)
  ).partido_formato;
  const validationOpts = { allowDraw: false as const, partidoFormato };
  const validation = getSetsValidationMessage(sets, validationOpts);
  const payload = buildPersistPayload(sets, validationOpts);
  if (!payload || validation || !payload.ganadorSide) {
    throw new Error(
      validation ??
        "Completa todos los sets y asegúrate de que haya un ganador"
    );
  }
  const ganadorSide = payload.ganadorSide;

  const ganadorId =
    ganadorSide === "local"
      ? existing.pareja_local_id
      : existing.pareja_visitante_id;

  if (!ganadorId) {
    throw new Error("No se pudo determinar el ganador del partido");
  }

  const updateRow: Record<string, unknown> = {
    puntos_local: payload.puntos_local,
    puntos_visitante: payload.puntos_visitante,
    ganador_id: ganadorId,
    estado: "jugado",
    sets_resultado: payload.sets_resultado,
  };

  const previousGanador = existing.ganador_id as string | null;

  // ── Calcular TODO el plan de escrituras en memoria, con la misma lógica
  // pura de siempre (computeWinnerChangePropagation / buildSiguienteRondaPartidos
  // / buildTercerLugarPartido — ninguna se modificó), antes de escribir nada. ──
  const updates: Array<{ id: string } & Record<string, unknown>> = [
    { id: partidoId, ...updateRow },
  ];

  let allPartidos = await fetchEliminatoriaPartidos(torneoId);
  // Reflejar en memoria el guardado base (todavía no escrito) para que la
  // propagación y el avance de ronda vean el estado "post-guardado" — igual
  // que antes lo veían tras el UPDATE ya commiteado + refetch.
  allPartidos = allPartidos.map((p) =>
    p.id === partidoId ? { ...p, ...updateRow } : p
  );

  if (previousGanador && previousGanador !== ganadorId) {
    const totalRondas = torneo.fase_eliminacion
      ? totalRondasEliminatoria(
          torneo.fase_eliminacion,
          eliminatoriaBracketSize(
            torneo.fase_eliminacion,
            torneo.bracket_slots
          )
        )
      : undefined;

    const patches = computeWinnerChangePropagation(
      allPartidos,
      {
        id: existing.id as string,
        ronda: existing.ronda as number,
        cruce_index: existing.cruce_index as number,
        ganador_id: previousGanador,
        es_bye: Boolean(existing.es_bye),
      },
      ganadorId as string,
      { totalRondas }
    );

    const byId = new Map(allPartidos.map((p) => [p.id, p]));
    const ordered = [...patches].sort((a, b) => {
      const pa = byId.get(a.id);
      const pb = byId.get(b.id);
      const ra = pa?.ronda ?? 999;
      const rb = pb?.ronda ?? 999;
      if (ra !== rb) return ra - rb;
      const ca = pa?.cruce_index ?? 0;
      const cb = pb?.cruce_index ?? 0;
      if (ca !== cb) return ca - cb;
      return a.id.localeCompare(b.id);
    });

    for (const patch of ordered) {
      updates.push(patch as { id: string } & Record<string, unknown>);
    }

    allPartidos = allPartidos.map((p) => {
      const patch = ordered.find((x) => x.id === p.id);
      return patch ? { ...p, ...patch } : p;
    });
  }

  let inserts: EliminatoriaPartidoInsert[] = [];
  let notifyFinalPhasePairIds: string[] | null = null;
  if (torneo.fase_eliminacion) {
    const plan = computeEliminatoriaAdvancePlan(
      torneoId,
      allPartidos,
      torneo.fase_eliminacion,
      eliminatoriaBracketSize(torneo.fase_eliminacion, torneo.bracket_slots),
      eliminatoriaThirdPlaceMatchEnabled(torneo.bracket_slots)
    );
    inserts = plan.inserts;
    notifyFinalPhasePairIds = plan.notifyFinalPhasePairIds;
  }

  // ── Aplicar TODO en una sola llamada atómica (lock del bracket completo,
  // rollback total si algo falla a mitad — ver hotfix-torneo-express-
  // eliminatoria-atomic.sql). ──
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "apply_torneo_express_eliminatoria_writes",
    {
      p_torneo_id: torneoId,
      p_updates: updates,
      p_inserts: inserts,
    }
  );

  // Migración requerida: supabase/torneo-express-partidos-sets-resultado.sql
  throwIfSetsResultadoColumnMissing(
    rpcError,
    "torneo_express_eliminatoria_partidos"
  );
  if (isBracketSchemaError(rpcError)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(rpcError, "apply_torneo_express_eliminatoria_writes");
  if (!rpcData || !(rpcData as { ok?: boolean }).ok) {
    throw new Error("No se pudo guardar el resultado eliminatorio");
  }

  const { data: freshRow, error: freshErr } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .select()
    .eq("id", partidoId)
    .single();
  throwIfError(freshErr, "fetch eliminatoria partido tras guardar");
  if (!freshRow) {
    throw new Error("No se pudo guardar el resultado eliminatorio");
  }
  const saved = freshRow as TorneoExpressEliminatoriaPartido;

  if (inserts.length > 0) {
    const eventoId = torneo.evento_id?.trim();
    if (eventoId) {
      void applyEventoEliminatoriaHorario(eventoId, torneoId).catch((e) =>
        console.warn("[torneo-express] horario siguiente ronda:", e)
      );
    } else {
      void applyTorneoEliminatoriaHorario(torneoId).catch((e) =>
        console.warn("[torneo-express] horario siguiente ronda:", e)
      );
    }
  }

  if (notifyFinalPhasePairIds) {
    const { notifyFinalPhase } = await import(
      "./torneoExpressNotificacionesService"
    );
    void notifyFinalPhase(torneoId, notifyFinalPhasePairIds).catch(() => {
      /* no bloquear avance de ronda */
    });
  }

  // Rating solo tras persistencia + propagación exitosas (async / no bloquea).
  void import("../lib/rivieraJugadores/aplicarRatingPartido").then(
    ({ aplicarRatingTorneoExpressEliminatoriaPartido }) =>
      aplicarRatingTorneoExpressEliminatoriaPartido(
        partidoId,
        ganadorSide,
        torneoId
      ).catch((e) => console.warn("[rating] torneo express elim:", e))
  );

  return saved;
}

export async function saveEliminatoriaCancha(
  partidoId: string,
  cancha: string | null
): Promise<TorneoExpressEliminatoriaPartido> {
  await requireAuthUser();
  const value = normalizeCanchaForSave(cancha ?? "");

  const scope = await fetchEliminatoriaPartidosForConflictCheck(partidoId);
  const current = scope.find((p) => p.id === partidoId);
  if (current) {
    let plan: CanchaChangePlan;
    try {
      plan = planCanchaChange(current, value, scope);
    } catch (e) {
      if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
        const hit = findPartidoCourtSlotConflict(
          partidoId,
          partidoScheduleIso(current),
          value,
          scope
        );
        if (hit) throwCourtOccupied(hit);
      }
      throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
    }
    if (plan.kind === "noop") {
      const { data } = await supabase
        .from("torneo_express_eliminatoria_partidos")
        .select("*")
        .eq("id", partidoId)
        .maybeSingle();
      return (data as TorneoExpressEliminatoriaPartido) ?? (current as unknown as TorneoExpressEliminatoriaPartido);
    }
    if (plan.kind === "swap") {
      const swapWithId = plan.swapWithId;
      const swapCancha = plan.swapCancha;
      const other = scope.find((p) => p.id === swapWithId);
      const source = getCourtCheckMeta(other!)?.source ?? "eliminatoria";
      await updateCourtFieldBySource(swapWithId, source, {
        cancha: swapCancha,
      });
    }
  }

  const { data, error } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .update({ cancha: value })
    .eq("id", partidoId)
    .select()
    .single();

  if (isBracketSchemaError(error)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(error, "update cancha eliminatoria");
  if (!data) throw new Error("No se pudo guardar la cancha");
  return data as TorneoExpressEliminatoriaPartido;
}

export async function saveEliminatoriaProgramado(
  partidoId: string,
  programadoEn: string | null
): Promise<TorneoExpressEliminatoriaPartido> {
  await requireAuthUser();

  if (programadoEn) {
    const scope = await fetchEliminatoriaPartidosForConflictCheck(partidoId);
    const current = scope.find((p) => p.id === partidoId);
    if (current) {
      let plan: ProgramadoChangePlan;
      try {
        plan = planProgramadoChange(current, programadoEn, scope);
      } catch (e) {
        if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
          const hit = findPartidoCourtSlotConflict(
            partidoId,
            programadoEn,
            current.cancha,
            scope
          );
          if (hit) throwCourtOccupied(hit);
        }
        throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
      }
      if (plan.kind === "noop") {
        const { data } = await supabase
          .from("torneo_express_eliminatoria_partidos")
          .select("*")
          .eq("id", partidoId)
          .maybeSingle();
        return (
          (data as TorneoExpressEliminatoriaPartido) ??
          (current as unknown as TorneoExpressEliminatoriaPartido)
        );
      }
      if (plan.kind === "swap") {
        const swapWithId = plan.swapWithId;
        const swapProgramadoEn = plan.swapProgramadoEn;
        const other = scope.find((p) => p.id === swapWithId);
        const source = getCourtCheckMeta(other!)?.source ?? "eliminatoria";
        await updateCourtFieldBySource(swapWithId, source, {
          programado_en: swapProgramadoEn,
        });
      }
    }
  }

  const { data, error } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .update({ programado_en: programadoEn })
    .eq("id", partidoId)
    .select()
    .single();

  if (isBracketSchemaError(error)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(error, "update programado eliminatoria");
  if (!data) throw new Error("No se pudo guardar fecha y hora");
  return data as TorneoExpressEliminatoriaPartido;
}

export async function saveEliminatoriaProgramacion(
  partidoId: string,
  programadoEn: string,
  cancha: string | null
): Promise<TorneoExpressEliminatoriaPartido> {
  await requireAuthUser();
  const scope = await fetchEliminatoriaPartidosForConflictCheck(partidoId);
  const current = scope.find((p) => p.id === partidoId);
  if (!current) throw new Error("Partido eliminatorio no encontrado");

  let plan: ScheduleSlotChangePlan;
  try {
    plan = planScheduleSlotChange(current, programadoEn, cancha ?? "", scope);
  } catch (e) {
    if (e instanceof Error && e.message === PARTIDO_CANCHA_OCUPADA_MSG) {
      const hit = findPartidoCourtSlotConflict(
        partidoId,
        programadoEn,
        cancha,
        scope
      );
      if (hit) throwCourtOccupied(hit);
    }
    throw e instanceof Error ? e : new Error(PARTIDO_CANCHA_OCUPADA_MSG);
  }

  if (plan.kind === "noop") {
    const { data } = await supabase
      .from("torneo_express_eliminatoria_partidos")
      .select("*")
      .eq("id", partidoId)
      .maybeSingle();
    return (
      (data as TorneoExpressEliminatoriaPartido) ??
      (current as unknown as TorneoExpressEliminatoriaPartido)
    );
  }

  if (plan.kind === "swap") {
    const swap = plan;
    const other = scope.find((p) => p.id === swap.swapWithId);
    const source = getCourtCheckMeta(other!)?.source ?? "eliminatoria";
    await updateCourtFieldBySource(swap.swapWithId, source, {
      cancha: swap.swapCancha,
      programado_en: swap.swapProgramadoEn,
    });
  }

  const { data, error } = await supabase
    .from("torneo_express_eliminatoria_partidos")
    .update({
      programado_en: plan.programado_en,
      cancha: plan.cancha,
    })
    .eq("id", partidoId)
    .select()
    .single();

  if (isBracketSchemaError(error)) {
    throw new BracketSchemaMissingError();
  }
  throwIfError(error, "update programacion eliminatoria");
  if (!data) throw new Error("No se pudo guardar día, hora y cancha");
  return data as TorneoExpressEliminatoriaPartido;
}

// ---------------------------------------------------------------------------
// Evento contenedor (Fase 2 — sin partidos / standings / career)
// ---------------------------------------------------------------------------

const EVENTO_ESTADOS: readonly TorneoExpressEventoEstado[] = [
  "draft",
  "published",
  "in_progress",
  "completed",
  "archived",
] as const;

const EVENTO_LOGO_SOURCES: readonly TorneoExpressEventoLogoSource[] = [
  "flyer",
  "club",
] as const;

const EVENTO_CLASIFICACION_MODOS: readonly TorneoExpressClasificacionModo[] = [
  "dif_puntos",
  "setto_pg",
] as const;

const EVENTO_PARTIDO_FORMATOS: readonly TorneoExpressPartidoFormato[] = [
  "flexible",
  "bo3_super_muerte",
] as const;

function mapTorneoExpressEvento(row: Record<string, unknown>): TorneoExpressEvento {
  const estadoRaw = String(row.estado ?? "draft");
  const estado = (EVENTO_ESTADOS as readonly string[]).includes(estadoRaw)
    ? (estadoRaw as TorneoExpressEventoEstado)
    : "draft";
  const logoRaw = String(row.logo_source ?? "club");
  const logo_source = (EVENTO_LOGO_SOURCES as readonly string[]).includes(logoRaw)
    ? (logoRaw as TorneoExpressEventoLogoSource)
    : "club";
  const clasifRaw = String(row.clasificacion_modo ?? "dif_puntos");
  const clasificacion_modo = (
    EVENTO_CLASIFICACION_MODOS as readonly string[]
  ).includes(clasifRaw)
    ? (clasifRaw as TorneoExpressClasificacionModo)
    : "dif_puntos";
  const formatoRaw = String(row.partido_formato ?? "flexible");
  const partido_formato = (
    EVENTO_PARTIDO_FORMATOS as readonly string[]
  ).includes(formatoRaw)
    ? (formatoRaw as TorneoExpressPartidoFormato)
    : "flexible";

  return {
    id: String(row.id),
    nombre: String(row.nombre ?? ""),
    organizador_id: String(row.organizador_id),
    slug: row.slug == null || row.slug === "" ? null : String(row.slug),
    estado,
    flyer_url:
      row.flyer_url == null || row.flyer_url === ""
        ? null
        : String(row.flyer_url),
    logo_source,
    timezone: String(row.timezone ?? "America/Mexico_City"),
    fecha_inicio:
      row.fecha_inicio == null || row.fecha_inicio === ""
        ? null
        : String(row.fecha_inicio),
    fecha_fin:
      row.fecha_fin == null || row.fecha_fin === ""
        ? null
        : String(row.fecha_fin),
    clasificacion_modo,
    partido_formato,
    eliminatoria_inicio: (() => {
      if (row.eliminatoria_inicio == null || row.eliminatoria_inicio === "") {
        return null;
      }
      const parsed = new Date(String(row.eliminatoria_inicio));
      return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
    })(),
    eliminatoria_categoria_orden: Array.isArray(row.eliminatoria_categoria_orden)
      ? (row.eliminatoria_categoria_orden as unknown[])
          .map((id) => String(id ?? "").trim())
          .filter(Boolean)
      : null,
    eliminatoria_canchas: Array.isArray(row.eliminatoria_canchas)
      ? (row.eliminatoria_canchas as unknown[])
          .map((name) => String(name ?? "").trim())
          .filter(Boolean)
      : null,
    eliminatoria_duraciones:
      row.eliminatoria_duraciones &&
      typeof row.eliminatoria_duraciones === "object" &&
      !Array.isArray(row.eliminatoria_duraciones)
        ? (row.eliminatoria_duraciones as {
            octavos: number;
            cuartos: number;
            semifinal: number;
            final: number;
            activas?: Array<"octavos" | "cuartos" | "semifinal" | "final">;
            fase_orden?: string[];
          })
        : null,
    created_at: String(row.created_at ?? ""),
  };
}

function isEventoTableMissing(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    (msg.includes("torneo_express_evento") &&
      (msg.includes("does not exist") || msg.includes("could not find")))
  );
}

export async function createEvento(input: {
  nombre: string;
  timezone?: string;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
}): Promise<TorneoExpressEvento> {
  const user = await requireAuthUser();
  const nombre = input.nombre.trim();
  if (!nombre) throw new Error("El nombre del evento es obligatorio");

  const base: Record<string, unknown> = {
    nombre,
    organizador_id: user.id,
  };
  if (input.timezone?.trim()) {
    base.timezone = input.timezone.trim();
  }
  if (input.fecha_inicio !== undefined) {
    base.fecha_inicio = input.fecha_inicio;
  }
  if (input.fecha_fin !== undefined) {
    base.fecha_fin = input.fecha_fin;
  }

  const attempts: Record<string, unknown>[] = [
    base,
    { nombre, organizador_id: user.id },
  ];

  let lastError: { message: string; code?: string } | null = null;
  for (const payload of attempts) {
    const { data, error } = await supabase
      .from("torneo_express_evento")
      .insert(payload)
      .select()
      .single();

    if (!error && data) {
      return mapTorneoExpressEvento(data as Record<string, unknown>);
    }
    lastError = error;
    if (!error) continue;
    if (isEventoTableMissing(error)) {
      throw new Error(
        "Falta la tabla torneo_express_evento. Ejecuta supabase/torneo-express-evento-fase1.sql"
      );
    }
    if (
      ("timezone" in payload ||
        "fecha_inicio" in payload ||
        "fecha_fin" in payload) &&
      (isMissingColumnError(error, "torneo_express_evento", "timezone") ||
        isMissingColumnError(error, "torneo_express_evento", "fecha_inicio") ||
        isMissingColumnError(error, "torneo_express_evento", "fecha_fin"))
    ) {
      continue;
    }
    break;
  }

  throw new Error(
    `Error en createEvento: ${lastError?.message ?? "sin detalle"}`
  );
}

export async function fetchEventosByOrganizador(): Promise<TorneoExpressEvento[]> {
  const user = await requireAuthUser();
  const { data, error } = await supabase
    .from("torneo_express_evento")
    .select("*")
    .eq("organizador_id", user.id)
    .order("created_at", { ascending: false });

  if (isEventoTableMissing(error)) {
    console.warn("[torneoExpress] torneo_express_evento no disponible:", error?.message);
    return [];
  }
  throwIfError(error, "fetchEventosByOrganizador");
  return ((data ?? []) as Record<string, unknown>[]).map(mapTorneoExpressEvento);
}

export async function fetchEventoById(
  eventoId: string,
  usePublicClient = false
): Promise<TorneoExpressEvento | null> {
  const id = eventoId.trim();
  if (!id) return null;

  const client = usePublicClient ? readClient : supabase;
  const { data, error } = await client
    .from("torneo_express_evento")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (isEventoTableMissing(error)) {
    console.warn("[torneoExpress] torneo_express_evento no disponible:", error?.message);
    return null;
  }
  throwIfError(error, "fetchEventoById");
  if (!data) return null;
  return mapTorneoExpressEvento(data as Record<string, unknown>);
}

/** Lectura pública por slug (anon vía RLS de evento publicado). */
export async function fetchEventoBySlug(
  slug: string
): Promise<TorneoExpressEvento | null> {
  const s = slug.trim();
  if (!s) return null;

  const { data, error } = await supabase
    .from("torneo_express_evento")
    .select("*")
    .eq("slug", s)
    .maybeSingle();

  if (isEventoTableMissing(error)) {
    console.warn("[torneoExpress] torneo_express_evento no disponible:", error?.message);
    return null;
  }
  throwIfError(error, "fetchEventoBySlug");
  if (!data) return null;
  return mapTorneoExpressEvento(data as Record<string, unknown>);
}

export async function fetchEventoConCategorias(
  eventoId: string,
  usePublicClient = false
): Promise<TorneoExpressEventoConCategorias | null> {
  const evento = await fetchEventoById(eventoId, usePublicClient);
  if (!evento) return null;

  const client = usePublicClient ? readClient : supabase;
  const { data, error } = await client
    .from("torneo_express")
    .select("*")
    .eq("evento_id", evento.id)
    .order("created_at", { ascending: true });

  if (error && isMissingColumnError(error, "torneo_express", "evento_id")) {
    console.warn(
      "[torneoExpress] columna evento_id ausente; categorías vacías:",
      error.message
    );
    return { evento, categorias: [] };
  }
  throwIfError(error, "fetchEventoConCategorias.categorias");

  return {
    evento,
    categorias: (data ?? []) as TorneoExpress[],
  };
}

/** Contenedor público: evento por slug + categorías visibles bajo RLS. */
export async function fetchEventoPublicoPorSlug(
  slug: string
): Promise<TorneoExpressEventoPublico | null> {
  const evento = await fetchEventoBySlug(slug);
  if (!evento) return null;

  const { data, error } = await supabase
    .from("torneo_express")
    .select("*")
    .eq("evento_id", evento.id)
    .order("created_at", { ascending: true });

  if (error && isMissingColumnError(error, "torneo_express", "evento_id")) {
    return {
      evento,
      categorias: [],
      eliminatoriaPartidosByTorneoId: {},
      gruposByTorneoId: {},
      statsByTorneoId: {},
    };
  }
  throwIfError(error, "fetchEventoPublicoPorSlug.categorias");

  const categorias = (data ?? []) as TorneoExpress[];
  const eliminatoriaPartidosByTorneoId: TorneoExpressEventoPublico["eliminatoriaPartidosByTorneoId"] =
    {};

  const torneoIds = categorias.map((c) => c.id).filter(Boolean);
  if (torneoIds.length > 0) {
    const { data: elimRows, error: elimErr } = await supabase
      .from("torneo_express_eliminatoria_partidos")
      .select("torneo_id, ronda, orden, estado, es_bye, ganador_id")
      .in("torneo_id", torneoIds);

    if (elimErr) {
      if (!isBracketSchemaError(elimErr)) {
        throwIfError(elimErr, "fetchEventoPublicoPorSlug.eliminatoria");
      }
    } else {
      for (const row of elimRows ?? []) {
        const torneoId = String(
          (row as { torneo_id?: string }).torneo_id ?? ""
        );
        if (!torneoId) continue;
        if (!eliminatoriaPartidosByTorneoId[torneoId]) {
          eliminatoriaPartidosByTorneoId[torneoId] = [];
        }
        eliminatoriaPartidosByTorneoId[torneoId].push(
          row as TorneoExpressEventoPublico["eliminatoriaPartidosByTorneoId"][string][number]
        );
      }
    }
  }

  const gruposByTorneoId: TorneoExpressEventoPublico["gruposByTorneoId"] = {};
  const statsByTorneoId: TorneoExpressEventoPublico["statsByTorneoId"] = {};
  for (const id of torneoIds) {
    gruposByTorneoId[id] = [];
    statsByTorneoId[id] = {
      parejaCount: 0,
      partidoTotal: 0,
      partidoJugados: 0,
    };
  }

  if (torneoIds.length > 0) {
    const { data: grupoRows, error: grupoErr } = await supabase
      .from("torneo_express_grupos")
      .select("id, torneo_id, nombre, orden")
      .in("torneo_id", torneoIds)
      .order("orden", { ascending: true });
    throwIfError(grupoErr, "fetchEventoPublicoPorSlug.grupos");

    const grupoToTorneo = new Map<string, string>();
    for (const row of grupoRows ?? []) {
      const torneoId = String((row as { torneo_id?: string }).torneo_id ?? "");
      const grupoId = String((row as { id?: string }).id ?? "");
      if (!torneoId || !grupoId) continue;
      if (!gruposByTorneoId[torneoId]) gruposByTorneoId[torneoId] = [];
      gruposByTorneoId[torneoId].push(
        row as TorneoExpressEventoPublico["gruposByTorneoId"][string][number]
      );
      grupoToTorneo.set(grupoId, torneoId);
    }

    const grupoIds = Array.from(grupoToTorneo.keys());
    if (grupoIds.length > 0) {
      const { data: parejaRows, error: parejaErr } = await supabase
        .from("torneo_express_grupo_parejas")
        .select("grupo_id")
        .in("grupo_id", grupoIds);
      throwIfError(parejaErr, "fetchEventoPublicoPorSlug.parejas");

      for (const row of parejaRows ?? []) {
        const grupoId = String((row as { grupo_id?: string }).grupo_id ?? "");
        const torneoId = grupoToTorneo.get(grupoId);
        if (!torneoId) continue;
        if (!statsByTorneoId[torneoId]) {
          statsByTorneoId[torneoId] = {
            parejaCount: 0,
            partidoTotal: 0,
            partidoJugados: 0,
          };
        }
        statsByTorneoId[torneoId].parejaCount += 1;
      }

      const { data: partidoRows, error: partidoErr } = await supabase
        .from("torneo_express_partidos")
        .select("grupo_id, estado")
        .in("grupo_id", grupoIds);
      throwIfError(partidoErr, "fetchEventoPublicoPorSlug.partidos");

      for (const row of partidoRows ?? []) {
        const grupoId = String((row as { grupo_id?: string }).grupo_id ?? "");
        const torneoId = grupoToTorneo.get(grupoId);
        if (!torneoId) continue;
        if (!statsByTorneoId[torneoId]) {
          statsByTorneoId[torneoId] = {
            parejaCount: 0,
            partidoTotal: 0,
            partidoJugados: 0,
          };
        }
        statsByTorneoId[torneoId].partidoTotal += 1;
        if ((row as { estado?: string }).estado === "jugado") {
          statsByTorneoId[torneoId].partidoJugados += 1;
        }
      }
    }
  }

  return {
    evento,
    categorias,
    eliminatoriaPartidosByTorneoId,
    gruposByTorneoId,
    statsByTorneoId,
  };
}

export async function updateEvento(
  eventoId: string,
  patch: Partial<
    Pick<
      TorneoExpressEvento,
      | "nombre"
      | "estado"
      | "slug"
      | "flyer_url"
      | "logo_source"
      | "timezone"
      | "fecha_inicio"
      | "fecha_fin"
      | "clasificacion_modo"
      | "partido_formato"
      | "eliminatoria_inicio"
      | "eliminatoria_categoria_orden"
      | "eliminatoria_canchas"
      | "eliminatoria_duraciones"
    >
  >
): Promise<TorneoExpressEvento> {
  await requireAuthUser();
  const id = eventoId.trim();
  if (!id) throw new Error("eventoId inválido");

  const payload: Record<string, unknown> = {};
  if (patch.nombre !== undefined) {
    const nombre = patch.nombre.trim();
    if (!nombre) throw new Error("El nombre del evento es obligatorio");
    payload.nombre = nombre;
  }
  if (patch.estado !== undefined) payload.estado = patch.estado;
  if (patch.slug !== undefined) {
    payload.slug = patch.slug?.trim() ? patch.slug.trim() : null;
  }
  if (patch.flyer_url !== undefined) {
    payload.flyer_url = patch.flyer_url?.trim() ? patch.flyer_url.trim() : null;
  }
  if (patch.logo_source !== undefined) payload.logo_source = patch.logo_source;
  if (patch.timezone !== undefined) {
    const tz = patch.timezone.trim();
    if (!tz) throw new Error("timezone inválida");
    payload.timezone = tz;
  }
  if (patch.fecha_inicio !== undefined) payload.fecha_inicio = patch.fecha_inicio;
  if (patch.fecha_fin !== undefined) payload.fecha_fin = patch.fecha_fin;
  if (patch.clasificacion_modo !== undefined) {
    if (
      !(EVENTO_CLASIFICACION_MODOS as readonly string[]).includes(
        patch.clasificacion_modo
      )
    ) {
      throw new Error("Modo de clasificación inválido");
    }
    payload.clasificacion_modo = patch.clasificacion_modo;
  }
  if (patch.partido_formato !== undefined) {
    if (
      !(EVENTO_PARTIDO_FORMATOS as readonly string[]).includes(
        patch.partido_formato
      )
    ) {
      throw new Error("Formato de partido inválido");
    }
    payload.partido_formato = patch.partido_formato;
  }
  if (patch.eliminatoria_inicio !== undefined) {
    payload.eliminatoria_inicio = patch.eliminatoria_inicio;
  }
  if (patch.eliminatoria_categoria_orden !== undefined) {
    payload.eliminatoria_categoria_orden = patch.eliminatoria_categoria_orden;
  }
  if (patch.eliminatoria_canchas !== undefined) {
    payload.eliminatoria_canchas = patch.eliminatoria_canchas;
  }
  if (patch.eliminatoria_duraciones !== undefined) {
    payload.eliminatoria_duraciones = patch.eliminatoria_duraciones;
  }

  if (Object.keys(payload).length === 0) {
    const current = await fetchEventoById(id);
    if (!current) throw new Error("Evento no encontrado");
    return current;
  }

  const runUpdate = () =>
    supabase.from("torneo_express_evento").update(payload).eq("id", id).select().single();

  let { data, error } = await runUpdate();

  if (
    error &&
    (isMissingColumnError(error, "torneo_express_evento", "eliminatoria_inicio") ||
      isMissingColumnError(
        error,
        "torneo_express_evento",
        "eliminatoria_categoria_orden"
      ) ||
      isMissingColumnError(error, "torneo_express_evento", "eliminatoria_canchas") ||
      isMissingColumnError(
        error,
        "torneo_express_evento",
        "eliminatoria_duraciones"
      ))
  ) {
    throw new Error(
      "No se pudo guardar el horario de eliminatoria. Falta una columna en el evento (inicio, canchas o duraciones)."
    );
  }

  if (isEventoTableMissing(error)) {
    throw new Error(
      "Falta la tabla torneo_express_evento. Ejecuta supabase/torneo-express-evento-fase1.sql"
    );
  }
  throwIfError(error, "updateEvento");
  if (!data) throw new Error("No se pudo actualizar el evento");
  const mapped = mapTorneoExpressEvento(data as Record<string, unknown>);
  const sentCanchas = Array.isArray(patch.eliminatoria_canchas)
    ? patch.eliminatoria_canchas
        .map((name) => String(name ?? "").trim())
        .filter(Boolean)
    : [];
  const savedCanchas = mapped.eliminatoria_canchas ?? [];
  if (
    (patch.eliminatoria_inicio && !mapped.eliminatoria_inicio) ||
    (sentCanchas.length > 0 && savedCanchas.length === 0)
  ) {
    throw new Error(
      "No se pudo guardar el horario de eliminatoria. Falta una columna en el evento (inicio, canchas o duraciones)."
    );
  }
  return mapped;
}

/**
 * Ajusta `torneo_express_evento.estado` según las categorías hijas.
 * Solo aplica a eventos published / in_progress / completed (no draft/archived).
 */
export async function syncEventoEstadoFromCategorias(
  eventoId: string
): Promise<TorneoExpressEvento | null> {
  const id = eventoId.trim();
  if (!id) return null;

  const bundle = await fetchEventoConCategorias(id);
  if (!bundle) return null;

  const next = resolveEventoEstadoFromCategorias(
    bundle.evento.estado,
    bundle.categorias
  );
  if (next === bundle.evento.estado) return bundle.evento;

  try {
    return await updateEvento(id, { estado: next });
  } catch (e) {
    console.warn(
      "[torneoExpress] syncEventoEstadoFromCategorias:",
      e instanceof Error ? e.message : e
    );
    return bundle.evento;
  }
}

async function syncParentEventoAfterCategoriaChange(
  torneo: Pick<TorneoExpress, "evento_id"> | null | undefined
): Promise<void> {
  const eventoId = torneo?.evento_id?.trim();
  if (!eventoId) return;
  await syncEventoEstadoFromCategorias(eventoId);
}

export async function linkTorneoToEvento(
  torneoId: string,
  eventoId: string | null
): Promise<void> {
  await requireAuthUser();
  const id = torneoId.trim();
  if (!id) throw new Error("torneoId inválido");

  const { error } = await supabase
    .from("torneo_express")
    .update({ evento_id: eventoId })
    .eq("id", id);

  if (error && isMissingColumnError(error, "torneo_express", "evento_id")) {
    throw new Error(
      "Falta la columna torneo_express.evento_id. Ejecuta supabase/torneo-express-evento-fase1.sql"
    );
  }
  throwIfError(error, "linkTorneoToEvento");
}

export async function updateTorneoExpressBanner(
  torneoId: string,
  patch: {
    banner_url?: string | null;
    banner_fit?: "cover" | "contain" | null;
    banner_position_y?: number | null;
  }
): Promise<TorneoExpress> {
  await requireAuthUser();
  const id = torneoId.trim();
  if (!id) throw new Error("torneoId inválido");

  const payload: Record<string, unknown> = {};
  if (patch.banner_url !== undefined) {
    payload.banner_url = patch.banner_url?.trim() || null;
  }
  if (patch.banner_fit !== undefined) {
    payload.banner_fit =
      patch.banner_fit === "contain"
        ? "contain"
        : patch.banner_fit === "cover"
          ? "cover"
          : null;
  }
  if (patch.banner_position_y !== undefined) {
    payload.banner_position_y =
      typeof patch.banner_position_y === "number" &&
      Number.isFinite(patch.banner_position_y)
        ? Math.max(0, Math.min(100, Math.round(patch.banner_position_y)))
        : null;
  }

  const { data, error } = await supabase
    .from("torneo_express")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (
    error &&
    (isMissingColumnError(error, "torneo_express", "banner_url") ||
      isMissingColumnError(error, "torneo_express", "banner_fit") ||
      isMissingColumnError(error, "torneo_express", "banner_position_y"))
  ) {
    throw new Error(
      "Falta aplicar la migración 0181_torneo_express_banner.sql en la base de datos."
    );
  }
  throwIfError(error, "updateTorneoExpressBanner");
  if (!data) throw new Error("No se pudo actualizar el banner del torneo.");
  return data as TorneoExpress;
}
