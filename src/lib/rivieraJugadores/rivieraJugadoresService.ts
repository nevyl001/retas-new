import { readPages } from "../db/readPages";
import { isMissingColumnError, sanitizeUuid } from "../db/schemaHelpers";
import { toMexicoCalendarDate } from "../matchDate";
import { supabase, supabasePublicRead } from "../supabaseClient";
import { listCareerParticipacionesPublic } from "./publicCareerLinkage";
import { RIVIERA_IDENTITY_ENSURE_ENABLED } from "../../config/careerIdentity";
import type {
  CreateRivieraJugadorInput,
  JugadorParticipacion,
  JugadorStats,
  RegistrarParticipacionParams,
  RivieraJugador,
  RivieraJugadorCategoria,
  RivieraJugadorNivel,
  RivieraJugadorWithStats,
  RatingHistorialEntry,
  RatingMovimientoPartido,
} from "./types";
import { normalizePaisCodigo } from "./paises";
import { slugifyJugadorNombre, ensureUniqueSlug } from "./slug";
import {
  isJugadorInGeneroBracket,
  type RivieraJugadorGenero,
} from "./genero";
import {
  applyGrantedSourceDisplayToJugador,
  enrichJugadorWithGlobalGrantedAccess,
  excludeRevokedGrantLocalClones,
  findGrantedAccessMetaForJugador,
  grantedAccessFromMeta,
  grantedAccessFromRow,
  isRevokedGrantLocalJugador,
  listActiveGrantedAccessForOrganizer,
  listActiveGrantedAccessForOrganizerPublic,
  listGranteeClubsForSourceJugador,
  listRevokedGrantLocalJugadorIds,
  loadGrantedSourceDisplayData,
  syncGrantedLocalsFromSource,
  type FindGrantedAccessMetaOptions,
} from "./organizerPlayerAccess";
import {
  enrichJugadorConcedidoClubView,
  enrichJugadoresConcedidoClubViewBatch,
} from "./concedidoClubView";
import { filterParticipacionesForOrganizador, enrichParticipacionesOrganizadorFromEvents } from "./participacionesOrganizadorScope";
import type { RatingRpcFallbackOptions } from "./ratingRpcErrors";
import { PUBLIC_ORGANIZER_RPC_FALLBACK } from "./publicOrganizador";
import {
  rankingPuntosJugador,
  sortJugadoresByClubLocalPuntos,
} from "./rankingPosition";
import { resolveOfficialGlobalPuntos } from "./rivieraOfficialActivity";
import { enrichJugadoresOrganizerScopedStats } from "./organizerScopedStats";
import { isJugadorImportBlocked } from "./jugadorImportBlocklist";
import { canDeleteGlobalPlayer } from "./playerMembership";
import { formatSupabaseErrorMessage } from "./supabaseErrorMessage";
import { computeJugadorStatsFromParticipaciones } from "./rebuildJugadorStats";
import {
  enrichJugadorWithRivieraId,
  enrichJugadoresWithRivieraId,
} from "./rivieraIdDisplay";
import { logRankingPointsAuditFromJugador } from "./rankingPointsAudit";
import { invalidatePlayersPool } from "./playersPoolCache";
import { invalidateCareerIdentityCacheForPlayer } from "./careerIdentityCache";
import { normalizeOptionalEmail, normalizeRequiredEmail } from "./emailValidation";

/**
 * Select privado (contacto incluido). Debe permanecer byte-equivalente al
 * antiguo JUGADOR_SELECT_BASE: mismo conjunto y orden de columnas.
 * Todos los callers existentes siguen en esta vía hasta migraciones posteriores.
 * Exportado para pin tests; callers de producto aún no migran a PUBLIC.
 */
export const JUGADOR_SELECT_PRIVATE =
  "id,nombre,slug,foto_url,email,telefono,whatsapp,nivel,categoria,edad,mano_dominante,en_cancha,pais_codigo,instagram_url,facebook_url,tiktok_url,visible_publico,suma_ranking,genero,fecha_nacimiento,club,organizador_id,estado,legacy_player_id,legacy_liga_jugador_id,created_at,updated_at";

/**
 * Select público: mismas columnas que PRIVATE menos email, telefono, whatsapp
 * y fecha_nacimiento. Alineado al GRANT anon de columnas (rating se añade vía
 * JUGADOR_RATING_COLS). Usado por ficha/ranking públicos y list/search de producto.
 */
export const JUGADOR_SELECT_PUBLIC =
  "id,nombre,slug,foto_url,nivel,categoria,edad,mano_dominante,en_cancha,pais_codigo,instagram_url,facebook_url,tiktok_url,visible_publico,suma_ranking,genero,club,organizador_id,estado,legacy_player_id,legacy_liga_jugador_id,created_at,updated_at";

const JUGADOR_RATING_COLS = "rating,rating_partidos,rating_fiabilidad";

/** null = aún no probado; false = columnas rating no existen en riviera_jugadores */
let jugadorRatingColsInDb: boolean | null = null;


/** Select público (+ rating si existe). Listo para migraciones; sin callers de producto aún. */
export function getJugadorSelectColumnsPublic(): string {
  if (jugadorRatingColsInDb === false) return JUGADOR_SELECT_PUBLIC;
  return `${JUGADOR_SELECT_PUBLIC},${JUGADOR_RATING_COLS}`;
}

function isMissingRatingColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  return (
    isMissingColumnError(error, "riviera_jugadores", "rating") ||
    isMissingColumnError(error, "riviera_jugadores", "rating_partidos") ||
    isMissingColumnError(error, "riviera_jugadores", "rating_fiabilidad")
  );
}

type SupabaseResult<T> = {
  data: T;
  error: { code?: string; message?: string } | null;
};

/** Misma lógica de fallback de rating que el helper privado retirado, vía PUBLIC. */
async function withJugadorSelectPublicFallback<T>(
  run: (selectCols: string) => PromiseLike<SupabaseResult<T>>
): Promise<SupabaseResult<T>> {
  if (jugadorRatingColsInDb === false) {
    return run(JUGADOR_SELECT_PUBLIC);
  }
  const result = await run(getJugadorSelectColumnsPublic());
  if (result.error && isMissingRatingColumnError(result.error)) {
    jugadorRatingColsInDb = false;
    return run(JUGADOR_SELECT_PUBLIC);
  }
  if (!result.error) jugadorRatingColsInDb = true;
  return result;
}

const STATS_SELECT =
  "jugador_id,total_partidos,victorias,derrotas,empates,participaciones_solo,pct_victorias,total_retas,total_torneos_express,total_ligas,total_americanos,sets_favor_total,sets_contra_total,racha_actual,ultima_actividad,puntos_totales,updated_at";

function jugadorSelectWithStats(cols = getJugadorSelectColumnsPublic()): string {
  return `${cols}, stats:jugador_stats(${STATS_SELECT})`;
}

function normalizeStatsJoin(
  stats: JugadorStats | JugadorStats[] | null | undefined
): JugadorStats | null {
  if (!stats) return null;
  if (Array.isArray(stats)) return stats[0] ?? null;
  return stats;
}

const NIVEL_TO_CATEGORIA: Record<RivieraJugadorNivel, RivieraJugadorCategoria> = {
  élite: "open",
  competición: "1ra_fuerza",
  avanzado: "2da_fuerza",
  intermedio: "3ra_fuerza",
  iniciación: "4ta_fuerza",
};

function normalizeJugadorFields(
  raw: Record<string, unknown>
): RivieraJugador {
  const j = raw as unknown as RivieraJugador;
  if (!j.categoria && j.nivel) {
    j.categoria = NIVEL_TO_CATEGORIA[j.nivel] ?? "3ra_fuerza";
  }
  if (j.visible_publico === undefined) {
    j.visible_publico = false;
  }
  if (j.suma_ranking === undefined) {
    j.suma_ranking = true;
  }
  if (j.tiktok_url === undefined) {
    j.tiktok_url = null;
  }
  if (j.en_cancha === undefined) {
    j.en_cancha = null;
  }
  if (j.pais_codigo === undefined) {
    j.pais_codigo = null;
  }
  // PUBLIC select omite contacto; normalizar a null para el DTO tipado.
  if (j.email === undefined) {
    j.email = null;
  }
  if (j.telefono === undefined) {
    j.telefono = null;
  }
  if (j.whatsapp === undefined) {
    j.whatsapp = null;
  }
  if (j.fecha_nacimiento === undefined) {
    j.fecha_nacimiento = null;
  }
  const ratingRaw = raw.rating;
  const partidosRaw = raw.rating_partidos;
  const fiabRaw = raw.rating_fiabilidad;
  j.rating =
    ratingRaw != null && Number.isFinite(Number(ratingRaw))
      ? Number(ratingRaw)
      : 3.0;
  j.rating_partidos =
    partidosRaw != null && Number.isFinite(Number(partidosRaw))
      ? Number(partidosRaw)
      : 0;
  j.rating_fiabilidad =
    fiabRaw != null && Number.isFinite(Number(fiabRaw))
      ? Number(fiabRaw)
      : 0.2;
  return j;
}

export function mapJugadorRowFromService(
  row: Record<string, unknown>
): RivieraJugadorWithStats {
  const { stats, ...rest } = row;
  const jugador = normalizeJugadorFields(rest);
  const st = normalizeStatsJoin(stats as JugadorStats | JugadorStats[] | null);
  if (st && st.puntos_totales === undefined) {
    (st as JugadorStats).puntos_totales = 0;
  }
  return {
    ...jugador,
    stats: st,
  };
}

function emptyLocalJugadorStats(jugadorId: string): JugadorStats {
  return {
    jugador_id: jugadorId,
    total_partidos: 0,
    victorias: 0,
    derrotas: 0,
    empates: 0,
    participaciones_solo: 0,
    pct_victorias: 0,
    total_retas: 0,
    total_torneos_express: 0,
    total_ligas: 0,
    total_americanos: 0,
    sets_favor_total: 0,
    sets_contra_total: 0,
    racha_actual: "",
    ultima_actividad: null,
    puntos_totales: 0,
    updated_at: new Date().toISOString(),
  };
}

async function fetchSourceJugadorForGrant(
  sourceJugadorId: string
): Promise<Record<string, unknown> | null> {
  // Solo identidad/display pública: consumidores usan nombre/categoria/id +
  // loadGrantedSourceDisplayData (rating/foto). No leen email/tel/wa/fecha.
  for (const client of [supabasePublicRead, supabase]) {
    const { data, error } = await withJugadorSelectPublicFallback((cols) =>
      client
        .from("riviera_jugadores")
        .select(cols)
        .eq("id", sourceJugadorId)
        .maybeSingle()
    );

    if (!error && data) return data as unknown as Record<string, unknown>;
    if (error && !isMissingTableError(error) && client === supabase) throw error;
  }
  return null;
}

async function enrichGrantedJugadorFromSource(
  jugador: RivieraJugadorWithStats,
  sourceJugadorId: string,
  ownerOrganizadorId?: string | null
): Promise<RivieraJugadorWithStats> {
  const display = await loadGrantedSourceDisplayData(sourceJugadorId);
  if (!display) return jugador;
  return applyGrantedSourceDisplayToJugador(
    jugador,
    display,
    ownerOrganizadorId ?? undefined
  );
}

/**
 * Grants para merge en lista/ranking internos (sesión autenticada).
 * NO usar solo list_public_grants_for_ranking: esa RPC exige
 * is_organizador_ranking_publico(club) y si el club (p.ej. Club Test) no
 * publica ranking, devuelve [] → cedidos sin badge "Desde…" en lista,
 * aunque la ficha sí los detecte vía lectura directa de OPA.
 */
async function listGrantsForInternalClubMerge(organizadorId: string) {
  try {
    return await listActiveGrantedAccessForOrganizer(organizadorId);
  } catch (e) {
    console.warn(
      "[riviera-jugadores] listActiveGrantedAccessForOrganizer falló; público:",
      e
    );
    return listActiveGrantedAccessForOrganizerPublic(organizadorId);
  }
}

