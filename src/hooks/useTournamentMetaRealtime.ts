import { useEffect, useRef } from "react";
import { supabase } from "../lib/supabaseClient";
import { createVisibleDebouncedHandler } from "./realtimeVisibleDebounce";

const REALTIME_DEBOUNCE_MS = 500;
let channelSeq = 0;

/**
 * Avisa cuando cambian los datos de la reta (horario, nombre, sede…).
 * Canal propio: si falla, no afecta el canal de marcadores y queda el poll.
 */
export function useTournamentMetaRealtime(
  tournamentId: string | null | undefined,
  onUpdate: () => void
): void {
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const tid = tournamentId?.trim() ?? "";

  useEffect(() => {
    if (!tid) return;

    const debounced = createVisibleDebouncedHandler(
      () => onUpdateRef.current(),
      REALTIME_DEBOUNCE_MS
    );
    let connectedBefore = false;
    channelSeq += 1;

    const channel = supabase
      .channel(`tournament-meta:${tid}:${channelSeq}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "tournaments",
          filter: `id=eq.${tid}`,
        },
        () => debounced.schedule()
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          // Recupera cambios ocurridos mientras no había conexión.
          if (connectedBefore) debounced.schedule();
          connectedBefore = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          connectedBefore = true;
        }
      });

    return () => {
      debounced.dispose();
      void supabase.removeChannel(channel);
    };
  }, [tid]);
}
