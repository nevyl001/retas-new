/**
 * Supervisor hub VPS: catálogo dinámico → CourtWorkers + clip loop.
 */
import {
  fetchActiveEndpoints,
  endpointWorkerKey,
  type CameraEndpoint,
} from "./cameraCatalog";
import { startCourtWorker, type CourtWorkerHandle } from "./courtWorker";
import { loadHubConfig, type HubConfig } from "./hubConfig";
import { startHubClipLoop, type HubClipLoopHandle } from "./hubClipLoop";
import { isR2Configured } from "./r2Client";
import { ensureDirs } from "./paths";

function log(event: string, extra: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({ event, ts: new Date().toISOString(), ...extra })
  );
}

export async function runHubDoctor(): Promise<number> {
  let hub: HubConfig;
  try {
    hub = loadHubConfig();
  } catch (e) {
    console.log(
      JSON.stringify({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      })
    );
    return 1;
  }
  const checks: Record<string, unknown> = {
    supabaseUrl: Boolean(hub.supabaseUrl),
    serviceRole: Boolean(hub.supabaseServiceRoleKey),
    apiBase: hub.apiBase,
    r2: isR2Configured(),
    ffmpegPath: hub.ffmpegPath,
    slotTimeZone: hub.slotTimeZone,
  };
  const cat = await fetchActiveEndpoints(hub);
  checks.catalogOk = cat.ok;
  checks.endpointCount = cat.ok ? cat.endpoints.length : 0;
  if (!cat.ok) checks.catalogError = cat.error;
  const ok = Boolean(checks.supabaseUrl && checks.serviceRole && checks.r2 && cat.ok);
  console.log(JSON.stringify({ ok, checks }, null, 2));
  return ok ? 0 : 1;
}

export async function runHubLoop(): Promise<void> {
  ensureDirs();
  const hub = loadHubConfig();
  if (!isR2Configured()) {
    throw new Error("hub_r2_not_configured");
  }

  const workers = new Map<string, CourtWorkerHandle>();
  let endpoints: CameraEndpoint[] = [];
  let clipLoop: HubClipLoopHandle | null = null;
  let stopped = false;

  const syncWorkers = (next: CameraEndpoint[]) => {
    endpoints = next.filter((e) => e.recordingEnabled);
    const wanted = new Set(endpoints.map(endpointWorkerKey));

    for (const [key, w] of workers) {
      if (!wanted.has(key)) {
        w.stop();
        workers.delete(key);
        log("hub_worker_removed", { key });
      }
    }
    for (const ep of endpoints) {
      const key = endpointWorkerKey(ep);
      if (workers.has(key)) continue;
      if (!ep.rtspMainUrl && !ep.nvrHost) {
        log("hub_worker_skip_no_source", {
          key,
          clubSlug: ep.clubSlug,
          channel: ep.channel,
        });
        continue;
      }
      const handle = startCourtWorker({ hub, endpoint: ep });
      workers.set(key, handle);
    }
  };

  const refreshCatalog = async () => {
    const cat = await fetchActiveEndpoints(hub);
    if (!cat.ok) {
      log("hub_catalog_error", { error: cat.error });
      return;
    }
    log("hub_catalog_ok", { count: cat.endpoints.length });
    syncWorkers(cat.endpoints);
  };

  const onStop = () => {
    if (stopped) return;
    stopped = true;
    clipLoop?.stop();
    for (const w of workers.values()) w.stop();
    workers.clear();
    log("hub_stopped");
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  log("hub_started", {
    apiBase: hub.apiBase,
    catalogPollMs: hub.catalogPollMs,
    clipPollMs: hub.clipPollMs,
    slotTimeZone: hub.slotTimeZone,
  });

  await refreshCatalog();
  clipLoop = startHubClipLoop({
    hub,
    getEndpoints: () => endpoints,
  });

  while (!stopped) {
    await new Promise((r) => setTimeout(r, hub.catalogPollMs));
    if (stopped) break;
    await refreshCatalog();
  }
}