/** Cedidos en ranking interno: stats/rating del club dueño + metadata de acceso. */
async function enrichInternalClubJugadorGrant(
  organizadorId: string,
  jugador: RivieraJugadorWithStats,
  rpc?: RatingRpcFallbackOptions,
  grantsContext?: FindGrantedAccessMetaOptions
): Promise<RivieraJugadorWithStats> {
  const meta = await findGrantedAccessMetaForJugador(
    organizadorId,
    jugador.id,
    grantsContext
  );
  if (!meta) return jugador;

  const ownerOrgId = meta.ownerOrganizadorId;
  const withMeta: RivieraJugadorWithStats = {
    ...jugador,
    concedidoPorAdmin: true,
    grantedAccess: grantedAccessFromMeta(meta),
  };
  return enrichJugadorConcedidoClubView(
    organizadorId,
    await enrichGrantedJugadorFromSource(
      withMeta,
      meta.sourceJugadorId,
      ownerOrgId
    ),
    { rpc, grantsContext }
  );
}

async function mergeGrantedJugadoresIntoRanking(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero,
  ownRows: RivieraJugadorWithStats[],
  rpcOptions?: RatingRpcFallbackOptions
): Promise<RivieraJugadorWithStats[]> {
  const revokedLocalIds = await listRevokedGrantLocalJugadorIds(organizadorId);
  const ownRowsFiltered = excludeRevokedGrantLocalClones(ownRows, revokedLocalIds);
  const grants = await listGrantsForInternalClubMerge(organizadorId);
  const ownById = new Map(ownRowsFiltered.map((r) => [r.id, r]));
  const merged = [...ownRowsFiltered];

  for (const grant of grants) {
    if (grant.local_jugador_id) {
      const existing = ownById.get(grant.local_jugador_id);
      if (
        !existing ||
        existing.categoria !== categoria ||
        !isJugadorInGeneroBracket(existing.genero, genero)
      ) {
        continue;
      }

      const ownerOrgId = grant.owner_organizador_id;
      existing.concedidoPorAdmin = true;
      existing.grantedAccess = grantedAccessFromRow(grant);
      const enriched = await enrichGrantedJugadorFromSource(
        existing,
        grant.jugador_id,
        ownerOrgId
      );
      Object.assign(existing, enriched);
      continue;
    }

    if (mergedIncludesGrantedSource(merged, grant.jugador_id)) continue;

    const source = await fetchSourceJugadorForGrant(grant.jugador_id);
    if (!source) continue;

    const categoriaRow =
      grant.local_category?.trim() ||
      String(source.categoria ?? "open");
    if (categoriaRow !== categoria) continue;

    const nombre =
      grant.local_display_name?.trim() ||
      String(source.nombre ?? "Jugador");

    const sourceId = String(source.id ?? grant.jugador_id);
    let mapped = mapJugadorRowFromService({
      ...source,
      nombre,
      categoria: categoriaRow,
      stats: emptyLocalJugadorStats(sourceId),
    });
    if (!isJugadorInGeneroBracket(mapped.genero, genero)) continue;

    mapped = await enrichGrantedJugadorFromSource(
      mapped,
      grant.jugador_id,
      grant.owner_organizador_id
    );
    mapped.concedidoPorAdmin = true;
    mapped.grantedAccess = grantedAccessFromRow(grant);
    merged.push(mapped);
  }

  const enriched = await enrichJugadoresConcedidoClubViewBatch(
    organizadorId,
    merged,
    rpcOptions
  );
  return sortJugadoresByClubLocalPuntos(enriched);
}

function mergedIncludesGrantedSource(
  rows: RivieraJugadorWithStats[],
  sourceJugadorId: string
): boolean {
  return rows.some(
    (row) =>
      row.id === sourceJugadorId ||
      row.grantedAccess?.sourceJugadorId === sourceJugadorId
  );
}

async function mergeGrantedJugadoresIntoList(
  organizadorId: string,
  ownRows: RivieraJugadorWithStats[],
  genero?: RivieraJugadorGenero
): Promise<RivieraJugadorWithStats[]> {
  const revokedLocalIds = await listRevokedGrantLocalJugadorIds(organizadorId);
  const grants = await listGrantsForInternalClubMerge(organizadorId);
  if (grants.length === 0) {
    return excludeRevokedGrantLocalClones(ownRows, revokedLocalIds);
  }

  const ownById = new Map(ownRows.map((r) => [r.id, r]));
  const merged = excludeRevokedGrantLocalClones([...ownRows], revokedLocalIds);

  // Fase 1: grants ya ligados a una fila propia — cada uno muta un objeto
  // distinto (su `existing`), así que no compiten entre sí y pueden ir en
  // paralelo.
  await Promise.all(
    grants
      .filter((grant) => grant.local_jugador_id)
      .map(async (grant) => {
        const localId = grant.local_jugador_id;
        if (!localId) return;
        const existing = ownById.get(localId);
        if (!existing) return;
        existing.concedidoPorAdmin = true;
        existing.grantedAccess = grantedAccessFromRow(grant);
        const enriched = await enrichGrantedJugadorFromSource(
          existing,
          grant.jugador_id,
          grant.owner_organizador_id
        );
        Object.assign(existing, enriched);
      })
  );

  // Fase 2: grants que insertan un clon de un jugador de otro club. Se
  // deduplica por jugador_id de origen ANTES de disparar los fetches en
  // paralelo (incluyendo lo que la fase 1 ya dejó en `merged`), para que el
  // resultado no dependa del orden en que respondan las promesas.
  const seenSourceIds = new Set<string>();
  const uniqueSourceGrants = grants.filter((grant) => {
    if (grant.local_jugador_id) return false;
    if (mergedIncludesGrantedSource(merged, grant.jugador_id)) return false;
    if (seenSourceIds.has(grant.jugador_id)) return false;
    seenSourceIds.add(grant.jugador_id);
    return true;
  });

  const sourceResults = await Promise.all(
    uniqueSourceGrants.map(async (grant) => {
      const source = await fetchSourceJugadorForGrant(grant.jugador_id);
      if (!source) return null;

      const nombre =
        grant.local_display_name?.trim() ||
        String(source.nombre ?? "Jugador");
      const categoria =
        grant.local_category?.trim() ||
        String(source.categoria ?? "open");

      let mapped = mapJugadorRowFromService({
        ...source,
        nombre,
        categoria,
        stats: null,
      });

      if (genero && !isJugadorInGeneroBracket(mapped.genero, genero)) {
        return null;
      }

      mapped = await enrichGrantedJugadorFromSource(
        mapped,
        grant.jugador_id,
        grant.owner_organizador_id
      );
      mapped.concedidoPorAdmin = true;
      mapped.grantedAccess = grantedAccessFromRow(grant);
      return mapped;
    })
  );

  for (const mapped of sourceResults) {
    if (mapped) merged.push(mapped);
  }

  merged.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return merged;
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    msg.includes("riviera_jugadores") ||
    msg.includes("does not exist")
  );
}

function isMissingRpcError(error: { code?: string; message?: string; status?: number } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.status === 404 ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    msg.includes("could not find the function") ||
    msg.includes("riviera_jugador_interno") ||
    msg.includes("riviera_participaciones_interno") ||
    msg.includes("riviera_list_career_participaciones_public") ||
    msg.includes("get_public_career_jugador_ids") ||
    msg.includes("riviera_ranking_interno") ||
    msg.includes("refresh_jugador_stats")
  );
}

function isRlsPolicyError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return error.code === "42501" || msg.includes("row-level security");
}

async function fetchInternalClubJugadorRow(
  organizadorId: string,
  opts: { slug?: string; jugadorId?: string },
  grantsContext?: FindGrantedAccessMetaOptions,
  /**
   * Fila ya disponible en memoria para (organizadorId, jugadorId) -- p.ej. el
   * roster que enrichJugadoresOrganizerScopedStats ya trae de
   * riviera_ranking_interno_por_organizador (mapeada por el mismo
   * mapInternalClubJugadorRow que usa riviera_jugador_interno_por_id, mismo
   * shape). Evita re-pedir por RPC una fila que el llamador ya tiene
   * (incidente de rendimiento 2026-08-05, tercera fuente de N+1). Solo se usa
   * si NO está marcada como cedida -- una fila cedida ya viene mutada con
   * datos del club origen (nombre/categoria/stats), un shape distinto al que
   * produce esta función por su cuenta; para esos casos se sigue pidiendo por
   * RPC como hoy, sin cambio de comportamiento.
   */
  knownRow?: RivieraJugadorWithStats
): Promise<RivieraJugadorWithStats | null> {
  const trimmedOrg = organizadorId.trim();
  if (
    opts.jugadorId &&
    knownRow &&
    !knownRow.concedidoPorAdmin &&
    knownRow.id === opts.jugadorId &&
    knownRow.organizador_id === trimmedOrg
  ) {
    return enrichInternalClubJugadorGrant(
      trimmedOrg,
      knownRow,
      PUBLIC_ORGANIZER_RPC_FALLBACK,
      grantsContext
    );
  }
  const rpcName = opts.jugadorId
    ? "riviera_jugador_interno_por_id"
    : "riviera_jugador_interno_por_slug";
  const rpcParams = opts.jugadorId
    ? { p_organizador_id: trimmedOrg, p_jugador_id: opts.jugadorId.trim() }
    : { p_organizador_id: trimmedOrg, p_slug: (opts.slug ?? "").trim() };

  const { data, error } = await supabasePublicRead.rpc(rpcName, rpcParams);
  if (!error && data) {
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    const mapped = mapInternalClubJugadorRow(row as Record<string, unknown>);
    if (
      await isRevokedGrantLocalJugador(
        trimmedOrg,
        mapped.id,
        grantsContext?.preloadedRevokedLocalIds
      )
    )
      return null;
    return enrichInternalClubJugadorGrant(
      trimmedOrg,
      mapped,
      PUBLIC_ORGANIZER_RPC_FALLBACK,
      grantsContext
    );
  }
  if (error && !isMissingRpcError(error) && !isMissingTableError(error)) {
    const { data: authData, error: authError } = await supabase.rpc(
      rpcName,
      rpcParams
    );
    if (!authError && authData) {
      const row = Array.isArray(authData) ? authData[0] : authData;
      if (!row) return null;
      const mapped = mapInternalClubJugadorRow(row as Record<string, unknown>);
      if (
        await isRevokedGrantLocalJugador(
          trimmedOrg,
          mapped.id,
          grantsContext?.preloadedRevokedLocalIds
        )
      )
        return null;
      return enrichInternalClubJugadorGrant(
        trimmedOrg,
        mapped,
        undefined,
        grantsContext
      );
    }
    if (!isMissingRpcError(authError) && !isMissingTableError(authError)) {
      throw authError ?? error;
    }
  }

  const { data: fallbackData, error: fallbackError } =
    await withJugadorSelectPublicFallback((cols) => {
      let q = supabasePublicRead
        .from("riviera_jugadores")
        .select(jugadorSelectWithStats(cols))
        .eq("organizador_id", trimmedOrg)
        .eq("estado", "activo");

      if (opts.jugadorId) {
        q = q.eq("id", opts.jugadorId.trim());
      } else {
        q = q.eq("slug", (opts.slug ?? "").trim());
      }

      return q.maybeSingle();
    });

  if (fallbackError) {
    if (isMissingTableError(fallbackError)) return null;
    throw fallbackError;
  }
  if (!fallbackData) return null;
  const mapped = mapJugadorRowFromService(
    fallbackData as unknown as Record<string, unknown>
  );
  if (
    await isRevokedGrantLocalJugador(
      trimmedOrg,
      mapped.id,
      grantsContext?.preloadedRevokedLocalIds
    )
  )
    return null;
  return enrichInternalClubJugadorGrant(
    trimmedOrg,
    mapped,
    PUBLIC_ORGANIZER_RPC_FALLBACK,
    grantsContext
  );
}

