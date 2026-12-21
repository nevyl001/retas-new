import {
  breakdownFromCareerResult,
  careerResultFromJugador,
} from "./playerPointsBreakdown";
import {
  buildJugadorPuntosBreakdown,
  breakdownToDisplayLines,
  isRankingPointsBreakdownPending,
  resolveCareerTotalAllClubsDisplay,
} from "./jugadorPuntosBreakdown";
import type { CareerPointsByClubResult } from "./careerPointsByClub";
import type { RivieraJugadorWithStats } from "./types";

const CLUB_TEST = "cd45cea7-a8ac-4596-b0ee-24959b4cbb5d";
const HACKPADEL = "e724de97-3552-4a01-a269-f621e6f1ed26";
const RIVIERA_OPEN = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function career(
  entries: Array<{ org: string; pts: number }>,
  total?: number
): CareerPointsByClubResult {
  const puntosByOrg = new Map(entries.map((e) => [e.org, e.pts]));
  const byClub = entries.map((e) => ({
    organizadorId: e.org,
    puntos: e.pts,
  }));
  return {
    byClub,
    puntosByOrg,
    total: total ?? entries.reduce((s, e) => s + e.pts, 0),
  };
}

function jugador(
  overrides: Partial<RivieraJugadorWithStats> = {}
): RivieraJugadorWithStats {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    nombre: "Test",
    slug: "test",
    organizador_id: CLUB_TEST,
    stats: { puntos_totales: 0 } as never,
    ...overrides,
  } as RivieraJugadorWithStats;
}

describe("resolvePlayerPointsBreakdown / breakdownFromCareerResult", () => {
  it("Caso A: importado HackPadel — 50 pts locales, total 50", () => {
    const c = career([{ org: HACKPADEL, pts: 50 }]);
    const b = breakdownFromCareerResult(c, HACKPADEL);
    expect(b.currentClubPoints).toBe(50);
    expect(b.careerTotalAllClubs).toBe(50);
    expect(b.pointsByClub).toHaveLength(1);
    expect(b.pointsByClub[0].points).toBe(50);
  });

  it("Caso B: HackPadel 50 + Club Test 25 — desglose multi-club", () => {
    const c = career([
      { org: HACKPADEL, pts: 50 },
      { org: CLUB_TEST, pts: 25 },
    ]);
    const bHack = breakdownFromCareerResult(c, HACKPADEL);
    expect(bHack.currentClubPoints).toBe(50);
    expect(bHack.careerTotalAllClubs).toBe(75);

    const bTest = breakdownFromCareerResult(c, CLUB_TEST);
    expect(bTest.currentClubPoints).toBe(25);
  });

  it("Caso C: Riviera Open origen, puntos en HackPadel — no atribuye a origen", () => {
    const c = career([
      { org: HACKPADEL, pts: 120 },
      { org: RIVIERA_OPEN, pts: 0 },
    ]);
    const b = breakdownFromCareerResult(c, HACKPADEL);
    expect(b.currentClubPoints).toBe(120);
    const openEntry = b.pointsByClub.find((x) => x.organizador_id === RIVIERA_OPEN);
    expect(openEntry).toBeUndefined();
  });

  it("Caso E: sin puntos — 0 sin NaN", () => {
    const c = career([], 0);
    const b = breakdownFromCareerResult(c, HACKPADEL);
    expect(b.currentClubPoints).toBe(0);
    expect(b.careerTotalAllClubs).toBe(0);
    expect(Number.isFinite(b.currentClubPoints)).toBe(true);
  });
});

