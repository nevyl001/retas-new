import { useCallback, useEffect, useRef, useState } from "react";
import { getTournamentByIdPublic } from "../lib/database";
import { resolvePublicEventLugar } from "../lib/public/eventScheduleStatus";
import { AMERICANO_PUBLIC_POLL_INTERVAL_MS } from "../lib/americano/publicPoll";
import { useTournamentMetaRealtime } from "./useTournamentMetaRealtime";
import { useVisiblePolling } from "./useVisiblePolling";

export type AmericanoPublicMeta = {
  name: string | null;
  description: string | null;
  isFinished: boolean;
  isStarted: boolean;
  programadoEn: string | null;
  programadoHasta: string | null;
  lugar: string | null;
  nivel: string | null;
  organizadorId: string | null;
};

const EMPTY_META: AmericanoPublicMeta = {
  name: null,
  description: null,
  isFinished: false,
  isStarted: false,
  programadoEn: null,
  programadoHasta: null,
  lugar: null,
  nivel: null,
  organizadorId: null,
};

function clean(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Datos de la reta en las vistas públicas de Americano. Se mantienen al día
 * mientras la página sigue abierta: Realtime + poll de respaldo (que también
 * recarga al volver a la pestaña).
 */
export function useAmericanoPublicMeta(tournamentId: string): AmericanoPublicMeta {
  const tid = tournamentId.trim();
  const [state, setState] = useState<{ tid: string; meta: AmericanoPublicMeta }>({
    tid,
    meta: EMPTY_META,
  });
  const activeTidRef = useRef<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!tid) return;
    requestRef.current += 1;
    const request = requestRef.current;
    try {
      const t = await getTournamentByIdPublic(tid);
      // Un error o una respuesta vacía conserva lo último que se mostró.
      if (!t || activeTidRef.current !== tid || request !== requestRef.current) {
        return;
      }
      const meta: AmericanoPublicMeta = {
        name: t.name || null,
        description: clean(t.description),
        isFinished: Boolean(t.is_finished),
        isStarted: Boolean(t.is_started),
        programadoEn: clean(t.programado_en),
        programadoHasta: clean(t.programado_hasta),
        lugar: resolvePublicEventLugar({
          lugar: t.lugar,
          mostrar_lugar: t.mostrar_lugar,
        }),
        nivel: clean(t.nivel),
        organizadorId: typeof t.user_id === "string" ? t.user_id : null,
      };
      setState((prev) =>
        prev.tid === tid && JSON.stringify(prev.meta) === JSON.stringify(meta)
          ? prev
          : { tid, meta }
      );
    } catch {
      /* metadatos opcionales; el live sigue funcionando */
    }
  }, [tid]);

  useEffect(() => {
    activeTidRef.current = tid;
    void load();
    return () => {
      activeTidRef.current = null;
    };
  }, [tid, load]);

  useVisiblePolling({
    callback: load,
    intervalMs: AMERICANO_PUBLIC_POLL_INTERVAL_MS,
    enabled: Boolean(tid),
    runImmediately: false,
  });

  useTournamentMetaRealtime(tid, () => {
    void load();
  });

  return state.tid === tid ? state.meta : EMPTY_META;
}