/** Cedido sin perfil local en el club: ficha por ID del jugador origen. */
async function fetchGrantedJugadorForInternalClub(
  organizadorId: string,
  jugadorId: string,
  grantsContext?: FindGrantedAccessMetaOptions
): Promise<RivieraJugadorWithStats | null> {
  const trimmedId = jugadorId.trim();
  const meta = await findGrantedAccessMetaForJugador(
    organizadorId,
    trimmedId,
    grantsContext
  );
  if (!meta) return null;

  if (
    meta.localJugadorId &&
    meta.sourceJugadorId === trimmedId &&
    meta.localJugadorId !== trimmedId
  ) {
    return fetchInternalClubJugadorRow(
      organizadorId,
      { jugadorId: meta.localJugadorId },
      grantsContext
    );
  }

  const source = await fetchSourceJugadorForGrant(meta.sourceJugadorId);
  if (!source) return null;

  // Mismo dato que ya trae grantsContext.preloadedGrants (si vino) -- evita
  // volver a pedir la lista completa de grants solo para buscar por id.
  const grants =
    grantsContext?.preloadedGrants ??
    (await listActiveGrantedAccessForOrganizerPublic(organizadorId));
  const grant = grants.find((g) => g.id === meta.accessId);
  if (!grant) return null;

  const nombre =
    grant.local_display_name?.trim() ||
    String(source.nombre ?? "Jugador");
  const categoria =
    grant.local_category?.trim() ||
    String(source.categoria ?? "open");
  const sourceId = String(source.id ?? meta.sourceJugadorId);

  let mapped = mapJugadorRowFromService({
    ...source,
    nombre,
    categoria,
    stats: emptyLocalJugadorStats(sourceId),
  });
  mapped = await enrichGrantedJugadorFromSource(
    mapped,
    meta.sourceJugadorId,
    meta.ownerOrganizadorId
  );
  mapped.concedidoPorAdmin = true;
  mapped.grantedAccess = grantedAccessFromMeta(meta);
  return mapped;
}

function knownRowMatchesLookup(
  knownRow: RivieraJugadorWithStats,
  lookupId: string,
  organizadorId: string
): boolean {
  const org = organizadorId.trim();
  const id = lookupId.trim();
  if (!org || !id) return false;
  if (knownRow.organizador_id !== org) return false;
  if (knownRow.id === id) return true;
  const sourceId = knownRow.grantedAccess?.sourceJugadorId?.trim();
  return Boolean(sourceId && sourceId === id);
}

export async function getRivieraJugadorInternalClubById(
  jugadorId: string,
  organizadorId: string,
  grantsContext?: FindGrantedAccessMetaOptions,
  knownRow?: RivieraJugadorWithStats,
  options?: { lite?: boolean }
): Promise<RivieraJugadorWithStats | null> {
  const lite = Boolean(options?.lite);

  if (knownRow && knownRowMatchesLookup(knownRow, jugadorId, organizadorId)) {
    if (lite) {
      return enrichJugadorWithRivieraId(knownRow, { publicRanking: true });
    }
    const enrichedKnown = await enrichInternalClubJugadorGrant(
      organizadorId,
      knownRow,
      PUBLIC_ORGANIZER_RPC_FALLBACK,
      grantsContext
    );
    return enrichJugadorWithRivieraId(enrichedKnown, { publicRanking: true });
  }

  // 1) Membresía canónica del ranking público del club (0025).
  try {
    const {
      resolvePublicClubPlayerContext,
      mapPublicClubPlayerContextToJugador,
    } = await import("./publicClubPlayerContext");
    const ctx = await resolvePublicClubPlayerContext(organizadorId, jugadorId);
    if (ctx) {
      const mapped = mapPublicClubPlayerContextToJugador(ctx);
      if (lite) {
        // Hero early: sin enrich grant pesado (list_public_grants / source / stats).
        return enrichJugadorWithRivieraId(mapped, { publicRanking: true });
      }
      const enriched = await enrichInternalClubJugadorGrant(
        organizadorId,
        mapped,
        PUBLIC_ORGANIZER_RPC_FALLBACK,
        grantsContext
      );
      return enrichJugadorWithRivieraId(enriched, { publicRanking: true });
    }
  } catch (e) {
    console.warn("[getRivieraJugadorInternalClubById] public club context:", e);
  }

  // 2) Fallback legacy (RPC 0025 ausente o sin match): interno + grant TS.
  const direct = await fetchInternalClubJugadorRow(
    organizadorId,
    { jugadorId },
    grantsContext
  );
  if (direct) return enrichJugadorWithRivieraId(direct, { publicRanking: true });

  if (lite) return null;

  const granted = await fetchGrantedJugadorForInternalClub(
    organizadorId,
    jugadorId,
    grantsContext
  );
  return granted ? enrichJugadorWithRivieraId(granted, { publicRanking: true }) : null;
}

async function fetchJugadorStatsRow(
  jugadorId: string
): Promise<JugadorStats | null> {
  const { data, error } = await supabase
    .from("jugador_stats")
    .select(STATS_SELECT)
    .eq("jugador_id", jugadorId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  return data ? (data as JugadorStats) : null;
}

async function computeStatsFromParticipaciones(
  jugadorId: string
): Promise<JugadorStats> {
  const { data: jugadorRow } = await supabase
    .from("riviera_jugadores")
    .select("organizador_id")
    .eq("id", jugadorId)
    .maybeSingle();

  const rows = await listParticipaciones(jugadorId, 500);
  const stats = computeJugadorStatsFromParticipaciones(
    jugadorId,
    rows,
    (jugadorRow as { organizador_id?: string } | null)?.organizador_id ?? null
  );
  return {
    ...stats,
    updated_at: new Date().toISOString(),
  };
}

/** Escribe jugador_stats calculado desde participaciones (fuente de verdad). */
async function persistJugadorStats(stats: JugadorStats): Promise<JugadorStats> {
  const { error } = await supabase.from("jugador_stats").upsert(
    {
      jugador_id: stats.jugador_id,
      total_partidos: stats.total_partidos,
      victorias: stats.victorias,
      derrotas: stats.derrotas,
      empates: stats.empates,
      participaciones_solo: stats.participaciones_solo,
      pct_victorias: stats.pct_victorias,
      total_retas: stats.total_retas,
      total_torneos_express: stats.total_torneos_express,
      total_ligas: stats.total_ligas,
      total_americanos: stats.total_americanos,
      sets_favor_total: stats.sets_favor_total,
      sets_contra_total: stats.sets_contra_total,
      racha_actual: stats.racha_actual,
      ultima_actividad: stats.ultima_actividad,
      puntos_totales: stats.puntos_totales,
      updated_at: stats.updated_at,
    },
    { onConflict: "jugador_id" }
  );

  if (error) {
    if (isMissingTableError(error)) return stats;
    if (isRlsPolicyError(error)) return stats;
    console.warn("[riviera-jugadores] persist jugador_stats:", error);
  }

  return stats;
}

type ListRivieraJugadoresOpts = {
  search?: string;
  nivel?: string;
  activosRecientes?: boolean;
  genero?: RivieraJugadorGenero;
  /** Omite RPC de carrera por jugador (lista / sync legacy). Default false. */
  skipCareerEnrich?: boolean;
  /** Narrow projection used only by legacy player selection and sync. */
  legacyPool?: boolean;
};

/**
 * Listado interno con contacto, vía RPC SECURITY DEFINER
 * (riviera_jugadores_privados_listar) — la RPC valida ownership/admin
 * server-side, no depende del GRANT de columnas de authenticated sobre la
 * tabla. Usar solo en sync/pool/legacy. Caché con clave `|priv|` distinta
 * del list de producto.
 */
export async function listRivieraJugadoresPrivate(
  organizadorId: string,
  opts?: ListRivieraJugadoresOpts
): Promise<RivieraJugadorWithStats[]> {
  const {
    buildRivieraListCacheKeyPrivate,
    getCachedRivieraJugadoresList,
    setCachedRivieraJugadoresList,
  } = await import("./playersPoolCache");
  const key = buildRivieraListCacheKeyPrivate(organizadorId, opts);
  const cacheKey = key && opts?.legacyPool ? key + "|legacy-pool" : key;
  if (cacheKey) {
    const cached = getCachedRivieraJugadoresList(cacheKey);
    if (cached) return cached;
  }

  const query = () => supabase.rpc("riviera_jugadores_privados_listar", {
    p_organizador_id: organizadorId,
    p_genero: opts?.genero ?? null,
    p_search: opts?.search?.trim() || null,
    p_nivel: opts?.nivel || null,
  });
  let records: Record<string, unknown>[];
  if (opts?.legacyPool) {
    // Keep the owner-checked RPC, including the email used to reconcile legacy
    // contacts. Omit stats, social accounts, phone numbers and date of birth.
    records = await readPages((from, to) => query()
      .select("id,organizador_id,nombre,foto_url,email,nivel,categoria,genero,estado,legacy_player_id")
      .order("nombre").order("id").range(from, to));
  } else {
    const { data, error } = await query();
    if (error) {
      if (isMissingTableError(error) || isMissingRpcError(error)) return [];
      throw error;
    }
    records = data ?? [];
  }
  let rows = records.map(mapJugadorRowFromService);
  if (opts?.genero) {
    rows = rows.filter((row) =>
      isJugadorInGeneroBracket(row.genero, opts.genero!)
    );
  }
  if (opts?.activosRecientes) {
    rows = [...rows].sort((a, b) => {
      const da = a.stats?.ultima_actividad ?? "";
      const db = b.stats?.ultima_actividad ?? "";
      return db.localeCompare(da);
    });
  }

  rows = await mergeGrantedJugadoresIntoList(organizadorId, rows, opts?.genero);

  if (opts?.nivel) {
    rows = rows.filter((r) => r.categoria === opts.nivel);
  }

  if (!opts?.skipCareerEnrich) {
    rows = await enrichJugadoresOrganizerScopedStats(organizadorId, rows);
  }
  rows = await enrichJugadoresWithRivieraId(rows);

  if (opts?.search?.trim()) {
    const sq = opts.search.trim().toLowerCase();
    const sqCompact = sq.replace(/[^a-z0-9]/g, "");
    rows = rows.filter((r) => {
      if (r.nombre.toLowerCase().includes(sq)) return true;
      const rid = (r.riviera_id ?? "").trim().toLowerCase();
      if (!rid) return false;
      if (rid.includes(sq)) return true;
      if (sqCompact && rid.replace(/[^a-z0-9]/g, "").includes(sqCompact)) {
        return true;
      }
      return false;
    });
  }

  if (cacheKey) {
    setCachedRivieraJugadoresList(cacheKey, rows);
  }
  return rows;
}

/**
 * Listado de producto sin contacto (JUGADOR_SELECT_PUBLIC).
 * Sync/legacy deben usar listRivieraJugadoresPrivate.
 */
export async function listRivieraJugadores(
  organizadorId: string,
  opts?: ListRivieraJugadoresOpts
): Promise<RivieraJugadorWithStats[]> {
  const { buildRivieraListCacheKey } = await import("./playersPoolCache");
  return listRivieraJugadoresWithCacheKey(
    organizadorId,
    opts,
    buildRivieraListCacheKey
  );
}

async function listRivieraJugadoresWithCacheKey(
  organizadorId: string,
  opts: ListRivieraJugadoresOpts | undefined,
  buildCacheKey: (
    organizadorId: string,
    opts?: ListRivieraJugadoresOpts
  ) => string | null
): Promise<RivieraJugadorWithStats[]> {
  const {
    getCachedRivieraJugadoresList,
    setCachedRivieraJugadoresList,
  } = await import("./playersPoolCache");
  const cacheKey = buildCacheKey(organizadorId, opts);
  if (cacheKey) {
    const cached = getCachedRivieraJugadoresList(cacheKey);
    if (cached) return cached;
  }

  const buildQuery = (selectCols: string) => {
    let q = supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(selectCols))
      .eq("organizador_id", organizadorId)
      .neq("estado", "archivado")
      .order("nombre");

    if (opts?.genero === "F") {
      q = q.eq("genero", "F");
    } else if (opts?.genero === "M") {
      q = q.or("genero.eq.M,genero.is.null");
    }

    if (opts?.nivel) {
      q = q.eq("categoria", opts.nivel);
    }

    return q;
  };

  const { data, error } = await withJugadorSelectPublicFallback((cols) =>
    buildQuery(cols)
  );
  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  let rows = ((data ?? []) as unknown as Record<string, unknown>[]).map(
    (row) => mapJugadorRowFromService(row)
  );
  if (opts?.genero) {
    rows = rows.filter((row) =>
      isJugadorInGeneroBracket(row.genero, opts.genero!)
    );
  }
  if (opts?.activosRecientes) {
    rows = [...rows].sort((a, b) => {
      const da = a.stats?.ultima_actividad ?? "";
      const db = b.stats?.ultima_actividad ?? "";
      return db.localeCompare(da);
    });
  }

  rows = await mergeGrantedJugadoresIntoList(organizadorId, rows, opts?.genero);

  if (opts?.nivel) {
    rows = rows.filter((r) => r.categoria === opts.nivel);
  }

  if (!opts?.skipCareerEnrich) {
    rows = await enrichJugadoresOrganizerScopedStats(organizadorId, rows);
  }
  rows = await enrichJugadoresWithRivieraId(rows);

  if (opts?.search?.trim()) {
    const sq = opts.search.trim().toLowerCase();
    const sqCompact = sq.replace(/[^a-z0-9]/g, "");
    rows = rows.filter((r) => {
      if (r.nombre.toLowerCase().includes(sq)) return true;
      const rid = (r.riviera_id ?? "").trim().toLowerCase();
      if (!rid) return false;
      if (rid.includes(sq)) return true;
      if (sqCompact && rid.replace(/[^a-z0-9]/g, "").includes(sqCompact)) {
        return true;
      }
      return false;
    });
  }

  if (cacheKey) {
    setCachedRivieraJugadoresList(cacheKey, rows);
  }
  return rows;
}

