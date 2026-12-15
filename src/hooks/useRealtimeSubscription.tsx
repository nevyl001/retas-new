import { useEffect, useRef, useCallback, useMemo } from "react";
import { supabase } from "../lib/supabaseClient";
import { RealtimeChannel } from "@supabase/supabase-js";
import { debugLog } from "../lib/debug/debugLog";
import { useVisiblePolling } from "./useVisiblePolling";
import {
  GAMES_FILTER_CHUNK_SIZE,
  buildGamesInFilter,
  chunkIds,
  normalizeMatchIdsKey,
} from "./realtimeGamesFilter";
import { createVisibleDebouncedHandler } from "./realtimeVisibleDebounce";
import { PUBLIC_TOURNAMENT_POLL_INTERVAL_MS } from "../lib/publicTournament/publicPoll";

interface UseRealtimeSubscriptionOptions {
  tournamentId: string;
  onUpdate: () => void;
  enabled?: boolean;
  /**
   * IDs de los matches del torneo actual. La tabla `games` no tiene
   * `tournament_id` (solo `match_id`). Con filtro de servidor se usa
   * `match_id=in.(...)` en chunks; el descarte en cliente se mantiene
   * como segunda defensa.
   */
  matchIds?: string[];
  /**
   * Poll de respaldo (ms). Default 45s. `0` desactiva (si el caller ya pollea).
   */
  backupPollIntervalMs?: number;
}

const RESUBSCRIBE_DEBOUNCE_MS = 750;
const EVENT_DEBOUNCE_MS = 750;
const BACKOFF_BASE_MS = 1_500;
const BACKOFF_MAX_MS = 30_000;
const DEFAULT_BACKUP_POLL_MS = PUBLIC_TOURNAMENT_POLL_INTERVAL_MS;

/**
 * CRA: REACT_APP_REALTIME_GAMES_SERVER_FILTER.
 * Default activado; "false" / "0" = comportamiento legacy (tabla games sin filtro).
 */
export function isGamesServerFilterEnabled(): boolean {
  const raw = String(
    process.env.REACT_APP_REALTIME_GAMES_SERVER_FILTER ?? "true"
  )
    .trim()
    .toLowerCase();
  return raw !== "false" && raw !== "0";
}

/**
 * Hook para suscribirse a cambios en tiempo real de Supabase
 *
 * Se suscribe a:
 * - matches (filtro tournament_id)
 * - games (filtro match_id=in chunks si el flag está on; legacy = tabla completa)
 *
 * Poll lento de respaldo + refetch al resuscribir / reconectar.
 */
