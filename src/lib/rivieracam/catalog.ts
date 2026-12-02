/**
 * Fuente de catálogo Riviera Cam.
 * El demo solo se carga en desarrollo local; el build de producción no lo incluye.
 */
import type { CoverageSegment, RivieraCamClub } from "./types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "./types";

const PENDING_DAY: CoverageSegment[] = [
  {
    startMin: RIVIERACAM_TIMELINE_START_MIN,
    endMin: RIVIERACAM_TIMELINE_END_MIN,
    kind: "pending",
  },
];

/** Clubes/canchas visibles para el jugador autenticado. */
export async function loadRivieraCamCatalog(): Promise<RivieraCamClub[]> {
  if (process.env.NODE_ENV !== "development") {
    // Producción: sin catálogo DVR aún — no inventar clubes ni canchas.
    return [];
  }
  // require: Terser elimina este branch completo en production.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const demo = require("./demoCatalog") as typeof import("./demoCatalog");
  return demo.RIVIERACAM_DEMO_CLUBS;
}

/** Cobertura horaria de una cancha (grabado / hueco / pendiente). */
export async function loadCoverageForCourt(
  courtId: string
): Promise<CoverageSegment[]> {
  if (!courtId) return PENDING_DAY;
  if (process.env.NODE_ENV !== "development") {
    return PENDING_DAY;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const demo = require("./demoCatalog") as typeof import("./demoCatalog");
  return demo.getDemoCoverageForCourt(courtId);
}

/** URL reproducible para el instante elegido; null si no hay video. */
export function resolvePlayableVideoUrl(
  segment: CoverageSegment | null | undefined
): string | null {
  const url = segment?.videoUrl;
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  return trimmed ? trimmed : null;
}