/**
 * Ficha por id con contacto, vía RPC SECURITY DEFINER
 * (riviera_jugador_privado_por_id) — no recibe organizador_id como
 * parámetro: la RPC compara el organizador_id real de la fila contra
 * auth.uid() server-side, sin ningún parámetro con el que se pueda
 * suplantar a otro organizador. Sin stats join (igual que antes).
 */
export async function getRivieraJugadorPrivateById(
  id: string
): Promise<RivieraJugador | null> {
  const jugadorId = sanitizeUuid(id) || id.trim();
  if (!jugadorId) return null;

  const { data, error } = await supabase.rpc(
    "riviera_jugador_privado_por_id",
    { p_jugador_id: jugadorId }
  );
  if (error) {
    if (isMissingTableError(error) || isMissingRpcError(error)) return null;
    throw error;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return (row as unknown as RivieraJugador | null) ?? null;
}

export async function getRivieraJugadorBySlug(
  organizadorId: string,
  slug: string
): Promise<RivieraJugadorWithStats | null> {
  const { data, error } = await withJugadorSelectPublicFallback<
    Record<string, unknown> | null
  >((cols) =>
    supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("organizador_id", organizadorId)
      .eq("slug", slug)
      .maybeSingle()
  );

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }

  if (data) {
    const own = mapJugadorRowFromService(data as unknown as Record<string, unknown>);
    if (await isRevokedGrantLocalJugador(organizadorId, own.id)) return null;
    // Select público arriba no trae contacto (GRANT de columnas de authenticated
    // ya no incluye email/telefono/whatsapp/fecha_nacimiento). El dueño real
    // (o Admin Maestro) lo recupera vía RPC SECURITY DEFINER, que valida
    // ownership server-side sin reabrir el GRANT de tabla completa.
    const privado = await getRivieraJugadorPrivateById(own.id);
    if (privado) {
      own.email = privado.email;
      own.telefono = privado.telefono;
      own.whatsapp = privado.whatsapp;
      own.fecha_nacimiento = privado.fecha_nacimiento;
    }
    return enrichJugadorWithRivieraId(
      await enrichInternalClubJugadorGrant(organizadorId, own)
    );
  }

  const { data: grantedRow, error: grantedErr } = await withJugadorSelectPublicFallback<
    Record<string, unknown> | null
  >((cols) =>
    supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("slug", slug)
      .maybeSingle()
  );

  if (grantedErr) {
    if (isMissingTableError(grantedErr)) return null;
    throw grantedErr;
  }
  if (!grantedRow) return null;

  const ownerOrgId = String(grantedRow.organizador_id ?? "");
  if (ownerOrgId === organizadorId) return null;

  const sourceId = String(grantedRow.id ?? "");
  const meta = await findGrantedAccessMetaForJugador(organizadorId, sourceId);
  if (!meta) return null;

  const mapped = mapJugadorRowFromService(
    grantedRow as unknown as Record<string, unknown>
  );
  mapped.concedidoPorAdmin = true;
  mapped.grantedAccess = grantedAccessFromMeta(meta);
  return enrichJugadorWithRivieraId(
    await enrichGrantedJugadorFromSource(
      mapped,
      meta.sourceJugadorId,
      meta.ownerOrganizadorId
    )
  );
}

export async function getRivieraJugadorByLegacyLigaId(
  legacyLigaJugadorId: string
): Promise<RivieraJugador | null> {
  const legacyId = sanitizeUuid(legacyLigaJugadorId);
  if (!legacyId) return null;

  const { data, error } = await withJugadorSelectPublicFallback((cols) =>
    supabase
      .from("riviera_jugadores")
      .select(cols)
      .eq("legacy_liga_jugador_id", legacyId)
      .maybeSingle()
  );

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  return (data as unknown as RivieraJugador | null) ?? null;
}

export interface GetRivieraJugadorByLegacyOptions {
  /** Si hay varios perfiles con el mismo legacy (origen + clon cedido), prioriza el de otro club. */
  preferExcludingOrganizadorId?: string;
}

export async function listRivieraJugadoresByLegacyPlayerId(
  legacyPlayerId: string,
  organizadorId?: string,
  limit = 20
): Promise<RivieraJugador[]> {
  const { data, error } = await withJugadorSelectPublicFallback((cols) => {
    let q = supabase
      .from("riviera_jugadores")
      .select(cols)
      .eq("legacy_player_id", legacyPlayerId);
    if (organizadorId?.trim()) {
      q = q.eq("organizador_id", organizadorId.trim());
    }
    return q.limit(limit);
  });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return (data ?? []) as unknown as RivieraJugador[];
}

function pickRivieraJugadorByLegacy(
  rows: RivieraJugador[],
  options?: GetRivieraJugadorByLegacyOptions
): RivieraJugador | null {
  if (!rows.length) return null;
  if (rows.length === 1) return rows[0];

  const exclude = options?.preferExcludingOrganizadorId?.trim();
  if (exclude) {
    const source = rows.find((r) => r.organizador_id !== exclude);
    if (source) return source;
  }
  return rows[0];
}

export async function getRivieraJugadorByLegacyPlayerId(
  legacyPlayerId: string,
  organizadorId?: string,
  options?: GetRivieraJugadorByLegacyOptions
): Promise<RivieraJugador | null> {
  const rows = await listRivieraJugadoresByLegacyPlayerId(
    legacyPlayerId,
    organizadorId,
    organizadorId?.trim() ? 5 : 20
  );
  return pickRivieraJugadorByLegacy(rows, options);
}

export async function slugExistsForOrg(
  organizadorId: string,
  slug: string,
  genero?: RivieraJugadorGenero | null
): Promise<boolean> {
  let q = supabase
    .from("riviera_jugadores")
    .select("id")
    .eq("organizador_id", organizadorId)
    .eq("slug", slug);

  if (genero === "F") {
    q = q.eq("genero", "F");
  } else if (genero === "M") {
    q = q.or("genero.eq.M,genero.is.null");
  }

  const { data, error } = await q.maybeSingle();
  if (error && isMissingTableError(error)) return false;
  if (error) throw error;
  return !!data;
}

export async function createRivieraJugador(
  organizadorId: string,
  input: CreateRivieraJugadorInput,
  options?: {
    /**
     * SOLO para el fallback interno de getOrCreateJugadorId (sync/import de
     * eventos, jugadores históricos). NO usar desde ningún formulario de
     * alta de producto — ahí el correo debe ser siempre obligatorio.
     */
    skipEmailRequirement?: boolean;
  }
): Promise<RivieraJugador> {
  const email = options?.skipEmailRequirement
    ? normalizeOptionalEmail(input.email)
    : normalizeRequiredEmail(input.email);

  const baseSlug = slugifyJugadorNombre(input.nombre);
  const genero = input.genero ?? "M";
  const slug = await ensureUniqueSlug(baseSlug, (s) =>
    slugExistsForOrg(organizadorId, s, genero)
  );

  // INSERT ... RETURNING exige el mismo GRANT de columnas que un SELECT: el
  // authenticated ya no tiene email/telefono/whatsapp/fecha_nacimiento vía
  // tabla directa. El insert de esos valores sigue permitido (no es SELECT);
  // se completan de vuelta con lo que ya escribimos, sin reabrir el GRANT.
  const { data, error } = await withJugadorSelectPublicFallback((cols) =>
    supabase
      .from("riviera_jugadores")
      .insert({
        nombre: input.nombre.trim(),
        slug,
        email,
        telefono: input.telefono ?? null,
        whatsapp: input.whatsapp ?? null,
        nivel: input.nivel ?? "intermedio",
        categoria: input.categoria ?? "open",
        edad: input.edad ?? null,
        mano_dominante: input.mano_dominante ?? null,
        en_cancha: input.en_cancha ?? null,
        pais_codigo: normalizePaisCodigo(input.pais_codigo),
        genero,
        club: input.club ?? null,
        foto_url: input.foto_url ?? null,
        organizador_id: organizadorId,
        estado: "activo",
        visible_publico: false,
      })
      .select(cols)
      .single()
  );

  if (error) throw error;
  const jugador = {
    ...(data as unknown as RivieraJugador),
    email: email ?? null,
    telefono: input.telefono ?? null,
    whatsapp: input.whatsapp ?? null,
    fecha_nacimiento: null,
  };

  if (RIVIERA_IDENTITY_ENSURE_ENABLED) {
    const { ensureRivieraIdentity } = await import("./careerIdentity");
    void ensureRivieraIdentity(jugador.id).catch((err) => {
      console.warn("[careerIdentity] ensure after create failed:", jugador.id, err);
    });
  }

  invalidatePlayersPool(organizadorId);
  return jugador;
}

export async function updateRivieraJugador(
  id: string,
  updates: Partial<
    Pick<
      RivieraJugador,
      | "nombre"
      | "slug"
      | "email"
      | "telefono"
      | "whatsapp"
      | "nivel"
      | "categoria"
      | "edad"
      | "mano_dominante"
      | "en_cancha"
      | "pais_codigo"
      | "instagram_url"
      | "facebook_url"
      | "tiktok_url"
      | "visible_publico"
      | "genero"
      | "club"
      | "foto_url"
      | "estado"
    >
  >
): Promise<RivieraJugador> {
  const { data: rowMeta, error: metaErr } = await supabase
    .from("riviera_jugadores")
    .select("organizador_id, slug")
    .eq("id", id)
    .maybeSingle();

  if (metaErr) throw metaErr;
  if (!rowMeta?.organizador_id) {
    throw new Error("Jugador no encontrado.");
  }

  const organizadorId = String(rowMeta.organizador_id);
  const payload: Record<string, unknown> = { ...updates };

  if (updates.pais_codigo !== undefined) {
    payload.pais_codigo = normalizePaisCodigo(updates.pais_codigo);
  }

  if (updates.nombre !== undefined) {
    const trimmed = updates.nombre.trim();
    if (!trimmed) {
      throw new Error("El nombre del jugador es obligatorio.");
    }
    payload.nombre = trimmed;

    const baseSlug = slugifyJugadorNombre(trimmed);
    if (baseSlug !== rowMeta.slug) {
      payload.slug = await ensureUniqueSlug(baseSlug, async (candidate) => {
        const { data: taken } = await supabase
          .from("riviera_jugadores")
          .select("id")
          .eq("organizador_id", organizadorId)
          .eq("slug", candidate)
          .neq("id", id)
          .maybeSingle();
        return !!taken;
      });
    }
  }

  // UPDATE ... RETURNING exige el mismo GRANT de columnas que un SELECT: el
  // authenticated ya no tiene email/telefono/whatsapp/fecha_nacimiento vía
  // tabla directa. Se recuperan vía RPC (dueño ya validado por el filtro
  // organizador_id de este mismo UPDATE) para no reabrir el GRANT de tabla
  // completa y sin dejar undefined donde otros consumidores esperan el valor
  // actual (p.ej. syncRivieraJugadorToLinkedPools).
  const { data, error } = await withJugadorSelectPublicFallback((cols) =>
    supabase
      .from("riviera_jugadores")
      .update(payload)
      .eq("id", id)
      .eq("organizador_id", organizadorId)
      .select(cols)
      .single()
  );
  if (error) throw error;

  const updated = data as unknown as RivieraJugador;
  const privadoUpdated = await getRivieraJugadorPrivateById(updated.id);
  if (privadoUpdated) {
    updated.email = privadoUpdated.email;
    updated.telefono = privadoUpdated.telefono;
    updated.whatsapp = privadoUpdated.whatsapp;
    updated.fecha_nacimiento = privadoUpdated.fecha_nacimiento;
  }
  if (updated.organizador_id) {
    const { syncRivieraJugadorToLinkedPools } = await import("./playerPoolSync");
    await syncRivieraJugadorToLinkedPools(updated.organizador_id, updated);
  }
  await syncGrantedLocalsFromSource(updated.id);
  if (updated.visible_publico !== false && updated.estado !== "archivado") {
    await ensureRivieraJugadorVisibleEnRanking(updated.id);
  }
  invalidatePlayersPool(organizadorId);
  try {
    const grants = await listGranteeClubsForSourceJugador(updated.id);
    for (const g of grants) {
      invalidatePlayersPool(g.granteeOrganizadorId);
    }
  } catch (e) {
    console.warn("[playersPoolCache] invalidate grantees after update:", e);
  }
  return updated;
}