export const useRealtimeSubscription = ({
  tournamentId,
  onUpdate,
  enabled = true,
  matchIds,
  backupPollIntervalMs = DEFAULT_BACKUP_POLL_MS,
}: UseRealtimeSubscriptionOptions) => {
  const channelsRef = useRef<RealtimeChannel[]>([]);
  const isSubscribedRef = useRef(false);
  const matchIdsRef = useRef<Set<string>>(new Set());
  const subscribedKeyRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const backoffMsRef = useRef(BACKOFF_BASE_MS);
  const reconnectTimerRef = useRef<number | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const eventDebounceRef = useRef<ReturnType<
    typeof createVisibleDebouncedHandler
  > | null>(null);

  const matchIdsKey = useMemo(
    () => normalizeMatchIdsKey(matchIds),
    [matchIds]
  );

  useEffect(() => {
    matchIdsRef.current = new Set(
      matchIdsKey ? matchIdsKey.split(",") : []
    );
  }, [matchIdsKey]);

  useEffect(() => {
    const handler = createVisibleDebouncedHandler(() => {
      debugLog("🔄 Cambio detectado en tiempo real, actualizando...");
      onUpdateRef.current();
    }, EVENT_DEBOUNCE_MS);
    eventDebounceRef.current = handler;
    return () => {
      handler.dispose();
      eventDebounceRef.current = null;
    };
  }, []);

  const handleUpdate = useCallback(() => {
    eventDebounceRef.current?.schedule();
  }, []);

  const clearChannels = useCallback(() => {
    channelsRef.current.forEach((channel) => {
      try {
        supabase.removeChannel(channel);
      } catch (error) {
        console.error("Error al limpiar canal realtime:", error);
      }
    });
    channelsRef.current = [];
    isSubscribedRef.current = false;
  }, []);

  const scheduleReconnect = useCallback(
    (subscribeFn: () => void) => {
      if (reconnectTimerRef.current != null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      const delay = backoffMsRef.current;
      backoffMsRef.current = Math.min(BACKOFF_MAX_MS, delay * 2);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        subscribeFn();
        onUpdateRef.current();
      }, delay);
    },
    []
  );

  const subscribeAll = useCallback(
    (opts?: { refetchAfter?: boolean }) => {
      if (!tournamentId || !enabled) return;

      clearChannels();

      const serverFilter = isGamesServerFilterEnabled();
      const ids = matchIdsKey ? matchIdsKey.split(",") : [];
      const channels: RealtimeChannel[] = [];

      try {
        const matchesChannel = supabase
          .channel(`matches:${tournamentId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "matches",
              filter: `tournament_id=eq.${tournamentId}`,
            },
            (payload) => {
              debugLog("📊 Cambio en matches:", payload.eventType);
              handleUpdate();
            }
          )
          .subscribe((status) => {
            if (status === "SUBSCRIBED") {
              backoffMsRef.current = BACKOFF_BASE_MS;
              debugLog("✅ Suscrito a cambios en matches");
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              console.error(
                "Error en suscripción realtime de matches:",
                status
              );
              scheduleReconnect(() =>
                subscribeAll({ refetchAfter: true })
              );
            }
          });
        channels.push(matchesChannel);

        const onGamesPayload = (payload: {
          eventType?: string;
          new?: { match_id?: string } | null;
          old?: { match_id?: string } | null;
        }) => {
          const row = (payload.new ?? payload.old) as
            | { match_id?: string }
            | null;
          const matchId = row?.match_id;
          // Segunda defensa: descarte en cliente aunque el filtro de servidor falle.
          if (!matchId || !matchIdsRef.current.has(matchId)) {
            return;
          }
          debugLog("🎮 Cambio en games:", payload.eventType);
          handleUpdate();
        };

        if (!serverFilter) {
          // Legacy exacto: tabla completa sin filtro de servidor.
          const gamesChannel = supabase
            .channel(`games:${tournamentId}`)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "games",
              },
              onGamesPayload
            )
            .subscribe((status) => {
              if (status === "SUBSCRIBED") {
                backoffMsRef.current = BACKOFF_BASE_MS;
              } else if (
                status === "CHANNEL_ERROR" ||
                status === "TIMED_OUT"
              ) {
                console.error(
                  "Error en suscripción realtime de games:",
                  status
                );
                scheduleReconnect(() =>
                  subscribeAll({ refetchAfter: true })
                );
              }
            });
          channels.push(gamesChannel);
        } else if (ids.length > 0) {
          const chunks = chunkIds(ids, GAMES_FILTER_CHUNK_SIZE);
          chunks.forEach((chunk, index) => {
            const filter = buildGamesInFilter(chunk);
            const channel = supabase
              .channel(`games:${tournamentId}:${index}:${chunk[0]}`)
              .on(
                "postgres_changes",
                {
                  event: "*",
                  schema: "public",
                  table: "games",
                  filter,
                },
                onGamesPayload
              )
              .subscribe((status) => {
                if (status === "SUBSCRIBED") {
                  backoffMsRef.current = BACKOFF_BASE_MS;
                } else if (
                  status === "CHANNEL_ERROR" ||
                  status === "TIMED_OUT"
                ) {
                  console.error(
                    "Error en suscripción realtime de games (chunk):",
                    status
                  );
                  scheduleReconnect(() =>
                    subscribeAll({ refetchAfter: true })
                  );
                }
              });
            channels.push(channel);
          });
        }
        // ids.length === 0 + server filter: no suscribir games (no-op).

        channelsRef.current = channels;
        isSubscribedRef.current = true;
        subscribedKeyRef.current = `${tournamentId}|${serverFilter ? matchIdsKey : "*"}`;

        if (opts?.refetchAfter) {
          onUpdateRef.current();
        }
      } catch (error) {
        console.error(
          "Error configurando suscripciones en tiempo real:",
          error
        );
        clearChannels();
      }
    },
    [
      tournamentId,
      enabled,
      matchIdsKey,
      clearChannels,
      handleUpdate,
      scheduleReconnect,
    ]
  );

  useEffect(() => {
    if (!tournamentId || !enabled) {
      clearChannels();
      subscribedKeyRef.current = null;
      return;
    }

    const serverFilter = isGamesServerFilterEnabled();
    const nextKey = `${tournamentId}|${serverFilter ? matchIdsKey : "*"}`;

    if (subscribedKeyRef.current === nextKey && channelsRef.current.length) {
      return;
    }

    if (debounceTimerRef.current != null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    const hadPrior = subscribedKeyRef.current != null;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      subscribeAll({ refetchAfter: hadPrior });
    }, hadPrior ? RESUBSCRIBE_DEBOUNCE_MS : 0);

    return () => {
      if (debounceTimerRef.current != null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (reconnectTimerRef.current != null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      clearChannels();
      subscribedKeyRef.current = null;
    };
  }, [tournamentId, enabled, matchIdsKey, subscribeAll, clearChannels]);

  useVisiblePolling({
    callback: () => {
      onUpdateRef.current();
    },
    intervalMs: Math.max(0, backupPollIntervalMs),
    enabled: Boolean(tournamentId && enabled && backupPollIntervalMs > 0),
    runImmediately: false,
  });

  return {
    isSubscribed: isSubscribedRef.current,
    unsubscribe: () => {
      clearChannels();
      subscribedKeyRef.current = null;
    },
  };
};
