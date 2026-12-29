import { useEffect, useMemo, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { debugLog } from "../lib/debug/debugLog";
import { supabase } from "../lib/supabaseClient";
import {
  GAMES_FILTER_CHUNK_SIZE,
  chunkIds,
  normalizeMatchIdsKey,
} from "./realtimeGamesFilter";
import { createVisibleDebouncedHandler } from "./realtimeVisibleDebounce";

interface UseLigaRealtimeOptions {
  ligaId: string | null | undefined;
  /** jornada_id de la liga actual; liga_partidos no tiene columna liga_id directa. */
  jornadaIds: string[];
  onUpdate: () => void;
  enabled?: boolean;
}

const REALTIME_DEBOUNCE_MS = 750;

function buildJornadaInFilter(ids: string[]): string {
  return `jornada_id=in.(${ids.join(",")})`;
}

/**
 * Realtime para vistas públicas de Liga (detalle/jornada).
 * - liga_jornadas / liga_inscripciones: filtro por liga_id
 * - liga_partidos: filtro por jornada_id=in.(...) en chunks (sin tabla completa)
 * - debounce + pausa si la pestaña está oculta
 */
export const useLigaRealtime = ({
  ligaId,
  jornadaIds,
  onUpdate,
  enabled = true,
}: UseLigaRealtimeOptions) => {
  const jornadaIdsRef = useRef<Set<string>>(new Set());
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const jornadaIdsKey = useMemo(
    () => normalizeMatchIdsKey(jornadaIds),
    [jornadaIds]
  );

  useEffect(() => {
    jornadaIdsRef.current = new Set(
      jornadaIdsKey ? jornadaIdsKey.split(",") : []
    );
  }, [jornadaIdsKey]);

  useEffect(() => {
    if (!ligaId || !enabled) return;

    const debounced = createVisibleDebouncedHandler(
      () => onUpdateRef.current(),
      REALTIME_DEBOUNCE_MS
    );

    const channels: RealtimeChannel[] = [];

    const main = supabase
      .channel(`liga:${ligaId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "liga_jornadas",
          filter: `liga_id=eq.${ligaId}`,
        },
        () => {
          debugLog("🔄 Cambio en liga_jornadas");
          debounced.schedule();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "liga_inscripciones",
          filter: `liga_id=eq.${ligaId}`,
        },
        () => {
          debugLog("🔄 Cambio en liga_inscripciones");
          debounced.schedule();
        }
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") {
          console.warn(
            "⚠️ Error en suscripción realtime de liga, usando polling como fallback"
          );
        }
      });
    channels.push(main);

    const ids = jornadaIdsKey ? jornadaIdsKey.split(",") : [];
    if (ids.length > 0) {
      const chunks = chunkIds(ids, GAMES_FILTER_CHUNK_SIZE);
      chunks.forEach((chunk, index) => {
        const channel = supabase
          .channel(`liga-partidos:${ligaId}:${index}:${chunk[0]}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "liga_partidos",
              filter: buildJornadaInFilter(chunk),
            },
            (payload) => {
              const next = payload.new as { jornada_id?: string } | null;
              const prev = payload.old as { jornada_id?: string } | null;
              const jornadaId = next?.jornada_id ?? prev?.jornada_id;
              // El canal ya está filtrado a estas jornadas. Si el evento
              // llega sin jornada_id, igual hay que recargar: descartarlo
              // deja la vista pública en la ronda anterior.
              if (!jornadaId || jornadaIdsRef.current.has(jornadaId)) {
                debugLog("🔄 Cambio en liga_partidos de esta liga");
                debounced.schedule();
              }
            }
          )
          .subscribe();
        channels.push(channel);
      });
    }

    return () => {
      debounced.dispose();
      for (const channel of channels) {
        try {
          supabase.removeChannel(channel);
        } catch (error) {
          console.error("Error al desuscribirse de liga realtime:", error);
        }
      }
    };
  }, [ligaId, enabled, jornadaIdsKey]);
};
