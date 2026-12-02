import { dedupeInflight } from "../async/dedupeInflight";
import { supabase, supabasePublicRead } from "../supabaseClient";
import type { RivieraJugadorGenero } from "./genero";
import { isJugadorInGeneroBracket } from "./genero";
import type { PlayerPointsBreakdown } from "./playerPointsBreakdown";
import { sortJugadoresByClubLocalPuntos } from "./rankingPosition";
import type { JugadorStats, RivieraJugadorWithStats } from "./types";

export type InternalClubRankingResumenRow = {
  id: string;
  organizador_id: string;
  nombre: string;
  slug: string;
  foto_url: string | null;
  categoria: string;
  genero: string | null;
  pais_codigo: string | null;
  club: string | null;
  estado: string;
  visible_publico: boolean;
  suma_ranking: boolean;
  rating: number | null;
  rating_partidos: number;
  rating_fiabilidad: number | null;
  created_at: string;
  updated_at: string;
  puntos_totales: number;
  riviera_id: string | null;
  source_jugador_id: string | null;
  concedido: boolean;
  posicion: number;
};

function isMissingResumenRpcError(
  error: { code?: string; message?: string; status?: number } | null
): boolean {
  if (!error) return false;
  return (
    error.status === 404 ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    /could not find the function|schema cache/i.test(String(error.message ?? ""))
  );
}

function emptyStats(jugadorId: string, puntos: number): JugadorStats {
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
    puntos_totales: puntos,
    updated_at: new Date().toISOString(),
  };
}

function clubPointsBreakdown(
  organizadorId: string,
  puntos: number
): PlayerPointsBreakdown {
  return {
    currentClubPoints: puntos,
    careerTotalAllClubs: puntos,
    officialGlobalPoints: null,
    pointsByClub: [
      {
        organizador_id: organizadorId,
        club_name: "",
        points: puntos,
      },
    ],
  };
}

export function mapInternalClubRankingResumenRow(
  row: InternalClubRankingResumenRow,
  viewingOrganizadorId: string
): RivieraJugadorWithStats {
  const org = viewingOrganizadorId.trim();
  const puntos = Number(row.puntos_totales ?? 0);
  const sourceId = row.source_jugador_id?.trim() || null;
  const concedido = Boolean(row.concedido) || Boolean(sourceId);

  const mapped = {
    id: String(row.id),
    nombre: String(row.nombre || "Jugador"),
    slug: String(row.slug || row.id),
    foto_url: row.foto_url ?? null,
    email: null,
    telefono: null,
    whatsapp: null,
    nivel: "intermedio",
    categoria: (row.categoria || "open") as RivieraJugadorWithStats["categoria"],
    edad: null,
    mano_dominante: null,
    en_cancha: null,
    pais_codigo: row.pais_codigo ?? null,
    instagram_url: null,
    facebook_url: null,
    tiktok_url: null,
    visible_publico: Boolean(row.visible_publico),
    suma_ranking: row.suma_ranking !== false,
    genero: (row.genero as RivieraJugadorWithStats["genero"]) ?? null,
    fecha_nacimiento: null,
    club: row.club ?? null,
    organizador_id: String(row.organizador_id || org),
    estado: (row.estado as RivieraJugadorWithStats["estado"]) || "activo",
    legacy_player_id: null,
    legacy_liga_jugador_id: null,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || new Date().toISOString()),
    rating: row.rating == null ? 3 : Number(row.rating),
    rating_partidos: Number(row.rating_partidos ?? 0),
    rating_fiabilidad:
      row.rating_fiabilidad == null ? null : Number(row.rating_fiabilidad),
    riviera_id: row.riviera_id ?? null,
    stats: emptyStats(String(row.id), puntos),
    careerPuntosByClub: [{ organizadorId: org, puntos }],
    careerPuntosTotal: puntos,
    pointsBreakdown: clubPointsBreakdown(org, puntos),
    concedidoPorAdmin: concedido,
    grantedAccess: sourceId
      ? {
          accessId: `resumen:${org}:${String(row.id)}`,
          sourceJugadorId: sourceId,
          ownerOrganizadorId: String(row.organizador_id || ""),
        }
      : undefined,
  } as RivieraJugadorWithStats;

  return mapped;
}

/**
 * Ranking interno listo para podio/tabla: 1 RPC (carrera@host + grants + Riviera ID).
 * null = RPC aún no desplegada → el caller usa el camino legacy.
 */
export async function listInternalClubRankingResumen(
  organizadorId: string,
  categoria: string,
  genero: RivieraJugadorGenero = "M"
): Promise<RivieraJugadorWithStats[] | null> {
  const org = organizadorId.trim();
  if (!org) return [];

  const generoParam = genero === "F" ? "F" : "M";
  const key = `ranking-resumen:${org}:${categoria}:${generoParam}`;

  return dedupeInflight(key, async () => {
    const rpcParams = {
      p_organizador_id: org,
      p_categoria: categoria,
      p_genero: generoParam,
    };

    let data: unknown = null;
    const publicRes = await supabasePublicRead.rpc(
      "riviera_ranking_interno_resumen_por_organizador",
      rpcParams
    );
    if (!publicRes.error && publicRes.data) {
      data = publicRes.data;
    } else if (isMissingResumenRpcError(publicRes.error)) {
      return null;
    } else if (publicRes.error) {
      const authRes = await supabase.rpc(
        "riviera_ranking_interno_resumen_por_organizador",
        rpcParams
      );
      if (isMissingResumenRpcError(authRes.error)) return null;
      if (authRes.error) throw authRes.error;
      data = authRes.data;
    }

    const rows = (Array.isArray(data) ? data : []) as InternalClubRankingResumenRow[];
    const mapped = rows
      .map((row) => mapInternalClubRankingResumenRow(row, org))
      .filter((row) => isJugadorInGeneroBracket(row.genero, genero));

    return sortJugadoresByClubLocalPuntos(mapped, org);
  });
}
