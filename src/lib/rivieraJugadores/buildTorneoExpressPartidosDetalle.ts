import type { Pair } from "../db/types";
import {
  eliminatoriaBracketSize,
  labelRondaEliminatoria,
  totalRondasEliminatoria,
} from "../torneoExpress/bracketRounds";
import { careerPairFromSide } from "../torneoExpress/participantesSnapshot";
import type {
  TorneoExpressBundle,
  TorneoExpressEliminatoriaPartido,
  TorneoExpressPartido,
} from "../torneoExpress/types";
import {
  formatRivalPair,
  resultadoFromScores,
  type PartidoDetalle,
} from "../shared/buildPartidosDetalle";

function pairLabel(pair: Pair | undefined): string {
  if (!pair) return "Rival";
  return formatRivalPair(pair.player1_name, pair.player2_name);
}

function appendForPlayer(
  byPlayer: Map<string, PartidoDetalle[]>,
  playerId: string | undefined,
  row: PartidoDetalle
) {
  if (!playerId) return;
  const existing = byPlayer.get(playerId);
  if (existing) existing.push(row);
  else byPlayer.set(playerId, [row]);
}

function pushMatchForPairPlayers(
  byPlayer: Map<string, PartidoDetalle[]>,
  own: Pair | undefined,
  opp: Pair | undefined,
  base: Omit<PartidoDetalle, "rival_legacy_ids" | "partner_legacy_ids" | "rival"> & {
    rival?: string;
  }
) {
  if (!own) return;
  const rivalLegacyIds = [opp?.player1_id, opp?.player2_id].filter(
    (id): id is string => Boolean(id)
  );
  const rival = base.rival ?? pairLabel(opp);

  for (const playerId of [own.player1_id, own.player2_id]) {
    if (!playerId) continue;
    const partners = [own.player1_id, own.player2_id].filter(
      (id): id is string => Boolean(id) && id !== playerId
    );
    appendForPlayer(byPlayer, playerId, {
      ...base,
      rival,
      rival_legacy_ids: rivalLegacyIds.length ? rivalLegacyIds : undefined,
      partner_legacy_ids: partners.length ? partners : undefined,
    });
  }
}

function resolveGrupoFase(
  grupoNombre: string | null | undefined,
  ronda: number | null | undefined
): string {
  const grupo = grupoNombre?.trim();
  const rondaLabel =
    typeof ronda === "number" && ronda > 0 ? `Ronda ${ronda}` : null;
  if (grupo && rondaLabel) return `${grupo} · ${rondaLabel}`;
  if (grupo) return grupo;
  if (rondaLabel) return rondaLabel;
  return "Grupos";
}

function resolveElimFase(
  bundle: TorneoExpressBundle,
  partido: TorneoExpressEliminatoriaPartido
): string {
  const fase = bundle.torneo.fase_eliminacion;
  if (!fase) {
    return partido.ronda != null
      ? `Eliminatoria · Ronda ${partido.ronda}`
      : "Eliminatoria";
  }
  const slots = eliminatoriaBracketSize(fase, bundle.torneo.bracket_slots);
  const total = totalRondasEliminatoria(fase, slots);
  return labelRondaEliminatoria(fase, partido.ronda, total, slots);
}

function pushScoredPartido(
  byPlayer: Map<string, PartidoDetalle[]>,
  local: Pair | undefined,
  visit: Pair | undefined,
  puntosLocal: number | null | undefined,
  puntosVisit: number | null | undefined,
  meta: {
    id: string;
    ronda: number;
    fase: string;
    fecha: string;
  }
) {
  if (puntosLocal == null || puntosVisit == null) return;
  if (puntosLocal === 0 && puntosVisit === 0) return;

  pushMatchForPairPlayers(byPlayer, local, visit, {
    id: meta.id,
    ronda: meta.ronda,
    fase: meta.fase,
    games_favor: puntosLocal,
    games_contra: puntosVisit,
    resultado: resultadoFromScores(puntosLocal, puntosVisit),
    fecha: meta.fecha,
  });
  pushMatchForPairPlayers(byPlayer, visit, local, {
    id: meta.id,
    ronda: meta.ronda,
    fase: meta.fase,
    games_favor: puntosVisit,
    games_contra: puntosLocal,
    resultado: resultadoFromScores(puntosVisit, puntosLocal),
    fecha: meta.fecha,
  });
}

function resolveGrupoPair(
  partido: TorneoExpressPartido,
  side: "local" | "visitante",
  pairMap: Map<string, Pair>
): Pair | undefined {
  const pairId =
    side === "local" ? partido.pareja_local_id : partido.pareja_visitante_id;
  const snap =
    side === "local"
      ? partido.participantes?.local
      : partido.participantes?.visitante;
  return careerPairFromSide(pairId, snap, pairMap.get(pairId));
}

/**
 * Detalle partido a partido por legacy_player_id para Torneo Express
 * (grupos + eliminatoria).
 */
export function buildTorneoExpressPartidosDetalleByLegacyPlayerId(
  bundle: TorneoExpressBundle,
  pairMap: Map<string, Pair>
): Map<string, PartidoDetalle[]> {
  const byPlayer = new Map<string, PartidoDetalle[]>();
  const grupoById = new Map(bundle.grupos.map((g) => [g.id, g]));

  for (const [grupoId, partidos] of Object.entries(bundle.partidosPorGrupo)) {
    const grupo = grupoById.get(grupoId);
    for (const partido of partidos) {
      if (partido.estado !== "jugado") continue;
      const local = resolveGrupoPair(partido, "local", pairMap);
      const visit = resolveGrupoPair(partido, "visitante", pairMap);
      pushScoredPartido(
        byPlayer,
        local,
        visit,
        partido.puntos_local,
        partido.puntos_visitante,
        {
          id: partido.id,
          ronda: partido.ronda ?? partido.orden ?? 1,
          fase: resolveGrupoFase(grupo?.nombre, partido.ronda),
          fecha: partido.programado_en ?? partido.created_at ?? "",
        }
      );
    }
  }

  for (const partido of bundle.eliminatoriaPartidos) {
    if (partido.estado !== "jugado" || partido.es_bye) continue;
    if (!partido.pareja_local_id || !partido.pareja_visitante_id) continue;
    const local = pairMap.get(partido.pareja_local_id);
    const visit = pairMap.get(partido.pareja_visitante_id);
    pushScoredPartido(
      byPlayer,
      local,
      visit,
      partido.puntos_local,
      partido.puntos_visitante,
      {
        id: partido.id,
        ronda: partido.ronda,
        fase: resolveElimFase(bundle, partido),
        fecha: partido.programado_en ?? partido.created_at ?? "",
      }
    );
  }

  byPlayer.forEach((detalle, playerId) => {
    byPlayer.set(
      playerId,
      [...detalle].sort(
        (a, b) =>
          a.fecha.localeCompare(b.fecha) ||
          a.ronda - b.ronda ||
          (a.id ?? "").localeCompare(b.id ?? "")
      )
    );
  });

  return byPlayer;
}