/** Jugadores importados de retas/americanos quedan visibles en ranking si suma_ranking lo permite. */
export async function ensureRivieraJugadorVisibleEnRanking(
  jugadorId: string
): Promise<void> {
  const { data: row, error: readErr } = await supabase
    .from("riviera_jugadores")
    .select("suma_ranking, estado")
    .eq("id", jugadorId)
    .maybeSingle();

  if (readErr && !isMissingTableError(readErr)) {
    console.warn("ensureRivieraJugadorVisibleEnRanking:", readErr);
    return;
  }
  if (row?.estado === "archivado" || row?.suma_ranking === false) {
    return;
  }
  // Ya visible. Reescribir activo en cada cierre de jornada era un PATCH
  // idéntico (filtro estado=neq.archivado) por jugador y por pase.
  if (row?.estado === "activo") {
    return;
  }

  const { error } = await supabase
    .from("riviera_jugadores")
    .update({ estado: "activo" })
    .eq("id", jugadorId)
    .neq("estado", "archivado");
  if (error && !isMissingTableError(error)) {
    console.warn("ensureRivieraJugadorVisibleEnRanking:", error);
  }
}

/** Activa jugadores importados (estado invitado) que ya tienen historial o puntos. */
export async function promoteImportedRivieraJugadores(
  organizadorId: string
): Promise<number> {
  try {
    const { data: rows, error } = await supabase
      .from("riviera_jugadores")
      .select(`id, stats:jugador_stats(puntos_totales, total_partidos)`)
      .eq("organizador_id", organizadorId)
      .eq("estado", "invitado");

    if (error) {
      if (isMissingTableError(error)) return 0;
      throw error;
    }

    let count = 0;
    for (const raw of rows ?? []) {
      const row = raw as Record<string, unknown>;
      const st = normalizeStatsJoin(
        row.stats as JugadorStats | JugadorStats[] | null | undefined
      );
      const jugadorId = String(row.id ?? "");
      if (!jugadorId) continue;
      const hasStats =
        (st?.puntos_totales ?? 0) > 0 || (st?.total_partidos ?? 0) > 0;
      let hasHistorial = false;
      if (!hasStats) {
        const { count: n, error: pErr } = await supabase
          .from("jugador_participaciones")
          .select("id", { count: "exact", head: true })
          .eq("jugador_id", jugadorId);
        if (!pErr) hasHistorial = (n ?? 0) > 0;
      }
      if (hasStats || hasHistorial) {
        await ensureRivieraJugadorVisibleEnRanking(jugadorId);
        count += 1;
      }
    }
    if (count > 0) {
      invalidatePlayersPool(organizadorId);
    }
    return count;
  } catch (e) {
    console.warn("promoteImportedRivieraJugadores:", e);
    return 0;
  }
}

export async function linkLegacyPlayerId(
  rivieraJugadorId: string,
  legacyPlayerId: string
): Promise<void> {
  const { error } = await supabase
    .from("riviera_jugadores")
    .update({ legacy_player_id: legacyPlayerId })
    .eq("id", rivieraJugadorId);
  if (error) throw error;

  const { data: row } = await supabase
    .from("riviera_jugadores")
    .select("organizador_id")
    .eq("id", rivieraJugadorId)
    .maybeSingle();
  const org = row?.organizador_id ? String(row.organizador_id) : "";
  if (org) invalidatePlayersPool(org);
}

export async function linkLegacyLigaJugadorId(
  rivieraJugadorId: string,
  legacyLigaJugadorId: string
): Promise<void> {
  const rivieraId = sanitizeUuid(rivieraJugadorId);
  const ligaId = sanitizeUuid(legacyLigaJugadorId);
  if (!rivieraId || !ligaId) return;

  const { error } = await supabase
    .from("riviera_jugadores")
    .update({ legacy_liga_jugador_id: ligaId })
    .eq("id", rivieraId);
  if (error) throw error;
}

/** Crea o enlaza perfil Riviera al crear un player legacy */
export async function ensureRivieraJugadorForLegacyPlayer(
  organizadorId: string,
  legacyPlayer: { id: string; name: string; email?: string | null }
): Promise<RivieraJugador | null> {
  try {
    if (
      await isJugadorImportBlocked(organizadorId, {
        nombre: legacyPlayer.name,
        legacyPlayerId: legacyPlayer.id,
      })
    ) {
      return null;
    }

    const existing = await getRivieraJugadorByLegacyPlayerId(legacyPlayer.id);
    if (existing) return existing;

    const email =
      legacyPlayer.email && !legacyPlayer.email.endsWith("@padel.local")
        ? legacyPlayer.email
        : null;

    if (email) {
      // Búsqueda por email requiere columna privada: authenticated ya no
      // puede filtrar/leer email vía tabla directa. Se resuelve por RPC
      // privada listando lo propio y comparando aquí (mismo dueño ya
      // filtrado por organizador_id, sin reabrir el GRANT de tabla completa).
      const propios = await listRivieraJugadoresPrivate(organizadorId);
      const byEmail = propios.find(
        (j) => (j.email ?? "").toLowerCase() === email.toLowerCase()
      );
      if (byEmail) {
        await linkLegacyPlayerId(byEmail.id, legacyPlayer.id);
        return byEmail;
      }
    }

    const created = await createRivieraJugador(organizadorId, {
      nombre: legacyPlayer.name,
      email,
    });
    await linkLegacyPlayerId(created.id, legacyPlayer.id);
    return created;
  } catch (e) {
    console.warn("ensureRivieraJugadorForLegacyPlayer:", e);
    return null;
  }
}

/**
 * Recalcula jugador_stats desde jugador_participaciones y lo persiste.
 * Las participaciones son la fuente de verdad (p. ej. tras borrar del historial).
 */
export async function rebuildJugadorStats(
  jugadorId: string,
  options?: {
    /**
     * Perf batch-1 (2026-08-08): el cierre de evento llama a esta función en
     * batch para TODOS los jugadores tocados y descarta el valor de retorno
     * (solo le importa que refresh_jugador_stats se haya ejecutado). El
     * SELECT de vuelta (fetchJugadorStatsRow) era un round-trip por jugador
     * completamente desperdiciado en ese caso. Callers que sí necesitan el
     * objeto de stats (p.ej. pantallas admin) NO deben pasar esta opción --
     * el comportamiento por default es idéntico al anterior.
     */
    skipRefetch?: boolean;
  }
): Promise<JugadorStats | null> {
  const { error: rpcErr } = await supabase.rpc("refresh_jugador_stats", {
    p_jugador_id: jugadorId,
  });

  const rpcMissing =
    rpcErr &&
    (isMissingTableError(rpcErr) || isMissingRpcError(rpcErr));

  if (!rpcErr) {
    if (options?.skipRefetch) return null;
    try {
      return await fetchJugadorStatsRow(jugadorId);
    } catch {
      return null;
    }
  }

  if (rpcErr && !rpcMissing) {
    console.warn("[riviera-jugadores] refresh_jugador_stats:", rpcErr);
    if (options?.skipRefetch) return null;
    try {
      return await fetchJugadorStatsRow(jugadorId);
    } catch {
      return null;
    }
  }

  try {
    const computed = await computeStatsFromParticipaciones(jugadorId);
    return await persistJugadorStats(computed);
  } catch (e) {
    console.warn("[riviera-jugadores] rebuildJugadorStats:", e);
    if (options?.skipRefetch) return null;
    try {
      return await fetchJugadorStatsRow(jugadorId);
    } catch {
      return null;
    }
  }
}

/**
 * Elimina una participación del historial (local o de otro club enlazado ROMC),
 * recalcula estadísticas y revierte ledger oficial si aplica.
 */
export async function deleteParticipacionJugador(
  organizadorId: string,
  jugadorId: string,
  participacionId: string
): Promise<JugadorStats | null> {
  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    "delete_jugador_participacion_linked",
    {
      p_organizador_id: organizadorId,
      p_view_jugador_id: jugadorId,
      p_participacion_id: participacionId,
    }
  );

  if (!rpcErr) {
    const payload = rpcData as {
      status?: string;
      rebuilt_jugador_ids?: string[];
      source_jugador_id?: string;
    } | null;
    if (payload?.status === "deleted") {
      const ids = new Set<string>([jugadorId]);
      if (payload.source_jugador_id) ids.add(payload.source_jugador_id);
      for (const id of payload.rebuilt_jugador_ids ?? []) {
        if (id) ids.add(id);
      }
      let primary: JugadorStats | null = null;
      for (const id of Array.from(ids)) {
        try {
          const stats = await rebuildJugadorStats(id);
          if (id === jugadorId) primary = stats;
        } catch (e) {
          console.warn("[riviera-jugadores] rebuild tras delete linked:", id, e);
        }
      }
      invalidatePlayersPool(organizadorId);
      for (const id of Array.from(ids)) {
        invalidateCareerIdentityCacheForPlayer(id);
      }
      return primary ?? (await fetchJugadorStatsRow(jugadorId));
    }
  }

  const rpcMsg = (rpcErr?.message ?? "").toLowerCase();
  const rpcMissing =
    rpcErr &&
    (rpcErr.code === "42883" ||
      rpcErr.code === "PGRST202" ||
      rpcMsg.includes("delete_jugador_participacion_linked"));

  if (rpcErr && !rpcMissing) {
    throw new Error(rpcErr.message || "No se pudo eliminar el registro");
  }

  const { data: jugador, error: jugErr } = await supabase
    .from("riviera_jugadores")
    .select("id")
    .eq("id", jugadorId)
    .eq("organizador_id", organizadorId)
    .maybeSingle();

  if (jugErr) {
    if (isMissingTableError(jugErr)) {
      throw new Error("El registro de jugadores no está disponible.");
    }
    throw jugErr;
  }
  if (!jugador) {
    throw new Error("Jugador no encontrado o sin permiso.");
  }

  const { data: part, error: partFetchErr } = await supabase
    .from("jugador_participaciones")
    .select("id, jugador_id, evento_nombre, puntos_obtenidos")
    .eq("id", participacionId)
    .eq("jugador_id", jugadorId)
    .maybeSingle();

  if (partFetchErr) {
    if (isMissingTableError(partFetchErr)) {
      throw new Error("El historial no está disponible.");
    }
    throw partFetchErr;
  }
  if (!part) {
    throw new Error("Registro de historial no encontrado.");
  }

  const { error: delErr } = await supabase
    .from("jugador_participaciones")
    .delete()
    .eq("id", participacionId)
    .eq("jugador_id", jugadorId);

  if (delErr) {
    if (isMissingTableError(delErr)) {
      throw new Error("No se pudo eliminar el registro.");
    }
    throw delErr;
  }

  invalidatePlayersPool(organizadorId);
  invalidateCareerIdentityCacheForPlayer(jugadorId);

  try {
    return await rebuildJugadorStats(jugadorId);
  } catch (e) {
    console.warn("[riviera-jugadores] rebuild tras eliminar participación:", e);
    return null;
  }
}

export async function listParticipaciones(
  jugadorId: string,
  limit = 100
): Promise<JugadorParticipacion[]> {
  const { data, error } = await supabase
    .from("jugador_participaciones")
    .select("*")
    .eq("jugador_id", jugadorId)
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return enrichParticipacionesOrganizadorFromEvents(
    (data ?? []) as JugadorParticipacion[]
  );
}

/** Historial scoped al club (admin autenticado). Misma lógica que vista pública interna. */
export async function listParticipacionesForOrganizador(
  jugadorId: string,
  limit = 100,
  organizadorId?: string | null
): Promise<JugadorParticipacion[]> {
  const org = organizadorId?.trim();
  if (!org) return listParticipaciones(jugadorId, limit);

  const { data, error } = await supabase.rpc("riviera_participaciones_interno", {
    p_organizador_id: org,
    p_jugador_id: jugadorId,
    p_limit: limit,
  });

  if (!error && data) {
    return filterParticipacionesForOrganizador(
      (data ?? []) as JugadorParticipacion[],
      org
    );
  }

  if (error && !isMissingRpcError(error) && !isMissingTableError(error)) {
    throw error;
  }

  return filterParticipacionesForOrganizador(
    await listParticipaciones(jugadorId, limit),
    org
  );
}

