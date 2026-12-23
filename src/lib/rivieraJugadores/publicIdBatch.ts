import { dedupeInflight } from "../async/dedupeInflight";
import { supabasePublicRead } from "../supabaseClient";

// Sólo lecturas públicas concurrentes. Nunca reutilizar sesiones ni guardar resultados.
export function publicIdBatch(ids: string[]) {
  const sorted = Array.from(new Set(ids)).sort();
  return dedupeInflight("publicIdBatch:" + JSON.stringify(sorted), async () =>
    await supabasePublicRead.rpc("get_public_riviera_ids_for_jugadores", {
      p_jugador_ids: sorted,
    })
  );
}
