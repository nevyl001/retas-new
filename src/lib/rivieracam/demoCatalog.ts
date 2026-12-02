/**
 * Catálogo de demostración — solo desarrollo local (npm start).
 * No debe importarse de forma estática desde el grafo de producción.
 *
 * La foto panorámica autorizada se usa como portada editorial de Riviera Cam,
 * no como foto de sede. Las canchas demo sin foto propia usan pieza gráfica.
 */
import type { CoverageSegment, RivieraCamClub } from "./types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "./types";

/** Dos clubes de demostración — cada uno solo muestra sus canchas. */
export const RIVIERACAM_DEMO_CLUBS: RivieraCamClub[] = [
  {
    id: "demo-club-acapulco",
    name: "Riviera Open Acapulco",
    timeZone: "America/Mexico_City",
    courts: [
      {
        id: "aca-c1",
        name: "Cancha Central",
        photoUrl: null,
      },
      {
        id: "aca-c2",
        name: "Cancha 2",
        photoUrl: null,
      },
      {
        id: "aca-c3",
        name: "Cancha Terraza Norte",
        photoUrl: null,
      },
      {
        id: "aca-c4",
        name: "Cancha VIP Cristal",
        photoUrl: null,
      },
    ],
  },
  {
    id: "demo-club-hack",
    name: "Hack Pádel Warehouse",
    timeZone: "America/Mexico_City",
    courts: [
      {
        id: "hack-a",
        name: "Cancha A — Panorámica",
        photoUrl: null,
      },
      {
        id: "hack-b",
        name: "Cancha B",
        photoUrl: null,
      },
      {
        id: "hack-c",
        name: "Cancha C — Indoor",
        photoUrl: null,
      },
    ],
  },
];

/**
 * Cobertura demo por cancha (independiente de fecha calendario en esta etapa).
 * Sin videoUrl: no hay archivo demo autorizado → no se ofrece «Ver grabación».
 */
const DEMO_COVERAGE_BY_COURT: Record<string, CoverageSegment[]> = {
  "aca-c1": [
    { startMin: 7 * 60, endMin: 12 * 60 + 30, kind: "recorded" },
    { startMin: 12 * 60 + 30, endMin: 14 * 60, kind: "gap" },
    { startMin: 14 * 60, endMin: 20 * 60 + 40, kind: "recorded" },
    { startMin: 20 * 60 + 40, endMin: 20 * 60 + 45, kind: "gap" },
    { startMin: 20 * 60 + 45, endMin: 23 * 60, kind: "recorded" },
  ],
  "aca-c2": [
    { startMin: 7 * 60, endMin: 18 * 60, kind: "recorded" },
    { startMin: 18 * 60, endMin: 23 * 60, kind: "pending" },
  ],
  "aca-c3": [
    { startMin: 7 * 60, endMin: 23 * 60, kind: "pending" },
  ],
  "aca-c4": [
    { startMin: 7 * 60, endMin: 19 * 60 + 55, kind: "recorded" },
    { startMin: 19 * 60 + 55, endMin: 23 * 60, kind: "gap" },
  ],
  "hack-a": [
    { startMin: 7 * 60, endMin: 21 * 60, kind: "recorded" },
    { startMin: 21 * 60, endMin: 23 * 60, kind: "gap" },
  ],
  "hack-b": [
    { startMin: 7 * 60, endMin: 23 * 60, kind: "pending" },
  ],
  "hack-c": [
    { startMin: 7 * 60, endMin: 16 * 60, kind: "recorded" },
    { startMin: 16 * 60, endMin: 20 * 60 + 40, kind: "gap" },
    { startMin: 20 * 60 + 40, endMin: 23 * 60, kind: "recorded" },
  ],
};

export function getDemoCoverageForCourt(courtId: string): CoverageSegment[] {
  return (
    DEMO_COVERAGE_BY_COURT[courtId] || [
      {
        startMin: RIVIERACAM_TIMELINE_START_MIN,
        endMin: RIVIERACAM_TIMELINE_END_MIN,
        kind: "pending",
      },
    ]
  );
}
