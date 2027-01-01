import { isValidUuid } from "../../db/schemaHelpers";
import type { Pair } from "../../db/types";
import { supabase } from "../../supabaseClient";
import {
  buildGrantsContextForRoster,
  findGrantedAccessMetaForJugador,
} from "../organizerPlayerAccess";

type LocalPlayer = {
  id: string;
  organizador_id: string;
  legacy_player_id: string;
  categoria: string | null;
  estado: string;
  suma_ranking: boolean;
};

export type RetaCloseRoster = {
  byLegacy: ReadonlyMap<string, LocalPlayer>;
  ratingIds: ReadonlyMap<string, string>;
  revoked: Set<string>;
};

/** Solo vínculos locales inequívocos. Si se necesita importar, reparar o activar
 * un perfil, conservamos la preparación y resolución ordinarias del club. */
export async function loadRetaCloseRoster(
  org: string,
  pairs: Pair[]
): Promise<RetaCloseRoster | undefined> {
  const ids = new Set(pairs.flatMap((p) => [p.player1_id, p.player2_id]));
  if (!ids.size || ids.size > 64 || !Array.from(ids).every(isValidUuid)) return;
  const { data, error } = await supabase
    .from("riviera_jugadores")
    .select("id,organizador_id,legacy_player_id,categoria,estado,suma_ranking")
    .eq("organizador_id", org)
    .in("legacy_player_id", Array.from(ids))
    .limit(ids.size + 1);
  if (error || data?.length !== ids.size) return;

  const byLegacy = new Map<string, LocalPlayer>();
  for (const row of data as LocalPlayer[]) {
    if (
      row.organizador_id !== org ||
      !isValidUuid(row.id) ||
      !ids.has(row.legacy_player_id) ||
      byLegacy.has(row.legacy_player_id) ||
      row.estado !== "activo" ||
      row.suma_ranking !== true
    )
      return;
    byLegacy.set(row.legacy_player_id, row);
  }
  const localIds = Array.from(byLegacy.values(), (row) => row.id);
  if (new Set(localIds).size !== ids.size) return;
  const grants = await buildGrantsContextForRoster(org, localIds);
  const revoked = grants.preloadedRevokedLocalIds;
  if (!revoked || localIds.some((id) => revoked.has(id))) return;

  // La participación usa el ID local. El rating de un concedido usa el origen.
  const ratingIds = new Map<string, string>();
  for (const id of localIds) {
    const meta = await findGrantedAccessMetaForJugador(org, id, grants);
    ratingIds.set(
      id,
      meta?.localJugadorId === id && meta.sourceJugadorId ? meta.sourceJugadorId : id
    );
  }
  return { byLegacy, ratingIds, revoked };
}
