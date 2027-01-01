import type { Game, Match } from "../db/types";
import { getGames } from "../database";
import { isMissingColumnError } from "../db/schemaHelpers";
import { idBatches, readPages } from "../db/readPages";
import { supabase } from "../supabaseClient";

/** Mantiene el orden de los partidos y de los juegos. Un lote fallido no
 * equivale a un partido sin juegos: abortar antes de registrar puntos. */
export async function loadCloseGames(matches: Match[]) {
  const gamesByMatchId = new Map<string, Game[]>(matches.map((m) => [m.id, []]));
  // Misma compatibilidad que createGame para clubes sin columnas de desempate.
  const optional = new Set([
    "is_tie_break",
    "tie_break_pair1_points",
    "tie_break_pair2_points",
  ]);
  for (const ids of idBatches(Array.from(gamesByMatchId.keys()))) {
    const games = await readPages<Game>(async (from, to) => {
      for (;;) {
        const columns = [
          "id",
          "match_id",
          "game_number",
          "pair1_games",
          "pair2_games",
        ].concat(Array.from(optional));
        const result = await supabase
          .from("games")
          .select(columns.join(","))
          .in("match_id", ids)
          .order("match_id")
          .order("game_number")
          .order("id")
          .range(from, to);
        const missing = Array.from(optional).find((col) =>
          isMissingColumnError(result.error, "games", col)
        );
        if (!missing) return result;
        optional.delete(missing);
      }
    });
    for (const game of games) gamesByMatchId.get(game.match_id)?.push(game);
  }
  return { gamesByMatchId, allGames: Array.from(gamesByMatchId.values()).flat() };
}

export async function loadGamesByMatchId(
  finishedMatches: Match[],
  getGamesFn: (matchId: string) => Promise<Game[]> = getGames
): Promise<{ gamesByMatchId: Map<string, Game[]>; allGames: Game[] }> {
  const gamesByMatchId = new Map<string, Game[]>();
  const allGames: Game[] = [];

  for (const m of finishedMatches) {
    try {
      const g = await getGamesFn(m.id);
      gamesByMatchId.set(m.id, g);
      allGames.push(...g);
    } catch {
      gamesByMatchId.set(m.id, []);
    }
  }

  return { gamesByMatchId, allGames };
}
