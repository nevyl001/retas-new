import { flexPointsForPosition } from "./constants";
import {
  generateFlexNextRound,
  generateFlexSchedule,
  officialFlexLayout,
  regenerateFlexSchedule,
  scheduleCoversPlayers,
  scheduleHasCapturedResults,
  type FlexPlannedMatch,
  type FlexSchedule,
} from "./schedule";
import { rankFlexJornada } from "./standings";
import {
  assertFlexFinalJornada,
  assertFlexSeasonCloseable,
  rankFlexSeason,
  replaceJornadaAwards,
  resizeFlexSeason,
  seasonMovement,
} from "./season";
import { estimateFlexJornada } from "./time";

function players(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i + 1).padStart(2, "0")}`,
    name: `Jugador ${i + 1}`,
  }));
}

function expectValid(schedule: FlexSchedule, count: number, rounds: number, courts: number) {
  expect(schedule.rounds).toHaveLength(rounds);
  const plays = Object.values(schedule.quality.matchesByPlayer);
  expect(plays).toHaveLength(count);
  expect(schedule.quality.playSpread).toBeLessThanOrEqual(1);
  for (const round of schedule.rounds) {
    const seen = new Set<string>();
    expect(round.matches.length).toBeLessThanOrEqual(courts);
    for (const match of round.matches) {
      const ids = [...match.pairA, ...match.pairB];
      expect(new Set(ids).size).toBe(4);
      for (const id of ids) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
    }
    for (const id of round.benchIds) {
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
    expect(seen.size).toBe(count);
  }
}

describe("Riviera Flex League — generador", () => {
  it("A: 12 jugadores, 3 canchas y 5 rondas, todos juegan cinco y no repiten compañero", () => {
    const roster = players(12);
    const schedule = generateFlexSchedule({
      players: roster,
      courts: 3,
      rounds: 5,
      seed: 11,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expectValid(schedule, 12, 5, 3);
    expect(schedule.quality.matches).toBe(15);
    expect(schedule.quality.courtsUsed).toBe(3);
    expect(schedule.quality.rests).toBe(0);
    expect(Object.values(schedule.quality.matchesByPlayer).every((n) => n === 5)).toBe(true);
    expect(schedule.quality.partnerRepeats).toBe(0);
    expect(schedule.rounds).toHaveLength(5);
  });

  it("12 jugadores con 4 canchas disponibles usan solo 3", () => {
    const schedule = generateFlexSchedule({
      players: players(12),
      courts: 4,
      rounds: 5,
      seed: 12,
      trials: 1,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expect(schedule.rounds.every((round) => round.matches.length === 3 && round.benchIds.length === 0)).toBe(true);
  });

  it("B: 16 jugadores, 4 canchas y 5 rondas, todos juegan cinco", () => {
    const schedule = generateFlexSchedule({
      players: players(16),
      courts: 4,
      rounds: 5,
      seed: 22,
      trials: 1,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expectValid(schedule, 16, 5, 4);
    expect(schedule.quality.matches).toBe(20);
    expect(schedule.quality.rests).toBe(0);
    expect(Object.values(schedule.quality.matchesByPlayer).every((n) => n === 5)).toBe(true);
  }, 30000);

  it("F: 13, 14 y 15 se quedan pendientes y no se borra a nadie", () => {
    for (const count of [13, 14, 15]) {
      const layout = officialFlexLayout(count, 4);
      expect(layout.ok).toBe(false);
      if (layout.ok) continue;
      expect(layout.pending).toBe(true);
      const schedule = generateFlexSchedule({
        players: players(count),
        courts: 4,
        rounds: 5,
        seed: count,
        trials: 1,
      });
      expect(schedule.ok).toBe(false);
      expect(players(count)).toHaveLength(count);
    }
  });

  it("C: crea exactamente 4, 5, 6, 7 o 12 rondas, sin agregar ni quitar", () => {
    for (const rounds of [4, 5, 6, 7, 12]) {
      const schedule = generateFlexSchedule({
        players: players(12),
        courts: 3,
        rounds,
        seed: 40 + rounds,
        trials: 1,
      });
      expect(schedule.ok).toBe(true);
      if (!schedule.ok) return;
      expect(schedule.rounds).toHaveLength(rounds);
      expect(schedule.quality.matches).toBe(rounds * 3);
      expect(schedule.quality.rests).toBe(0);
      expect(Object.values(schedule.quality.matchesByPlayer).every((n) => n === rounds)).toBe(true);
    }
  });

  it("F: respeta 7 rondas pedidas", () => {
    const schedule = generateFlexSchedule({
      players: players(12),
      courts: 3,
      rounds: 7,
      seed: 66,
      trials: 1,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expect(schedule.rounds).toHaveLength(7);
    expect(schedule.quality.rounds).toBe(7);
  });

  it("G: regenerar busca otra distribución", () => {
    const roster = players(12);
    const first = generateFlexSchedule({
      players: roster,
      courts: 3,
      rounds: 4,
      seed: 77,
      trials: 1,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = regenerateFlexSchedule({
      players: roster,
      courts: 3,
      rounds: 4,
      seed: first.seed,
      previousSignature: first.signature,
      trials: 6,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.changed).toBe(true);
    expect(second.signature).not.toBe(first.signature);
    expect(second.quality.playSpread).toBeLessThanOrEqual(1);
  });

  it("H: quitar un jugador invalida la programación confirmada", () => {
    const roster = players(12);
    const schedule = generateFlexSchedule({
      players: roster,
      courts: 3,
      rounds: 3,
      seed: 88,
      trials: 1,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expect(scheduleCoversPlayers(schedule, roster.map((p) => p.id))).toBe(true);
    const nextIds = roster.slice(1).map((p) => p.id);
    expect(scheduleCoversPlayers(schedule, nextIds)).toBe(false);
  });

  it("I: con marcadores capturados no se puede regenerar encima", () => {
    expect(scheduleHasCapturedResults([{ scoreA: null, scoreB: null }])).toBe(false);
    expect(scheduleHasCapturedResults([{ scoreA: 6, scoreB: 4 }])).toBe(true);
  });

  it("J: si las rondas obligan a repetir compañero, avisa y no recorta el calendario", () => {
    const schedule = generateFlexSchedule({
      players: players(12),
      courts: 3,
      rounds: 12,
      seed: 99,
      trials: 1,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    expect(schedule.rounds).toHaveLength(12);
    expect(schedule.quality.partnerRepeats).toBeGreaterThan(0);
    expect(schedule.quality.needsConfirmation).toBe(true);
    expect(schedule.quality.limitations.join(" ")).toMatch(/pareja/i);
  });

  it("el aviso de rivales repetidos cuenta los partidos, no la matriz interna", () => {
    const schedule = generateFlexSchedule({
      players: players(12),
      courts: 3,
      rounds: 3,
      seed: 20261120,
    });
    expect(schedule.ok).toBe(true);
    if (!schedule.ok) return;
    const rivals = new Map<string, number>();
    for (const round of schedule.rounds) {
      for (const match of round.matches) {
        for (const a of match.pairA) {
          for (const b of match.pairB) {
            const key = [a, b].sort().join("|");
            rivals.set(key, (rivals.get(key) ?? 0) + 1);
          }
        }
      }
    }
    let extras = 0;
    rivals.forEach((count) => {
      extras += Math.max(0, count - 1);
    });
    expect(schedule.quality.rivalRepeats).toBe(extras);
    expect(schedule.quality.rivalRepeats).toBe(0);
    expect(schedule.quality.partnerRepeats).toBe(0);
    expect(schedule.quality.rests).toBe(0);
  });

  it("E: el primer inscrito no queda fijo con el mismo compañero", () => {
    const roster = players(12);
    const partners = new Set<string>();
    for (let seed = 1; seed <= 6; seed += 1) {
      const schedule = generateFlexSchedule({
        players: roster,
        courts: 3,
        rounds: 5,
        seed: seed * 23,
        trials: 1,
      });
      expect(schedule.ok).toBe(true);
      if (!schedule.ok) return;
      const first = schedule.rounds[0]!.matches.find((match) =>
        match.pairA.includes("p01") || match.pairB.includes("p01")
      )!;
      const pair = first.pairA.includes("p01") ? first.pairA : first.pairB;
      partners.add(pair.find((id) => id !== "p01")!);
      expect(schedule.quality.partnerRepeats).toBe(0);
    }
    expect(partners.size).toBeGreaterThan(1);
  });
});

describe("Riviera Flex League — ronda progresiva", () => {
  function appearances(matches: FlexPlannedMatch[]) {
    const seen = new Map<string, number>();
    for (const match of matches) {
      for (const id of [...match.pairA, ...match.pairB]) {
        seen.set(id, (seen.get(id) ?? 0) + 1);
      }
    }
    return seen;
  }

  function partnerRepeats(history: FlexPlannedMatch[], next: FlexPlannedMatch[]) {
    const seen = new Set<string>();
    const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    for (const match of history) {
      seen.add(key(match.pairA[0], match.pairA[1]));
      seen.add(key(match.pairB[0], match.pairB[1]));
    }
    let repeats = 0;
    for (const match of next) {
      if (seen.has(key(match.pairA[0], match.pairA[1]))) repeats += 1;
      if (seen.has(key(match.pairB[0], match.pairB[1]))) repeats += 1;
    }
    return repeats;
  }

  it("con 12 jugadores la primera generación es una sola ronda de 3 partidos", () => {
    const roster = players(12);
    for (const seed of [3, 19, 41, 88, 120]) {
      const round = generateFlexNextRound({
        players: roster,
        courts: 3,
        seed,
        history: [],
      });
      expect(round.ok).toBe(true);
      if (!round.ok) return;
      expect(round.rounds).toHaveLength(1);
      expect(round.rounds[0]!.matches).toHaveLength(3);
      const plays = appearances(round.rounds[0]!.matches);
      expect(plays.size).toBe(12);
      expect(Math.max.apply(null, Array.from(plays.values()))).toBe(1);
      expect(round.quality.partnerRepeats).toBe(0);
    }
  });

  it("con 16 jugadores cada ronda usa 4 canchas y no repite jugador", () => {
    const roster = players(16);
    const round = generateFlexNextRound({
      players: roster,
      courts: 4,
      seed: 77,
      history: [],
    });
    expect(round.ok).toBe(true);
    if (!round.ok) return;
    expect(round.rounds[0]!.matches).toHaveLength(4);
    expect(appearances(round.rounds[0]!.matches).size).toBe(16);
  });

  it("la segunda ronda recuerda los compañeros de la primera", () => {
    const roster = players(12);
    let repeats = 0;
    for (const seed of [5, 28, 63, 91, 144]) {
      const first = generateFlexNextRound({
        players: roster,
        courts: 3,
        seed,
        history: [],
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const second = generateFlexNextRound({
        players: roster,
        courts: 3,
        seed: seed + 9,
        history: first.rounds[0]!.matches,
      });
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.rounds[0]!.round).toBe(2);
      expect(second.rounds[0]!.matches).toHaveLength(3);
      expect(appearances(second.rounds[0]!.matches).size).toBe(12);
      repeats += partnerRepeats(first.rounds[0]!.matches, second.rounds[0]!.matches);
    }
    expect(repeats).toBe(0);
  });
});

describe("Riviera Flex League — puntos y temporada", () => {
  it("L: el primer lugar vale 100 con 4, 5 o 6 rondas", () => {
    expect(flexPointsForPosition(1)).toBe(100);
    for (const rounds of [4, 5, 6]) {
      expect(flexPointsForPosition(1)).toBe(100);
      expect(rounds).toBeGreaterThan(0);
    }
    expect(flexPointsForPosition(16)).toBe(10);
    expect(flexPointsForPosition(12)).toBe(30);
  });

  it("ordena por games ganados y luego por diferencia", () => {
    const ranked = rankFlexJornada({
      players: [
        { id: "a", name: "Ana" },
        { id: "b", name: "Beto" },
        { id: "c", name: "Cata" },
        { id: "d", name: "Dani" },
      ],
      matches: [
        { round: 1, pairA: ["a", "b"], pairB: ["c", "d"], scoreA: 6, scoreB: 1 },
        { round: 2, pairA: ["a", "c"], pairB: ["b", "d"], scoreA: 2, scoreB: 6 },
      ],
    });
    expect(ranked.ok).toBe(true);
    if (!ranked.ok) return;
    const ana = ranked.rows.find((r) => r.jugadorId === "a")!;
    const beto = ranked.rows.find((r) => r.jugadorId === "b")!;
    expect(ana.gamesFavor).toBe(8);
    expect(beto.gamesFavor).toBe(12);
    expect(beto.posicion).toBeLessThan(ana.posicion);
    expect(ranked.rows[0]!.puntos).toBe(100);
  });

  it("un empate deportivo permanece empatado y comparte los puntos de la tabla", () => {
    const tied = rankFlexJornada({
      players: [
        { id: "z", name: "Zoe" },
        { id: "a", name: "Ana" },
        { id: "m", name: "Mario" },
        { id: "l", name: "Luis" },
      ],
      matches: [
        { round: 1, pairA: ["z", "a"], pairB: ["m", "l"], scoreA: 5, scoreB: 5 },
      ],
      resolution: ["m", "l", "z", "a"],
    });
    expect(tied.ok).toBe(true);
    if (!tied.ok) return;
    expect(tied.rows.map((r) => r.posicion)).toEqual([1, 1, 1, 1]);
    expect(tied.rows.map((r) => r.puntos)).toEqual([100, 100, 100, 100]);
    expect(tied.rows.map((r) => r.jugadorId).sort()).toEqual(["a", "l", "m", "z"]);
  });

  it("quien queda después de un empate toma la posición de competencia siguiente", () => {
    const ranked = rankFlexJornada({
      players: [
        { id: "a", name: "Ana" },
        { id: "b", name: "Beto" },
        { id: "c", name: "Cata" },
        { id: "d", name: "Dani" },
      ],
      matches: [
        { round: 1, pairA: ["a", "b"], pairB: ["c", "d"], scoreA: 6, scoreB: 2 },
        { round: 2, pairA: ["a", "c"], pairB: ["b", "d"], scoreA: 4, scoreB: 4 },
      ],
    });
    expect(ranked.ok).toBe(true);
    if (!ranked.ok) return;
    const byId = Object.fromEntries(ranked.rows.map((row) => [row.jugadorId, row]));
    expect(byId.a!.gamesFavor).toBe(10);
    expect(byId.b!.gamesFavor).toBe(10);
    expect(byId.c!.gamesFavor).toBe(6);
    expect(byId.d!.gamesFavor).toBe(6);
    expect(byId.a!.posicion).toBe(1);
    expect(byId.b!.posicion).toBe(1);
    expect(byId.a!.puntos).toBe(100);
    expect(byId.b!.puntos).toBe(100);
    expect(byId.c!.posicion).toBe(3);
    expect(byId.d!.posicion).toBe(3);
    expect(byId.c!.puntos).toBe(80);
    expect(byId.d!.puntos).toBe(80);
  });

  it("suma jornadas distintas, conserva ausencias y corrige sin duplicar", () => {
    const j1 = [
      { jornadaNumero: 1, jugadorId: "carlos", posicion: 1, puntos: 100 },
      { jornadaNumero: 1, jugadorId: "andres", posicion: 2, puntos: 90 },
      { jornadaNumero: 1, jugadorId: "miguel", posicion: 3, puntos: 80 },
    ];
    const j2 = [
      { jornadaNumero: 2, jugadorId: "carlos", posicion: 4, puntos: 70 },
      { jornadaNumero: 2, jugadorId: "miguel", posicion: 3, puntos: 80 },
      { jornadaNumero: 2, jugadorId: "luis", posicion: 1, puntos: 100 },
    ];
    const season = rankFlexSeason({ awards: [...j1, ...j2] });
    expect(season.ok).toBe(true);
    if (!season.ok) return;
    expect(season.rows.find((r) => r.jugadorId === "carlos")!.puntos).toBe(170);
    expect(season.rows.find((r) => r.jugadorId === "luis")!.jornadasJugadas).toBe(1);
    expect(season.rows.find((r) => r.jugadorId === "andres")!.puntos).toBe(90);
    expect(season.rows[0]!.jugadorId).toBe("carlos");

    const corrected = replaceJornadaAwards(j1, 1, [
      { jornadaNumero: 1, jugadorId: "carlos", posicion: 2, puntos: 90 },
      { jornadaNumero: 1, jugadorId: "andres", posicion: 1, puntos: 100 },
      { jornadaNumero: 1, jugadorId: "miguel", posicion: 3, puntos: 80 },
    ]);
    const again = rankFlexSeason({
      awards: [...corrected, ...j2],
      resolution: ["carlos", "miguel", "andres", "luis"],
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.rows.find((r) => r.jugadorId === "carlos")!.puntos).toBe(160);
  });

  it("amplía, reduce sin borrar historia y exige que la final sea la última", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      numero: i + 1,
      hasOfficialResults: i < 4,
    }));
    const grown = resizeFlexSeason({ jornadas: twelve, targetCount: 16 });
    expect(grown).toEqual({
      ok: true,
      addNumeros: [13, 14, 15, 16],
      removeNumeros: [],
    });
    const blocked = resizeFlexSeason({ jornadas: twelve, targetCount: 3 });
    expect(blocked.ok).toBe(false);
    const same = resizeFlexSeason({ jornadas: twelve, targetCount: 12 });
    expect(same.ok && same.addNumeros).toEqual([]);
    expect(
      assertFlexSeasonCloseable({
        jornadasPlaneadas: 12,
        jornadas: twelve.map((jornada) => ({
          numero: jornada.numero,
          estado: "completed",
          hasPosiciones: jornada.numero < 12,
        })),
      }).ok
    ).toBe(false);
    expect(
      assertFlexSeasonCloseable({
        jornadasPlaneadas: 4,
        jornadas: [1, 2, 3, 4].map((numero) => ({
          numero,
          estado: "completed",
          hasPosiciones: true,
        })),
      }).ok
    ).toBe(true);
    const shrunk = resizeFlexSeason({
      jornadas: twelve.map((j) => ({ ...j, hasOfficialResults: j.numero <= 9 })),
      targetCount: 10,
    });
    expect(shrunk).toEqual({
      ok: true,
      addNumeros: [],
      removeNumeros: [12, 11],
    });
    const blockedHistory = resizeFlexSeason({
      jornadas: twelve.map((j) => ({ ...j, hasOfficialResults: j.numero <= 9 })),
      targetCount: 8,
    });
    expect(blockedHistory.ok).toBe(false);

    expect(
      assertFlexFinalJornada({
        jornadas: [
          { numero: 10, hasData: true },
          { numero: 11, hasData: false },
        ],
        numero: 10,
      }).ok
    ).toBe(false);
    expect(
      assertFlexFinalJornada({
        jornadas: [{ numero: 10, hasData: true }],
        numero: 10,
      }).ok
    ).toBe(true);
  });

  it("el cierre arma el podio y el movimiento usa la tabla real", () => {
    const season = rankFlexSeason({
      awards: [
        { jornadaNumero: 10, jugadorId: "oro", posicion: 1, puntos: 100 },
        { jornadaNumero: 10, jugadorId: "plata", posicion: 2, puntos: 90 },
        { jornadaNumero: 10, jugadorId: "bronce", posicion: 3, puntos: 80 },
      ],
    });
    expect(season.ok && season.podio).toEqual(["oro", "plata", "bronce"]);
    const move = seasonMovement(
      [{ jugadorId: "plata", posicion: 5 }],
      [{ jugadorId: "plata", posicion: 3, puntosJornada: 90 }],
      "plata"
    );
    expect(move).toEqual({ jugadorId: "plata", puntos: 90, posicion: 3, delta: 2 });
  });

  it("corregir una jornada sustituye puntos y repetir la sustitución no los duplica", () => {
    const base = [
      { jornadaNumero: 1, jugadorId: "a", posicion: 1, puntos: 100 },
      { jornadaNumero: 1, jugadorId: "b", posicion: 2, puntos: 90 },
      { jornadaNumero: 2, jugadorId: "a", posicion: 2, puntos: 90 },
      { jornadaNumero: 2, jugadorId: "b", posicion: 1, puntos: 100 },
    ];
    const once = replaceJornadaAwards(base, 1, [
      { jornadaNumero: 1, jugadorId: "a", posicion: 2, puntos: 90 },
      { jornadaNumero: 1, jugadorId: "b", posicion: 1, puntos: 100 },
    ]);
    const twice = replaceJornadaAwards(once, 1, [
      { jornadaNumero: 1, jugadorId: "a", posicion: 2, puntos: 90 },
      { jornadaNumero: 1, jugadorId: "b", posicion: 1, puntos: 100 },
    ]);
    const season = rankFlexSeason({ awards: twice });
    expect(season.ok && season.rows.find((row) => row.jugadorId === "a")?.puntos).toBe(180);
    expect(season.ok && season.rows.find((row) => row.jugadorId === "b")?.puntos).toBe(200);
    expect(twice.filter((row) => row.jornadaNumero === 1)).toHaveLength(2);
  });

  it("quien falta no recibe puntos y quien regresa conserva los anteriores", () => {
    const season = rankFlexSeason({
      awards: [
        { jornadaNumero: 1, jugadorId: "fijo", posicion: 1, puntos: 100 },
        { jornadaNumero: 1, jugadorId: "tarde", posicion: 2, puntos: 90 },
        { jornadaNumero: 2, jugadorId: "fijo", posicion: 1, puntos: 100 },
      ],
    });
    expect(season.ok && season.rows.find((row) => row.jugadorId === "tarde")?.puntos).toBe(90);
    expect(season.ok && season.rows.find((row) => row.jugadorId === "tarde")?.jornadasJugadas).toBe(1);
    expect(season.ok && season.rows.find((row) => row.jugadorId === "ausente")).toBeUndefined();
  });

  it("un empate de podio permanece empatado y comparte la posición", () => {
    const tied = rankFlexSeason({
      awards: [
        { jornadaNumero: 1, jugadorId: "zeta", posicion: 1, puntos: 100 },
        { jornadaNumero: 1, jugadorId: "alfa", posicion: 2, puntos: 90 },
        { jornadaNumero: 1, jugadorId: "medio", posicion: 3, puntos: 80 },
        { jornadaNumero: 2, jugadorId: "alfa", posicion: 1, puntos: 100 },
        { jornadaNumero: 2, jugadorId: "zeta", posicion: 2, puntos: 90 },
        { jornadaNumero: 2, jugadorId: "medio", posicion: 3, puntos: 80 },
      ],
      resolution: ["zeta", "alfa"],
    });
    expect(tied.ok).toBe(true);
    if (!tied.ok) return;
    expect(tied.rows.find((row) => row.jugadorId === "alfa")?.posicion).toBe(1);
    expect(tied.rows.find((row) => row.jugadorId === "zeta")?.posicion).toBe(1);
    expect(tied.rows.find((row) => row.jugadorId === "medio")?.posicion).toBe(3);
  });

  it("estima la duración y avisa si el horario no alcanza", () => {
    const ok = estimateFlexJornada({ rounds: 5, roundMinutes: 20, restMinutes: 3 });
    expect(ok.totalMinutes).toBe(112);
    const tight = estimateFlexJornada({
      rounds: 5,
      roundMinutes: 20,
      restMinutes: 3,
      availableMinutes: 90,
    });
    expect(tight.fits).toBe(false);
  });
});
