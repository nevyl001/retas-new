import type { PipelineTelemetryReport } from "./pipelineTelemetry";

export const RETA_CLOSE_STORAGE_KEY = "riviera:reta-close:v1";
const LIMIT = 5;
const stages = new Set([
  "validateParticipantsMs",
  "collectPlayerRefsMs",
  "resolveIdentitiesMs",
  "registerParticipationsMs",
  "ledgerMs",
  "ratingMs",
  "statisticsMs",
  "historyMs",
  "markFinishedMs",
  "reloadMs",
  "unassigned",
]);
const rpcs = new Set([
  "ensure_riviera_identity",
  "ensure_official_profile_link_for_participacion",
  "ensure_granted_player_local",
  "get_public_riviera_ids_for_jugadores",
  "is_jugador_import_blocked",
  "is_jugador_participacion_excluded",
  "list_public_grants_for_ranking",
  "riviera_jugadores_privados_listar",
  "registrar_participacion_jugador",
  "registrar_participacion_jugador_con_ledger",
  "aplicar_rating_partido",
  "refresh_jugador_stats",
]);

type Counts = Record<string, number>;
export type RetaCloseTelemetry = {
  durationMs: number;
  totalRequests: number;
  stageRequestCounts: Counts;
  rpcCounts: Counts;
  usedCatalogFallback: boolean;
};

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// El cliente es compartido. Nunca persistir nombres arbitrarios de operaciones.
function counts(value: unknown, allowed: Set<string>): Counts {
  const result: Counts = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, count] of Object.entries(value)) {
    if (!isCount(count)) continue;
    const name = allowed.has(key) ? key : "other";
    result[name] = (result[name] ?? 0) + count;
  }
  return result;
}

function sanitize(value: unknown): RetaCloseTelemetry | undefined {
  if (!value || typeof value !== "object") return;
  const row = value as Partial<RetaCloseTelemetry>;
  if (
    !isCount(row.durationMs) ||
    !isCount(row.totalRequests) ||
    typeof row.usedCatalogFallback !== "boolean"
  )
    return;
  const stageRequestCounts = counts(row.stageRequestCounts, stages);
  const rpcCounts = counts(row.rpcCounts, rpcs);
  const sum = (map: Counts) => Object.values(map).reduce((a, b) => a + b, 0);
  if (sum(stageRequestCounts) !== row.totalRequests || sum(rpcCounts) > row.totalRequests)
    return;
  return {
    durationMs: row.durationMs,
    totalRequests: row.totalRequests,
    stageRequestCounts,
    rpcCounts,
    usedCatalogFallback: row.usedCatalogFallback,
  };
}

export function summarizeRetaClose(
  report: PipelineTelemetryReport,
  durationMs: number,
  usedCatalogFallback: boolean
) {
  return sanitize({
    durationMs,
    usedCatalogFallback,
    totalRequests: report.requests.length,
    stageRequestCounts: report.stageRequestCounts,
    rpcCounts: report.rpcCounts,
  });
}

function previousSummaries(raw: string | null): RetaCloseTelemetry[] {
  if (!raw || raw.length > 32_768) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    return rows
      .slice(0, LIMIT - 1)
      .map(sanitize)
      .filter((row): row is RetaCloseTelemetry => row !== undefined);
  } catch {
    return [];
  }
}

/** Solo tras confirmar is_finished. Sin IDs, fechas, entradas de red ni errores. */
export function saveRetaCloseTelemetry(summary: RetaCloseTelemetry): void {
  try {
    const current = sanitize(summary);
    if (!current) return;
    const storage = window.localStorage;
    const previous = previousSummaries(storage.getItem(RETA_CLOSE_STORAGE_KEY));
    storage.setItem(RETA_CLOSE_STORAGE_KEY, JSON.stringify([current, ...previous]));
  } catch {
    // La cuota o las restricciones de privacidad nunca deben afectar al cierre.
  }
}