describe("buildJugadorPuntosBreakdown (ranking card UI)", () => {
  it("muestra HackPadel: 50 pts (no oculta desglose mono-club)", () => {
    const j = jugador({
      careerPuntosByClub: [{ organizadorId: HACKPADEL, puntos: 50 }],
      careerPuntosTotal: 50,
      stats: { puntos_totales: 50 } as never,
    });
    const lines = buildJugadorPuntosBreakdown(j, HACKPADEL, {
      hasOrgContext: true,
    });
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(lines[0].puntos).toBe(50);
    expect(lines.some((l) => l.role === "total")).toBe(false);
  });

  it("multi-club muestra Total", () => {
    const j = jugador({
      careerPuntosByClub: [
        { organizadorId: HACKPADEL, puntos: 50 },
        { organizadorId: CLUB_TEST, puntos: 25 },
      ],
      careerPuntosTotal: 75,
    });
    const lines = buildJugadorPuntosBreakdown(j, HACKPADEL, {
      hasOrgContext: true,
    });
    expect(lines.some((l) => l.role === "career-total" && l.puntos === 75)).toBe(true);
  });

  it("currentClubPoints coherente con ranking local", () => {
    const c = career([{ org: HACKPADEL, pts: 50 }]);
    const b = breakdownFromCareerResult(c, HACKPADEL);
    const j = jugador({
      careerPuntosByClub: c.byClub,
      careerPuntosTotal: 50,
      stats: { puntos_totales: 50 } as never,
      pointsBreakdown: { ...b, officialGlobalPoints: null },
    });
    const { rankingPuntosClubLocal } = require("./rankingPosition");
    expect(rankingPuntosClubLocal(j, HACKPADEL)).toBe(50);
  });

  it("RIVIERA ID sin breakdown: no usa fallback stats locales", () => {
    const j = jugador({
      riviera_id: "RIV-00000075",
      stats: { puntos_totales: 50 } as never,
    });
    expect(isRankingPointsBreakdownPending(j, { hasOrgContext: true })).toBe(true);
    const lines = buildJugadorPuntosBreakdown(j, HACKPADEL, {
      hasOrgContext: true,
    });
    expect(lines).toEqual([]);
  });

  it("RIVIERA ID con breakdown completo: no pendiente", () => {
    const c = career([
      { org: HACKPADEL, pts: 100 },
      { org: CLUB_TEST, pts: 450 },
    ]);
    const b = breakdownFromCareerResult(c, HACKPADEL);
    const j = jugador({
      riviera_id: "RIV-00000075",
      pointsBreakdown: { ...b, officialGlobalPoints: null },
    });
    expect(isRankingPointsBreakdownPending(j, { hasOrgContext: true })).toBe(false);
    const lines = buildJugadorPuntosBreakdown(j, HACKPADEL, {
      hasOrgContext: true,
    });
    expect(lines.some((l) => l.role === "career-total")).toBe(true);
  });
});

describe("breakdownToDisplayLines", () => {
  it("no inventa clubes con 0 pts ajenos", () => {
    const b = breakdownFromCareerResult(
      career([{ org: HACKPADEL, pts: 50 }]),
      HACKPADEL
    );
    const lines = breakdownToDisplayLines(b, HACKPADEL, { forceBreakdown: true });
    expect(lines.every((l) => l.role !== "other" || l.puntos > 0)).toBe(true);
  });

  it("Total carrera siempre = suma de clubes aunque careerTotalAllClubs venga stale", () => {
    const lines = breakdownToDisplayLines(
      {
        currentClubPoints: 1060,
        careerTotalAllClubs: 950, // stale / divergente
        pointsByClub: [
          { organizador_id: RIVIERA_OPEN, club_name: "Riviera Open", points: 1060 },
          { organizador_id: HACKPADEL, club_name: "Hack Pádel", points: 540 },
          {
            organizador_id: CLUB_TEST,
            club_name: "Valvidub Sports",
            points: 150,
          },
        ],
      },
      null,
      { forceBreakdown: true }
    );
    const clubsSum = 1060 + 540 + 150;
    const total = lines.find((l) => l.role === "career-total");
    expect(total?.puntos).toBe(clubsSum);
    expect(
      lines.filter((l) => l.role !== "career-total").reduce((s, l) => s + l.puntos, 0)
    ).toBe(clubsSum);
  });
});

describe("invariante total = suma byClub", () => {
  it("careerResultFromJugador ignora careerPuntosTotal divergente", () => {
    const j = jugador({
      careerPuntosByClub: [
        { organizadorId: RIVIERA_OPEN, puntos: 1060 },
        { organizadorId: HACKPADEL, puntos: 540 },
        { organizadorId: CLUB_TEST, puntos: 150 },
      ],
      careerPuntosTotal: 950,
    });
    const result = careerResultFromJugador(j);
    expect(result?.total).toBe(1750);
  });

  it("resolveCareerTotalAllClubsDisplay usa suma de clubes si breakdown está stale", () => {
    const j = jugador({
      pointsBreakdown: {
        currentClubPoints: 1060,
        careerTotalAllClubs: 950,
        officialGlobalPoints: 2010,
        pointsByClub: [
          { organizador_id: RIVIERA_OPEN, club_name: "Riviera Open", points: 1060 },
          { organizador_id: HACKPADEL, club_name: "Hack Pádel", points: 540 },
          {
            organizador_id: CLUB_TEST,
            club_name: "Valvidub Sports",
            points: 150,
          },
        ],
      },
    });
    expect(resolveCareerTotalAllClubsDisplay(j, false)).toBe(1750);
  });
});

it("conserva el saldo negativo de otro club en la suma de carrera, separado del ledger",()=>{
  const b=breakdownFromCareerResult(career([{org:RIVIERA_OPEN,pts:-570},{org:HACKPADEL,pts:715}]),HACKPADEL);
  expect(b.currentClubPoints).toBe(715);
  expect(b.careerTotalAllClubs).toBe(145);
  expect(b.pointsByClub).toHaveLength(2);
});