/**
 * Historial público del jugador (anon). Incluye metadata.partidos_detalle
 * — fuente única para el sitio web; no depende de matches/games borrados.
 */
export async function listParticipacionesPublic(
  jugadorId: string,
  limit = 100,
  organizadorId?: string | null
): Promise<JugadorParticipacion[]> {
  const org = organizadorId?.trim();
  if (org) {
    for (const client of [supabasePublicRead, supabase]) {
      const { data, error } = await client.rpc("riviera_participaciones_interno", {
        p_organizador_id: org,
        p_jugador_id: jugadorId,
        p_limit: limit,
      });
      if (!error && data) {
        return filterParticipacionesForOrganizador(
          (data ?? []) as JugadorParticipacion[],
          org
        );
      }
      if (
        error &&
        !isMissingRpcError(error) &&
        !isMissingTableError(error) &&
        client === supabase
      ) {
        throw error;
      }
    }

    const { data: fallbackData, error: fallbackError } = await supabasePublicRead
      .from("jugador_participaciones")
      .select("*")
      .eq("jugador_id", jugadorId)
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit);

    if (!fallbackError && fallbackData?.length) {
      return filterParticipacionesForOrganizador(
        fallbackData as JugadorParticipacion[],
        org
      );
    }
    return [];
  }

  const careerRows = await listCareerParticipacionesPublic(jugadorId, limit);
  if (careerRows) {
    return enrichParticipacionesOrganizadorFromEvents(careerRows);
  }

  const { data, error } = await supabasePublicRead
    .from("jugador_participaciones")
    .select("*")
    .eq("jugador_id", jugadorId)
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return enrichParticipacionesOrganizadorFromEvents(
    (data ?? []) as JugadorParticipacion[]
  );
}

export async function registrarParticipacion(
  params: RegistrarParticipacionParams
): Promise<string | null> {
  const { data, error } = await supabase.rpc("registrar_participacion_jugador", {
    p_jugador_id: params.jugadorId,
    p_tipo_evento: params.tipoEvento,
    p_evento_id: params.eventoId,
    p_evento_nombre: params.eventoNombre,
    p_pareja_con: params.parejaCon ?? null,
    p_resultado: params.resultado,
    p_sets_favor: params.setsFavor ?? 0,
    p_sets_contra: params.setsContra ?? 0,
    p_puntos_obtenidos: params.puntosObtenidos ?? 0,
    p_metadata: params.metadata ?? {},
    p_fecha: params.fecha ?? toMexicoCalendarDate(new Date().toISOString()),
  });

  if (error) {
    if (isMissingTableError(error)) {
      console.warn("registrarParticipacion: tabla/RPC no disponible");
      return null;
    }
    throw error;
  }
  // registrarParticipacion no recibe organizadorId en su firma (solo
  // jugadorId), así que aquí solo se invalida por jugador en todos los
  // organizadores (seguro, no requiere conocer el club). La invalidación
  // completa de playersPoolCache para el flujo de ajuste manual vive en
  // adjustRankingPuntosManual, que sí tiene organizadorId.
  invalidateCareerIdentityCacheForPlayer(params.jugadorId);
  return data as string;
}

/**
 * Igual que registrarParticipacion(), pero además escribe el ledger oficial
 * global en la MISMA transacción server-side (BLK-04) — una sola llamada RPC
 * en vez de dos por separado, para que no pueda completarse el ranking local
 * y fallar el global (o viceversa). Ver
 * supabase/migrations/0005_participacion_con_ledger.sql. Usar solo para
 * participaciones reales de evento (no ajustes manuales, que ya se excluyen
 * del ledger por su propio metadata.subtipo).
 */
export async function registrarParticipacionConLedger(
  params: RegistrarParticipacionParams
): Promise<string | null> {
  const { data, error } = await supabase.rpc(
    "registrar_participacion_jugador_con_ledger",
    {
      p_jugador_id: params.jugadorId,
      p_tipo_evento: params.tipoEvento,
      p_evento_id: params.eventoId,
      p_evento_nombre: params.eventoNombre,
      p_pareja_con: params.parejaCon ?? null,
      p_resultado: params.resultado,
      p_sets_favor: params.setsFavor ?? 0,
      p_sets_contra: params.setsContra ?? 0,
      p_puntos_obtenidos: params.puntosObtenidos ?? 0,
      p_metadata: params.metadata ?? {},
      p_fecha: params.fecha ?? toMexicoCalendarDate(new Date().toISOString()),
    }
  );

  if (error) {
    // Nunca tragar PGRST202 / RPC ausente: el cierre de carrera depende de
    // esta función. Solo degradar silenciosamente ante tabla local ausente
    // en entornos legacy sin esquema de jugadores.
    if (isMissingTableError(error) && !isMissingRpcError(error)) {
      console.warn("registrarParticipacionConLedger: tabla no disponible");
      return null;
    }
    throw error;
  }

  invalidateCareerIdentityCacheForPlayer(params.jugadorId);
  const result = data as { ok: boolean; participacion_id: string } | null;
  return result?.participacion_id ?? null;
}

/**
 * Igual que un UPDATE directo de jugador_participaciones + ledger separado,
 * pero atómico (BLK-04) — ver
 * supabase/migrations/0005_participacion_con_ledger.sql.
 */
export async function actualizarParticipacionConLedger(params: {
  participacionId: string;
  eventoNombre: string;
  resultado: RegistrarParticipacionParams["resultado"];
  setsFavor: number;
  setsContra: number;
  puntosObtenidos: number;
  parejaCon?: string | null;
  metadata: Record<string, unknown>;
}): Promise<string> {
  const { data, error } = await supabase.rpc(
    "actualizar_participacion_jugador_con_ledger",
    {
      p_participacion_id: params.participacionId,
      p_evento_nombre: params.eventoNombre,
      p_resultado: params.resultado,
      p_sets_favor: params.setsFavor,
      p_sets_contra: params.setsContra,
      p_puntos_obtenidos: params.puntosObtenidos,
      p_pareja_con: params.parejaCon ?? null,
      p_metadata: params.metadata,
    }
  );

  if (error) throw error;

  const result = data as { ok: boolean; error?: string; participacion_id?: string } | null;
  if (!result?.ok) {
    throw new Error(
      result?.error
        ? `actualizar_participacion_jugador_con_ledger: ${result.error}`
        : "actualizar_participacion_jugador_con_ledger no aplicado"
    );
  }
  return result.participacion_id ?? params.participacionId;
}

/** Ajuste manual de puntos de ranking (atómico: historial + ledger oficial). */
export async function adjustRankingPuntosManual(
  organizadorId: string,
  jugadorId: string,
  delta: number,
  motivo?: string,
  options?: { bypassPermisoCheck?: boolean; operationId?: string }
): Promise<void> {
  if (!options?.bypassPermisoCheck) {
    const { fetchOrganizadorAccountSettings } = await import(
      "../admin/accountControls"
    );
    const settings = await fetchOrganizadorAccountSettings(organizadorId);
    if (!settings.permiteAjustePuntosManuales) {
      throw new Error(
        "Tu cuenta no puede ajustar puntos manualmente. Solo se registran por partidos jugados en la app."
      );
    }
  }

  const n = Math.trunc(delta);
  if (!n) {
    throw new Error("Indica cuántos puntos sumar o restar (distinto de cero).");
  }
  const sign = n > 0 ? "+" : "";
  const nota = motivo?.trim();
  const operationId = options?.operationId?.trim() || crypto.randomUUID();

  let authorId: string | null = null;
  try {
    const { data: authData } = await supabase.auth.getUser();
    authorId = authData.user?.id ?? null;
  } catch {
    authorId = null;
  }

  const payload: RegistrarParticipacionParams = {
    jugadorId,
    tipoEvento: "liga",
    eventoId: operationId,
    eventoNombre: nota
      ? `Ajuste manual (${sign}${n} pts): ${nota}`
      : `Ajuste manual (${sign}${n} pts)`,
    resultado: "participación",
    puntosObtenidos: n,
    metadata: {
      subtipo: "ajuste_manual",
      delta: n,
      motivo: nota || null,
      organizador_id: organizadorId,
      author_id: authorId,
      operation_id: operationId,
    },
  };

  try {
    await registrarParticipacionConLedger(payload);
  } catch (err) {
    if (
      isMissingRpcError(
        err as { code?: string; message?: string; status?: number } | null
      )
    ) {
      await registrarParticipacion(payload);
    } else {
      throw err;
    }
  }
  invalidatePlayersPool(organizadorId);
  invalidateCareerIdentityCacheForPlayer(jugadorId);
}

function mapInternalClubJugadorRow(
  row: Record<string, unknown>
): RivieraJugadorWithStats {
  const stats: JugadorStats = {
    jugador_id: String(row.id),
    total_partidos: Number(row.total_partidos ?? 0),
    victorias: Number(row.victorias ?? 0),
    derrotas: Number(row.derrotas ?? 0),
    empates: Number(row.empates ?? 0),
    participaciones_solo: Number(row.participaciones_solo ?? 0),
    pct_victorias: Number(row.pct_victorias ?? 0),
    total_retas: Number(row.total_retas ?? 0),
    total_torneos_express: Number(row.total_torneos_express ?? 0),
    total_ligas: Number(row.total_ligas ?? 0),
    total_americanos: Number(row.total_americanos ?? 0),
    sets_favor_total: Number(row.sets_favor_total ?? 0),
    sets_contra_total: Number(row.sets_contra_total ?? 0),
    racha_actual: String(row.racha_actual ?? ""),
    ultima_actividad: (row.ultima_actividad as string | null) ?? null,
    puntos_totales: Number(row.puntos_totales ?? 0),
    updated_at: String(row.stats_updated_at ?? row.updated_at ?? ""),
  };
  const mapped = mapJugadorRowFromService({ ...row, stats });
  logRankingPointsAuditFromJugador(
    "rivieraJugadoresService.mapInternalClubJugadorRow (SQL RPC)",
    mapped,
    String(row.organizador_id ?? mapped.organizador_id ?? ""),
    { statsPuntosTotales: stats.puntos_totales }
  );
  return mapped;
}

function mapSitioOficialRow(
  row: Record<string, unknown>
): RivieraJugadorWithStats {
  const j = mapJugadorRowFromService(row);
  const partidos = Number(row.total_partidos ?? j.stats?.total_partidos ?? 0);
  const victorias = Number(row.victorias ?? j.stats?.victorias ?? 0);
  if (j.stats) {
    j.stats = {
      ...j.stats,
      total_partidos: partidos,
      victorias,
    };
  }
  return j;
}

/** Fusiona jugador_stats local (ajustes manuales) con puntos ROMC del ledger global. */
async function enrichOfficialSiteRankingWithLocalPuntos(
  jugadores: RivieraJugadorWithStats[]
): Promise<RivieraJugadorWithStats[]> {
  if (jugadores.length === 0) return jugadores;

  const ids = jugadores.map((j) => j.id);
  const [statsResult, officialPairs] = await Promise.all([
    supabase.from("jugador_stats").select("jugador_id, puntos_totales").in("jugador_id", ids),
    Promise.all(
      jugadores.map(async (j) => ({
        id: j.id,
        official: await resolveOfficialGlobalPuntos(j.id),
      }))
    ),
  ]);

  const { data, error } = statsResult;
  if (error) {
    console.warn("[riviera-jugadores] enrich local puntos sitio oficial:", error);
  }

  const localById = new Map(
    (data ?? []).map((row) => [
      String(row.jugador_id),
      Number(row.puntos_totales ?? 0),
    ])
  );
  const officialById = new Map(
    officialPairs.map((entry) => [entry.id, entry.official] as const)
  );

  const enriched = jugadores.map((j) => {
    const romcPts = officialById.get(j.id) ?? null;
    const localPts = localById.get(j.id);
    const statsBase = j.stats ?? {
      jugador_id: j.id,
      total_partidos: 0,
      victorias: 0,
      derrotas: 0,
      empates: 0,
      participaciones_solo: 0,
      pct_victorias: 0,
      total_retas: 0,
      total_torneos_express: 0,
      total_ligas: 0,
      total_americanos: 0,
      sets_favor_total: 0,
      sets_contra_total: 0,
      racha_actual: "",
      ultima_actividad: null,
      puntos_totales: 0,
      updated_at: "",
    };
    let stats = statsBase;
    if (romcPts != null) {
      stats = {
        ...stats,
        puntos_totales: romcPts,
      };
    } else if (localPts != null) {
      stats = {
        ...stats,
        puntos_totales: localPts,
      };
    }
    return {
      ...j,
      ...(romcPts != null ? { officialPuntosGlobal: romcPts } : {}),
      stats,
    };
  });

  return [...enriched].sort((a, b) => {
    const pa = rankingPuntosJugador(a);
    const pb = rankingPuntosJugador(b);
    if (pb !== pa) return pb - pa;
    return a.nombre.localeCompare(b.nombre, "es");
  });
}

