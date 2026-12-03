/**
 * Catálogo de demostración — solo desarrollo local (npm start).
 * No debe importarse de forma estática desde el grafo de producción.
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
    logoUrl: "/logo-riviera.png",
    photoUrl: "/images/cancha-riviera.jpg",
    courtCount: 4,
    cameraCount: 5,
    courts: [
      {
        id: "aca-c1",
        name: "Cancha Central",
        photoUrl: "/images/cancha-riviera.jpg",
        cameras: [
          {
            id: "cam-aca-c1-a",
            assignmentId: "asg-aca-c1-a",
            name: "Ángulo principal",
            angleLabel: "Principal",
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
          {
            id: "cam-aca-c1-b",
            assignmentId: "asg-aca-c1-b",
            name: "Ángulo lateral",
            angleLabel: "Lateral",
            isPrimary: false,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
      {
        id: "aca-c2",
        name: "Cancha 2",
        photoUrl: null,
        cameras: [
          {
            id: "cam-aca-c2",
            assignmentId: "asg-aca-c2",
            name: "Fondo",
            angleLabel: "Fondo",
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
      {
        id: "aca-c3",
        name: "Cancha Terraza Norte",
        photoUrl: null,
        cameras: [
          {
            id: "cam-aca-c3",
            assignmentId: "asg-aca-c3",
            name: "Terraza",
            angleLabel: null,
            isPrimary: true,
            offersLive: true,
            offersDvr: false,
          },
        ],
      },
      {
        id: "aca-c4",
        name: "Cancha VIP Cristal",
        photoUrl: null,
        cameras: [
          {
            id: "cam-aca-c4",
            assignmentId: "asg-aca-c4",
            name: "VIP",
            angleLabel: null,
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
    ],
  },
  {
    id: "demo-club-hack",
    name: "Hack Pádel Warehouse",
    timeZone: "America/Mexico_City",
    logoUrl: "/brands/hack-padel/logo-transparent.png",
    photoUrl: "/brands/hack-padel/hero.jpg",
    courtCount: 3,
    cameraCount: 3,
    courts: [
      {
        id: "hack-a",
        name: "Cancha A — Panorámica",
        photoUrl: "/brands/hack-padel/hero.jpg",
        cameras: [
          {
            id: "cam-hack-a",
            assignmentId: "asg-hack-a",
            name: "Panorámica",
            angleLabel: "Panorámica",
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
      {
        id: "hack-b",
        name: "Cancha B",
        photoUrl: null,
        cameras: [
          {
            id: "cam-hack-b",
            assignmentId: "asg-hack-b",
            name: "Centro",
            angleLabel: null,
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
      {
        id: "hack-c",
        name: "Cancha C — Indoor",
        photoUrl: null,
        cameras: [
          {
            id: "cam-hack-c",
            assignmentId: "asg-hack-c",
            name: "Indoor",
            angleLabel: null,
            isPrimary: true,
            offersLive: false,
            offersDvr: true,
          },
        ],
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
