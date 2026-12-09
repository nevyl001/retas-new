/**
 * Worker aislado por cancha: RTSP continuo + backfill VOD con backoff.
 */
import type { CameraEndpoint } from "./cameraCatalog";
import { endpointWorkerKey } from "./cameraCatalog";
import type { HubConfig } from "./hubConfig";
import { recordRtspSlot } from "./rtspRecorder";
import { runVodBackfill } from "./vodBackfill";
import {
  currentOpenSlot,
  lastClosedSlot,
  msUntilNextSlotBoundary,
  workerBackoffMs,
} from "./slotClock";

export type CourtWorkerHandle = {
  key: string;
  endpoint: CameraEndpoint;
  stop: () => void;
};

function log(event: string, extra: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      event,
      ts: new Date().toISOString(),
      ...extra,
    })
  );
}

/**
 * Arranca un loop independiente. Fallos de red → backoff 30→60→120s
 * sin tumbar otros workers.
 */
export function startCourtWorker(input: {
  hub: HubConfig;
  endpoint: CameraEndpoint;
}): CourtWorkerHandle {
  const key = endpointWorkerKey(input.endpoint);
  let stopped = false;
  let failStreak = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void tick();
    }, Math.max(250, ms));
  };

  const tick = async () => {
    if (stopped) return;
    const ep = input.endpoint;
    try {
      if (!ep.rtspMainUrl) {
        log("court_worker_skip", {
          key,
          reason: "no_rtsp_main",
        });
        // Sin RTSP: solo backfill ocasional y espera larga.
        if (ep.nvrHost) {
          await runVodBackfill({
            hub: input.hub,
            endpoint: ep,
            maxSlots: 1,
          }).catch((e) => {
            log("court_worker_backfill_error", {
              key,
              error: e instanceof Error ? e.message : String(e),
            });
          });
        }
        failStreak = 0;
        schedule(60_000);
        return;
      }

      const open = currentOpenSlot(input.hub.slotTimeZone);
      // Graba el slot abierto hasta el boundary; al terminar sube a R2.
      const recorded = await recordRtspSlot({
        hub: input.hub,
        endpoint: ep,
        date: open.date,
        startMin: open.startMin,
        durationSec: open.remainingSec,
      });

      if (!recorded.ok) {
        failStreak += 1;
        const wait = workerBackoffMs(failStreak - 1);
        log("court_worker_rtsp_failed", {
          key,
          clubSlug: ep.clubSlug,
          channel: ep.channel,
          error: recorded.error,
          failStreak,
          backoffMs: wait,
          stderrTail: (recorded.stderr || "").slice(-400),
        });
        schedule(wait);
        return;
      }

      failStreak = 0;
      log("court_worker_slot_ok", {
        key,
        clubSlug: ep.clubSlug,
        channel: ep.channel,
        objectKey: recorded.objectKey,
        byteSize: recorded.byteSize,
        skipped: Boolean(recorded.skipped),
        date: recorded.date,
        startMin: recorded.startMin,
      });

      // Tras un slot OK, intenta 1–2 huecos viejos (no bloquea el siguiente).
      void runVodBackfill({
        hub: input.hub,
        endpoint: ep,
        maxSlots: 2,
      }).catch((e) => {
        log("court_worker_backfill_error", {
          key,
          error: e instanceof Error ? e.message : String(e),
        });
      });

      // Espera al próximo boundary (+ margen) o reentra si el slot sigue abierto.
      const wait = Math.min(
        60_000,
        Math.max(1_000, msUntilNextSlotBoundary(input.hub.slotTimeZone) + 800)
      );
      schedule(wait);
    } catch (e) {
      failStreak += 1;
      const wait = workerBackoffMs(failStreak - 1);
      log("court_worker_exception", {
        key,
        error: e instanceof Error ? e.message : String(e),
        failStreak,
        backoffMs: wait,
        closedSlot: lastClosedSlot(input.hub.slotTimeZone),
      });
      schedule(wait);
    }
  };

  log("court_worker_started", {
    key,
    clubSlug: input.endpoint.clubSlug,
    channel: input.endpoint.channel,
    hasRtsp: Boolean(input.endpoint.rtspMainUrl),
  });
  schedule(500);

  return {
    key,
    endpoint: input.endpoint,
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      log("court_worker_stopped", { key });
    },
  };
}