export async function getRivieraJugadorPublicById(
  jugadorId: string
): Promise<RivieraJugadorWithStats | null> {
  const { isJugadorVisibleSitioOficial } = await import("../admin/accountControls");
  if (!(await isJugadorVisibleSitioOficial(jugadorId))) return null;

  const { data, error } = await withJugadorSelectPublicFallback((cols) =>
    supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("id", jugadorId)
      .maybeSingle()
  );

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  if (!data) return null;
  const mapped = mapJugadorRowFromService(data as unknown as Record<string, unknown>);
  return enrichJugadorWithRivieraId(
    await enrichJugadorWithGlobalGrantedAccess(mapped)
  );
}

async function readOfficialRankingFallback(
  categoria: string, genero: RivieraJugadorGenero, organizadorId?: string
): Promise<RivieraJugadorWithStats[]> {
  const columns = "id,organizador_id,nombre,slug,foto_url,categoria,genero,pais_codigo,club,estado,visible_publico,suma_ranking,rating,rating_partidos,rating_fiabilidad,puntos_totales,total_partidos,victorias";
  try {
    const rows = await readPages<Record<string, unknown>>((from, to) => {
      let query = supabase.from("riviera_jugadores_sitio_oficial")
        .select(columns).eq("categoria", categoria);
      if (organizadorId !== undefined) query = query.eq("organizador_id", organizadorId);
      query = genero === "F" ? query.eq("genero", "F") : query.or("genero.eq.M,genero.is.null");
      return query.order("nombre").order("id").range(from, to);
    });
    return rows.map(mapSitioOficialRow);
  } catch (error) {
    if (["42P01", "PGRST205"].includes((error as { code: string }).code)) return [];
    throw error;
  }
}

/** Ranking oficial global (todos los clubs con jugadores publicados). */
export async function listOfficialSiteJugadoresRankingGlobal(
  categoria: string,
  genero: RivieraJugadorGenero = "M"
): Promise<RivieraJugadorWithStats[]> {
  const generoParam = genero === "F" ? "F" : "M";
  const { data, error } = await supabase.rpc("riviera_ranking_sitio_oficial_global", {
    p_categoria: categoria,
    p_genero: generoParam,
  });

  if (!error && data) {
    const rows = (data as Record<string, unknown>[]).map(mapSitioOficialRow);
    const filtered = rows.filter((row) => isJugadorInGeneroBracket(row.genero, genero));
    return enrichJugadoresWithRivieraId(
      await enrichOfficialSiteRankingWithLocalPuntos(filtered)
    );
  }

  if (!error || !["PGRST202", "42883"].includes(error.code)) {
    throw error ?? new Error("Ranking incompleto");
  }
  const rows = await readOfficialRankingFallback(categoria, genero);
  const filtered = rows.filter((row) =>
    isJugadorInGeneroBracket(row.genero, genero)
  );
  return enrichJugadoresWithRivieraId(
    await enrichOfficialSiteRankingWithLocalPuntos(filtered)
  );
}

/** Ranking oficial por club (solo jugadores con «Sitio oficial» en admin). */
export async function listOfficialSiteJugadoresRanking(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M"
): Promise<RivieraJugadorWithStats[]> {
  const generoParam = genero === "F" ? "F" : "M";
  const { data, error } = await supabase.rpc(
    "riviera_ranking_sitio_oficial_por_organizador",
    {
      p_organizador_id: organizadorId,
      p_categoria: categoria,
      p_genero: generoParam,
    }
  );

  if (!error && data) {
    const rows = (data as Record<string, unknown>[]).map(mapSitioOficialRow);
    const filtered = rows.filter((row) => isJugadorInGeneroBracket(row.genero, genero));
    return enrichJugadoresWithRivieraId(
      await enrichOfficialSiteRankingWithLocalPuntos(filtered)
    );
  }

  if (!error || !["PGRST202", "42883"].includes(error.code)) {
    throw error ?? new Error("Ranking incompleto");
  }
  const rows = await readOfficialRankingFallback(categoria, genero, organizadorId);
  const filtered = rows.filter((row) =>
    isJugadorInGeneroBracket(row.genero, genero)
  );
  return enrichJugadoresWithRivieraId(
    await enrichOfficialSiteRankingWithLocalPuntos(filtered)
  );
}

export async function getRankingPosicionOficialEnCategoria(
  jugadorId: string,
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M"
): Promise<number | null> {
  const {
    rankingPosicionEnListaByIds,
    sortJugadoresForOfficialSiteRanking,
  } = await import("./rankingPosition");
  const list = await listOfficialSiteJugadoresRanking(
    organizadorId,
    categoria,
    genero
  );
  const sorted = sortJugadoresForOfficialSiteRanking(list);
  return rankingPosicionEnListaByIds(sorted, [jugadorId]);
}

/**
 * Posición en el ranking global de rivieraopen.com (todos los clubes publicados).
 * Nunca usar el ranking por-organizador para la ficha de jugadores en sitio oficial.
 */
export async function getRankingPosicionOficialGlobalEnCategoria(
  jugadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M",
  altJugadorId?: string | null
): Promise<number | null> {
  const {
    rankingPosicionEnListaByIds,
    sortJugadoresForOfficialSiteRanking,
  } = await import("./rankingPosition");
  const list = await listOfficialSiteJugadoresRankingGlobal(categoria, genero);
  const sorted = sortJugadoresForOfficialSiteRanking(list);
  const ids = [jugadorId, altJugadorId?.trim()].filter(
    (id): id is string => Boolean(id)
  );
  return rankingPosicionEnListaByIds(sorted, ids);
}

/** Única entrada para la ficha pública: evita mezclar ranking club vs global. */
export async function resolveRankingPosicionForPublicFicha(
  jugador: RivieraJugadorWithStats,
  options: {
    orgId?: string | null;
    internalClub?: boolean;
    preferClubRanking?: boolean;
  }
): Promise<number | null> {
  const { resolvePublicFichaRankingTarget } = await import("./publicFichaRanking");
  const { normalizeRivieraGenero } = await import("./genero");
  const genero = normalizeRivieraGenero(jugador.genero) ?? "M";
  const org = options.orgId?.trim();
  const target = resolvePublicFichaRankingTarget(jugador, {
    orgId: options.orgId,
    internalClub: options.internalClub,
    preferClubRanking: options.preferClubRanking,
  });

  if (target === "global") {
    if (
      jugador.officialPuntosGlobal == null ||
      !Number.isFinite(jugador.officialPuntosGlobal)
    ) {
      return null;
    }
    const pos = await getRankingPosicionOficialGlobalEnCategoria(
      jugador.id,
      jugador.categoria,
      genero,
      jugador.grantedAccess?.sourceJugadorId
    );
    return pos != null && pos > 0 ? pos : null;
  }

  if (target === "club" && org) {
    const { PUBLIC_ORGANIZER_RPC_FALLBACK } = await import("./publicOrganizador");
    return getRankingPosicionEnCategoria(
      org,
      jugador.id,
      jugador.categoria,
      genero,
      PUBLIC_ORGANIZER_RPC_FALLBACK
    );
  }

  return null;
}

/**
 * Ranking interno del club (appriviera): jugadores activos del organizador.
 * No filtra visible_publico (eso solo aplica en rivieraopen.com).
 */
export async function listInternalClubJugadoresRanking(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M",
  options?: RatingRpcFallbackOptions
): Promise<RivieraJugadorWithStats[]> {
  const { listInternalClubRankingResumen } = await import(
    "./internalClubRankingResumen"
  );
  const resumen = await listInternalClubRankingResumen(
    organizadorId,
    categoria,
    genero
  );
  if (resumen) {
    return stripOfficialPuntosFromInternalClubRanking(resumen, organizadorId);
  }

  const generoParam = genero === "F" ? "F" : "M";
  const rpcParams = {
    p_organizador_id: organizadorId,
    p_categoria: categoria,
    p_genero: generoParam,
  };

  let resolvedData: unknown = null;
  const { data, error } = await supabasePublicRead.rpc(
    "riviera_ranking_interno_por_organizador",
    rpcParams
  );
  if (!error && data) {
    resolvedData = data;
  } else if (error && !isMissingTableError(error) && !isMissingRpcError(error)) {
    const { data: authData, error: authError } = await supabase.rpc(
      "riviera_ranking_interno_por_organizador",
      rpcParams
    );
    if (authError) throw authError;
    resolvedData = authData;
  }

  if (resolvedData) {
    const rows = (resolvedData as Record<string, unknown>[]).map(
      mapInternalClubJugadorRow
    );
    const filtered = rows.filter((row) => isJugadorInGeneroBracket(row.genero, genero));
    const merged = await mergeGrantedJugadoresIntoRanking(
      organizadorId,
      categoria,
      genero,
      filtered,
      options
    );
    const scoped = await enrichJugadoresOrganizerScopedStats(organizadorId, merged);
    const stripped = stripOfficialPuntosFromInternalClubRanking(scoped, organizadorId);
    return enrichJugadoresWithRivieraId(stripped, { publicRanking: true });
  }

  if (error && !isMissingTableError(error) && !isMissingRpcError(error)) {
    throw error;
  }

  const { data: viewData, error: viewError } = await withJugadorSelectPublicFallback((cols) => {
    let q = supabasePublicRead
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("organizador_id", organizadorId)
      .eq("categoria", categoria)
      .eq("estado", "activo")
      .order("nombre");

    if (genero === "F") {
      q = q.eq("genero", "F");
    } else {
      q = q.or("genero.eq.M,genero.is.null");
    }

    return q;
  });

  if (viewError) {
    if (isMissingTableError(viewError)) return [];
    throw viewError;
  }

  const rows = ((viewData ?? []) as unknown as Record<string, unknown>[]).map((row) =>
    mapJugadorRowFromService(row)
  );
  const filtered = rows.filter((row) =>
    isJugadorInGeneroBracket(row.genero, genero)
  );
  const sorted = [...filtered].sort((a, b) => {
    const pa = a.stats?.puntos_totales ?? 0;
    const pb = b.stats?.puntos_totales ?? 0;
    if (pb !== pa) return pb - pa;
    return a.nombre.localeCompare(b.nombre, "es");
  });
  const merged = await mergeGrantedJugadoresIntoRanking(
    organizadorId,
    categoria,
    genero,
    sorted,
    options
  );
  const scoped = await enrichJugadoresOrganizerScopedStats(organizadorId, merged);
  return enrichJugadoresWithRivieraId(
    stripOfficialPuntosFromInternalClubRanking(scoped, organizadorId),
    { publicRanking: true }
  );
}

function stripOfficialPuntosFromInternalClubRanking(
  jugadores: RivieraJugadorWithStats[],
  organizadorId: string
): RivieraJugadorWithStats[] {
  return sortJugadoresByClubLocalPuntos(
    jugadores.map((j) => ({
      ...j,
      officialPuntosGlobal: undefined,
    })),
    organizadorId
  );
}

export async function getRivieraJugadorPublicBySlug(
  slug: string,
  organizadorId?: string | null
): Promise<RivieraJugadorWithStats | null> {
  const trimmedSlug = slug.trim();
  const trimmedOrg = organizadorId?.trim();

  if (trimmedOrg) {
    const row = await fetchInternalClubJugadorRow(trimmedOrg, {
      slug: trimmedSlug,
    });
    return row ? enrichJugadorWithRivieraId(row, { publicRanking: true }) : null;
  }

  const { data, error } = await withJugadorSelectPublicFallback((cols) => {
    let q = supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("slug", trimmedSlug)
      .eq("estado", "activo")
      .or("visible_publico.eq.true,visible_publico.is.null");

    return q.maybeSingle();
  });
  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  const j = data ? mapJugadorRowFromService(data as unknown as Record<string, unknown>) : null;
  if (!j) return null;

  const { isJugadorVisibleSitioOficial } = await import("../admin/accountControls");
  if (!(await isJugadorVisibleSitioOficial(j.id))) return null;

  return enrichJugadorWithRivieraId(await enrichJugadorWithGlobalGrantedAccess(j));
}

