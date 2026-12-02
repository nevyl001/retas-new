/**
 * Catálogo de demostración local para Riviera Cam (etapa UI).
 * No representa datos de producción ni del DVR.
 */

export type RivieraCamCourt = {
  id: string;
  name: string;
  /** Foto horizontal real si existe; null → composición monocromática */
  photoUrl: string | null;
};

export type RivieraCamClub = {
  id: string;
  name: string;
  /** IANA TZ — hora local del club */
  timeZone: string;
  courts: RivieraCamCourt[];
};

/** Segmento de cobertura en minutos desde 00:00 (hora local del club). */
export type CoverageSegment = {
  startMin: number;
  endMin: number;
  kind: "recorded" | "gap" | "pending";
};

export const RIVIERACAM_TIMELINE_START_MIN = 7 * 60;
export const RIVIERACAM_TIMELINE_END_MIN = 23 * 60;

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
        photoUrl: "/images/cancha-riviera.jpg",
      },
      {
        id: "aca-c2",
        name: "Cancha 2",
        photoUrl: "/images/cancha-riviera.jpg",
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
 * Sirve para distinguir grabado / hueco / pendiente sin DVR.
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
      { startMin: RIVIERACAM_TIMELINE_START_MIN, endMin: RIVIERACAM_TIMELINE_END_MIN, kind: "pending" },
    ]
  );
}

export function findDemoClub(clubId: string): RivieraCamClub | undefined {
  return RIVIERACAM_DEMO_CLUBS.find((c) => c.id === clubId);
}

export function findDemoCourt(
  clubId: string,
  courtId: string
): RivieraCamCourt | undefined {
  return findDemoClub(clubId)?.courts.find((c) => c.id === courtId);
}