/** Ranking público por categoría y género (orden: más puntos, luego nombre). */
export async function listPublicJugadoresRanking(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M"
): Promise<RivieraJugadorWithStats[]> {
  const { isOrganizadorRankingPublico } = await import("../admin/accountControls");
  const publicado = await isOrganizadorRankingPublico(organizadorId);
  if (!publicado) return [];

  const { data, error } = await withJugadorSelectPublicFallback((cols) => {
    let q = supabase
      .from("riviera_jugadores")
      .select(jugadorSelectWithStats(cols))
      .eq("organizador_id", organizadorId)
      .eq("categoria", categoria)
      .eq("estado", "activo")
      .or("visible_publico.eq.true,visible_publico.is.null")
      .or("suma_ranking.eq.true,suma_ranking.is.null")
      .order("nombre");

    if (genero === "F") {
      q = q.eq("genero", "F");
    } else {
      q = q.or("genero.eq.M,genero.is.null");
    }

    return q;
  });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  const rows = ((data ?? []) as unknown as Record<string, unknown>[]).map(
    (row) => mapJugadorRowFromService(row)
  );
  const filtered = rows.filter((row) =>
    isJugadorInGeneroBracket(row.genero, genero)
  );
  const sorted = [...filtered].sort((a, b) => {
    const pa = a.stats?.puntos_totales ?? 0;
    const pb = b.stats?.puntos_totales ?? 0;
    if (pb !== pa) return pb - pa;
    return a.nombre.localeCompare(b.nombre, "es");
  });
  return enrichJugadoresWithRivieraId(sorted);
}

/**
 * Posición # en el ranking interno del club (empates comparten número).
 * 1-jugador: NO carga ni enriquece el roster completo (incidente perf ficha 2026-08-09).
 */
export async function getRankingPosicionEnCategoria(
  organizadorId: string,
  jugadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M",
  _rpcOptions?: RatingRpcFallbackOptions
): Promise<number | null> {
  const { getClubRankingPosicionForJugador } = await import("./clubRankingPosicion");
  const row = await getClubRankingPosicionForJugador(
    organizadorId,
    jugadorId,
    categoria,
    genero
  );
  return row != null && row.posicion > 0 ? row.posicion : null;
}

/**
 * Elimina un jugador del registro Riviera y todo su historial de ranking
 * (participaciones y estadísticas). No borra retas/torneos ya jugados en `players`.
 * Solo el club de registro puede ejecutar esta acción (ver canDeleteGlobalPlayer).
 *
 * IMPORTANTE: `p_organizador_id` en la RPC DEBE ser `auth.uid()`.
 * Por eso este método resuelve la sesión real y no confía ciegamente en
 * organizadorId de branding / ClubExperience (pueden diferir tras cache o admin).
 */
export async function deleteRivieraJugador(
  organizadorId: string,
  jugadorId: string
): Promise<void> {
  const { data: authData, error: authErr } = await supabase.auth.getUser();
  const sessionUserId = authData.user?.id?.trim() || null;
  if (authErr || !sessionUserId) {
    throw new Error(
      "Sesión inválida o expirada. Vuelve a iniciar sesión e intenta de nuevo."
    );
  }

  const requestedOrgId = organizadorId?.trim() || "";
  if (requestedOrgId && requestedOrgId !== sessionUserId) {
    console.warn(
      "[riviera-jugadores] deleteRivieraJugador: organizadorId ≠ auth.uid(); se usa la sesión",
      {
        requestedOrgId,
        sessionUserId,
        jugadorId,
      }
    );
  }

  // Siempre el UID de sesión (= auth.uid() en Postgres).
  const effectiveOrgId = sessionUserId;

  if (await isRevokedGrantLocalJugador(effectiveOrgId, jugadorId)) {
    throw new Error(
      "Este jugador ya no tiene acceso concedido en este club. No se puede eliminar desde aquí."
    );
  }

  const grantMeta = await findGrantedAccessMetaForJugador(
    effectiveOrgId,
    jugadorId
  );
  if (grantMeta) {
    throw new Error(
      "Este jugador está vinculado a tu club por Riviera ID o acceso concedido. " +
        "Usa «Quitar de este club» — no se borra su historial global."
    );
  }

  const { data, error: rpcErr } = await supabase.rpc("delete_riviera_jugador", {
    p_organizador_id: effectiveOrgId,
    p_jugador_id: jugadorId,
  });

  if (!rpcErr) {
    const payload = data as {
      status?: string;
      details?: Array<{ jugador_id?: string }>;
    } | null;
    if (payload?.status === "deleted") {
      invalidatePlayersPool(effectiveOrgId);
      // Borrar el origen deja obsoleto su propio bundle cacheado. Si la RPC
      // (versión cascada) reporta clones propagados en `details[].jugador_id`,
      // se invalidan también esos ids — lectura best-effort, sin asumir un
      // contrato rígido no cubierto por test (payload puede variar según la
      // versión de la RPC desplegada).
      invalidateCareerIdentityCacheForPlayer(jugadorId);
      for (const detail of payload.details ?? []) {
        if (detail?.jugador_id) {
          invalidateCareerIdentityCacheForPlayer(detail.jugador_id);
        }
      }
      return;
    }
  }

  // Solo caer al fallback si la función NO existe.
  // Antes: cualquier message con "delete_riviera_jugador" se trataba como
  // missing y se tragaba el RAISE EXCEPTION (P0001) de negocio.
  const rpcMsg = (rpcErr?.message ?? "").toLowerCase();
  const rpcMissing =
    !!rpcErr &&
    (isMissingRpcError(rpcErr) ||
      (rpcMsg.includes("could not find the function") &&
        rpcMsg.includes("delete_riviera_jugador")));

  if (rpcErr && !rpcMissing) {
    console.error("[riviera-jugadores] delete_riviera_jugador RPC error:", {
      message: rpcErr.message,
      details: (rpcErr as { details?: string }).details,
      hint: (rpcErr as { hint?: string }).hint,
      code: rpcErr.code,
      p_organizador_id: effectiveOrgId,
      requestedOrgId,
      jugadorId,
    });
    const rawMsg = (rpcErr.message ?? "").toLowerCase();
    const isRawSqlConstraint =
      rpcErr.code === "23503" ||
      rawMsg.includes("violates foreign key constraint") ||
      rawMsg.includes("update or delete on table");
    throw new Error(
      isRawSqlConstraint
        ? "No se pudo completar la baja del jugador por una referencia activa en el servidor. Intenta nuevamente o contacta soporte."
        : formatSupabaseErrorMessage(rpcErr, "No se pudo eliminar el jugador.")
    );
  }

  if (rpcErr && rpcMissing) {
    console.warn(
      "[riviera-jugadores] delete_riviera_jugador RPC no disponible; usando baja lógica segura."
    );
  }

  const { data: row, error: fetchErr } = await supabase
    .from("riviera_jugadores")
    .select("id, organizador_id, nombre, estado")
    .eq("id", jugadorId)
    .eq("organizador_id", effectiveOrgId)
    .maybeSingle();

  if (fetchErr) {
    if (isMissingTableError(fetchErr)) {
      throw new Error("El registro de jugadores no está disponible.");
    }
    throw fetchErr;
  }
  if (!row) {
    throw new Error("Jugador no encontrado o sin permiso para eliminarlo.");
  }

  const jugadorRow = mapJugadorRowFromService(
    row as unknown as Record<string, unknown>
  );
  if (!canDeleteGlobalPlayer(jugadorRow, effectiveOrgId)) {
    throw new Error(
      "Solo el club de registro puede eliminar este jugador. " +
        "Para quitarlo de tu club usa «Quitar de este club»."
    );
  }

  if (row.estado !== "archivado") {
    const { error: archiveErr } = await supabase
      .from("riviera_jugadores")
      .update({
        estado: "archivado",
        visible_publico: false,
      })
      .eq("id", jugadorId)
      .eq("organizador_id", effectiveOrgId);

    if (archiveErr) {
      if (isMissingTableError(archiveErr)) {
        throw new Error("No se pudo eliminar el jugador del registro.");
      }
      throw new Error(
        formatSupabaseErrorMessage(
          archiveErr,
          "No se pudo eliminar el jugador."
        )
      );
    }
  }
  invalidatePlayersPool(effectiveOrgId);
  invalidateCareerIdentityCacheForPlayer(jugadorId);
}

/** Alias explícito: eliminación global destructiva (solo club origen). */
export async function deleteGlobalPlayer(
  organizadorId: string,
  jugadorId: string
): Promise<void> {
  return deleteRivieraJugador(organizadorId, jugadorId);
}

export async function searchRivieraJugadoresQuick(
  organizadorId: string,
  query: string,
  limit = 12
): Promise<RivieraJugador[]> {
  const q = query.trim();
  if (!q) return [];
  const rows = await listRivieraJugadores(organizadorId, { search: q });
  return rows.slice(0, limit);
}

export async function obtenerHistorialRating(
  jugadorId: string,
  limite = 10
): Promise<RatingHistorialEntry[]> {
  const { data, error } = await supabase
    .from("rating_historial")
    .select(
      "id, fecha, rating_antes, rating_despues, delta, modo_juego, descripcion"
    )
    .eq("jugador_id", jugadorId)
    .order("fecha", { ascending: false })
    .limit(limite);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id),
      fecha: String(r.fecha),
      rating_antes: Number(r.rating_antes ?? 0),
      rating_despues: Number(r.rating_despues ?? 0),
      delta: Number(r.delta ?? 0),
      modo_juego: String(r.modo_juego ?? ""),
      descripcion: String(r.descripcion ?? ""),
    };
  });
}

/** Historial de rating para vista pública (sin sesión de organizador). */
export async function obtenerHistorialRatingPublic(
  jugadorId: string,
  limite = 10
): Promise<RatingHistorialEntry[]> {
  const { data, error } = await supabasePublicRead
    .from("rating_historial")
    .select(
      "id, fecha, rating_antes, rating_despues, delta, modo_juego, descripcion"
    )
    .eq("jugador_id", jugadorId)
    .order("fecha", { ascending: false })
    .limit(limite);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id),
      fecha: String(r.fecha),
      rating_antes: Number(r.rating_antes ?? 0),
      rating_despues: Number(r.rating_despues ?? 0),
      delta: Number(r.delta ?? 0),
      modo_juego: String(r.modo_juego ?? ""),
      descripcion: String(r.descripcion ?? ""),
    };
  });
}

/** Movimientos de nivel por partido (vista pública, p. ej. duelo 2v2). */
export async function fetchRatingMovimientosByPartidoRef(
  partidoRef: string
): Promise<RatingMovimientoPartido[]> {
  const ref = partidoRef?.trim();
  if (!ref) return [];

  const parseRows = (rows: unknown[]): RatingMovimientoPartido[] =>
    rows.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        jugadorId: String(r.jugador_id),
        ratingAntes: Number(r.rating_antes ?? 0),
        ratingDespues: Number(r.rating_despues ?? 0),
        delta: Number(r.delta ?? 0),
      };
    });

  const selectCols = "jugador_id, rating_antes, rating_despues, delta";

  const dueloMatch = ref.match(
    /^duelo2v2:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
  );
  if (dueloMatch) {
    const dueloId = dueloMatch[1];
    for (const client of [supabasePublicRead, supabase] as const) {
      const { data, error } = await client.rpc("get_public_duelo2v2_rating_moves", {
        p_duelo_id: dueloId,
      });
      if (!error && (data?.length ?? 0) > 0) {
        return parseRows(data ?? []);
      }
    }
  }

  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session) {
    const { data, error } = await supabase
      .from("rating_historial")
      .select(selectCols)
      .eq("partido_ref", ref);
    if (!error && (data?.length ?? 0) > 0) {
      return parseRows(data ?? []);
    }
  }

  const { data, error } = await supabasePublicRead
    .from("rating_historial")
    .select(selectCols)
    .eq("partido_ref", ref);

  if (error) {
    if (isMissingTableError(error)) return [];
    return [];
  }

  return parseRows(data ?? []);
}

export type { JugadorStats };
