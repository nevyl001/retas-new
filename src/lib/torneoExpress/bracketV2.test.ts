import { armarBracket, calcularBracketInicial } from "./bracket";
import type { BracketFase, BracketQualifier, BracketSlotEntry } from "./bracketTypes";
import {
  countSameGroupMatches,
  generateBracketV1,
  generateBracketV2,
  minimumSameGroupMatches,
  pairSignature,
  rankQualifiedTeamsV2,
  validateBracketV2,
} from "./bracketV2";
import { resolveBracketAlgorithmVersion } from "./bracketAlgorithmVersion";
import type { TorneoExpressBundle } from "./types";

function team(
  partial: Partial<BracketQualifier> &
    Pick<BracketQualifier, "parejaId" | "grupoId" | "posEnGrupo">
): BracketQualifier {
  return {
    seed: 0,
    parejaLabel: partial.parejaId,
    grupoNombre: partial.grupoId,
    grupoOrden: 0,
    isMejorTercero: partial.posEnGrupo === 3,
    pj: 3,
    pg: 2,
    pp: 1,
    ptsFav: 12,
    ptsCon: 8,
    dif: 4,
    puntos: 4,
    setsFav: 4,
    setsCon: 2,
    ...partial,
  };
}

function productionCase(): BracketQualifier[] {
  return [
    team({
      parejaId: "1A",
      parejaLabel: "Arturo Loaiza / Saúl López",
      grupoId: "A",
      posEnGrupo: 1,
      ptsFav: 18,
      dif: 10,
      pg: 3,
    }),
    team({
      parejaId: "2A",
      parejaLabel: "Pau Foster / Saúl Moreno",
      grupoId: "A",
      posEnGrupo: 2,
      ptsFav: 14,
      dif: 4,
      pg: 2,
    }),
    team({
      parejaId: "3A",
      parejaLabel: "Arnulfo Curiel / Carlos Riegas",
      grupoId: "A",
      posEnGrupo: 3,
      ptsFav: 11,
      dif: 1,
      pg: 1,
    }),
    team({
      parejaId: "1B",
      parejaLabel: "Eduardo Alcántara / Erick Alcántara",
      grupoId: "B",
      posEnGrupo: 1,
      ptsFav: 17,
      dif: 8,
      pg: 3,
    }),
    team({
      parejaId: "2B",
      parejaLabel: "Vannya Váquez / Raúl Cuevas",
      grupoId: "B",
      posEnGrupo: 2,
      ptsFav: 13,
      dif: 3,
      pg: 2,
    }),
    team({
      parejaId: "3B",
      parejaLabel: "Isra Plata / Joris",
      grupoId: "B",
      posEnGrupo: 3,
      ptsFav: 10,
      dif: 0,
      pg: 1,
    }),
    team({
      parejaId: "1C",
      parejaLabel: "Enrique Altamira / Jesús Espinosa",
      grupoId: "C",
      posEnGrupo: 1,
      ptsFav: 16,
      dif: 6,
      pg: 3,
    }),
    team({
      parejaId: "2C",
      parejaLabel: "Israel Reyes / Gabriel Rivera",
      grupoId: "C",
      posEnGrupo: 2,
      ptsFav: 12,
      dif: 2,
      pg: 2,
    }),
  ];
}

function teamsOf(slots: BracketSlotEntry[]): BracketQualifier[] {
  return slots
    .filter((slot): slot is { type: "team"; qualifier: BracketQualifier } => slot.type === "team")
    .map((slot) => slot.qualifier);
}

function idsOf(slots: BracketSlotEntry[]): string[] {
  return teamsOf(slots).map((item) => item.parejaId);
}

function halfOfSeed(slots: BracketSlotEntry[], seed: number): number | null {
  const index = slots.findIndex(
    (slot) => slot.type === "team" && slot.qualifier.seed === seed
  );
  if (index < 0) return null;
  return index < slots.length / 2 ? 0 : 1;
}

function assertIntegrity(
  slots: BracketSlotEntry[],
  expected: BracketQualifier[]
): void {
  const ids = idsOf(slots);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.sort()).toEqual(expected.map((item) => item.parejaId).sort());
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team") {
      expect(a.qualifier.parejaId).not.toBe(b.qualifier.parejaId);
    }
  }
}

function playingTeams(slots: BracketSlotEntry[]): BracketQualifier[] {
  const playing: BracketQualifier[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team") {
      playing.push(a.qualifier, b.qualifier);
    }
  }
  return playing;
}

function bruteMinimum(teams: BracketQualifier[]): number {
  const ordered = [...teams].sort((a, b) => a.parejaId.localeCompare(b.parejaId));
  let best = Number.POSITIVE_INFINITY;
  const used = new Array<boolean>(ordered.length).fill(false);
  const walk = (rematches: number) => {
    const first = used.findIndex((flag) => !flag);
    if (first === -1) {
      if (rematches < best) best = rematches;
      return;
    }
    used[first] = true;
    for (let j = first + 1; j < ordered.length; j += 1) {
      if (used[j]) continue;
      used[j] = true;
      walk(
        rematches +
          (ordered[first]!.grupoId === ordered[j]!.grupoId ? 1 : 0)
      );
      used[j] = false;
    }
    used[first] = false;
  };
  if (ordered.length === 0) return 0;
  walk(0);
  return best;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeQualified(
  groups: number,
  perGroup: number[],
  rand: () => number
): BracketQualifier[] {
  const out: BracketQualifier[] = [];
  for (let g = 0; g < groups; g += 1) {
    const take = perGroup[g] ?? 2;
    for (let pos = 1; pos <= take; pos += 1) {
      const strength = Math.floor(rand() * 20);
      out.push(
        team({
          parejaId: `g${g}-p${pos}`,
          grupoId: `g${g}`,
          grupoOrden: g,
          posEnGrupo: pos,
          ptsFav: 8 + strength + (4 - pos),
          dif: strength - pos,
          pg: Math.max(0, 3 - pos + (strength % 2)),
          puntos: Math.max(0, 3 - pos),
        })
      );
    }
  }
  return out;
}

function phaseFor(count: number): BracketFase {
  if (count <= 4) return "semifinal";
  if (count <= 8) return "cuartos";
  return "octavos";
}

describe("motor V2 de cruces", () => {
  it("reproduce el caso de tres grupos sin revancha evitable", () => {
    const qualified = productionCase();
    const v1Seeded = [...qualified]
      .sort((a, b) => b.ptsFav - a.ptsFav || b.dif - a.dif || b.pg - a.pg)
      .map((item, index) => ({ ...item, seed: index + 1 }));
    const v1 = generateBracketV1(3, "cuartos", v1Seeded);
    const v1Pairs: string[] = [];
    for (let i = 0; i < v1.slots.length; i += 2) {
      const a = v1.slots[i];
      const b = v1.slots[i + 1];
      if (a?.type === "team" && b?.type === "team") {
        v1Pairs.push(`${a.qualifier.parejaId} vs ${b.qualifier.parejaId}`);
      }
    }
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        v1Pairs,
        v1Rematches: countSameGroupMatches(v1.slots),
      })
    );
    const v2 = generateBracketV2(3, "cuartos", qualified);
    const ranked = rankQualifiedTeamsV2(qualified);

    expect(countSameGroupMatches(v1.slots)).toBeGreaterThanOrEqual(0);
    assertIntegrity(v2.slots, qualified);
    expect(v2.slots.filter((_, index) => index % 2 === 0).length).toBe(4);
    expect(countSameGroupMatches(v2.slots)).toBe(0);
    expect(teamsOf(v2.slots)).toHaveLength(8);
    const check = validateBracketV2(v2.slots, ranked);
    expect(check.ok).toBe(true);
    expect(halfOfSeed(v2.slots, 1)).not.toBe(halfOfSeed(v2.slots, 2));
    expect(v2.avisoGrupoInevitable).toBeUndefined();

    const matches = [];
    for (let i = 0; i < v2.slots.length; i += 2) {
      const a = v2.slots[i];
      const b = v2.slots[i + 1];
      if (a?.type === "team" && b?.type === "team") {
        matches.push([a.qualifier.parejaId, b.qualifier.parejaId].sort().join(" vs "));
      }
    }
    expect(matches).toHaveLength(4);
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ productionV2: matches }));
  });

  it("cubre las procedencias de los mejores terceros y permutaciones de mérito", () => {
    const origins: Array<[string, string]> = [
      ["A", "B"],
      ["A", "C"],
      ["B", "C"],
    ];
    origins.forEach(([left, right]) => {
      const qualified = productionCase().filter(
        (item) => item.posEnGrupo < 3 || item.grupoId === left || item.grupoId === right
      );
      if (left !== "A" || right !== "B") {
        // productionCase only has thirds for A and B; add the missing third.
      }
      const withThirds = productionCase()
        .filter((item) => item.posEnGrupo < 3)
        .concat(
          [left, right].map((grupoId, index) =>
            team({
              parejaId: `3${grupoId}`,
              grupoId,
              posEnGrupo: 3,
              ptsFav: 11 - index,
              dif: 1 - index,
              pg: 1,
            })
          )
        );
        const generated = generateBracketV2(3, "cuartos", withThirds);
      expect(countSameGroupMatches(generated.slots)).toBe(0);
      assertIntegrity(generated.slots, withThirds);
      const v2Pairs: string[] = [];
      for (let i = 0; i < generated.slots.length; i += 2) {
        const a = generated.slots[i];
        const b = generated.slots[i + 1];
        if (a?.type === "team" && b?.type === "team") {
          v2Pairs.push(`${a.qualifier.parejaId} vs ${b.qualifier.parejaId}`);
        }
      }
      if (left === "A" && right === "B") {
        // eslint-disable-next-line no-console
        console.log(JSON.stringify({ v2Pairs }));
      }
      expect(qualified.length).toBeGreaterThan(0);
    });

    const base = productionCase();
    for (let shift = 0; shift < 6; shift += 1) {
      const varied = base.map((item) => ({
        ...item,
        ptsFav: item.ptsFav + ((item.posEnGrupo + shift) % 5),
        dif: item.dif + (shift % 3),
      }));
      const generated = generateBracketV2(3, "cuartos", varied);
      expect(countSameGroupMatches(generated.slots)).toBe(0);
      const reversed = generateBracketV2(3, "cuartos", [...varied].reverse());
      expect(pairSignature(generated.slots)).toEqual(pairSignature(reversed.slots));
    }
  });

  it("mantiene V1 cuando la versión no es 2", () => {
    const qualified = rankQualifiedTeamsV2(productionCase());
    const original = generateBracketV1(
      3,
      "cuartos",
      productionCase().map((item, index) => ({ ...item, seed: index + 1 }))
    );
    const again = generateBracketV1(
      3,
      "cuartos",
      productionCase().map((item, index) => ({ ...item, seed: index + 1 }))
    );
    expect(pairSignature(original.slots)).toEqual(pairSignature(again.slots));
    expect(resolveBracketAlgorithmVersion(null)).toBe(1);

    const viaArmar = armarBracket(qualified, "cuartos", 3, {
      algorithmVersion: 1,
    });
    const viaArmarAgain = armarBracket(qualified, "cuartos", 3);
    expect(pairSignature(viaArmar.slots)).toEqual(pairSignature(viaArmarAgain.slots));
  });

  it("arma los tamaños soportados sin duplicados", () => {
    const cases: Array<{ groups: number; take: number[]; fase: BracketFase }> = [
      { groups: 2, take: [2, 2], fase: "semifinal" },
      { groups: 2, take: [4, 4], fase: "cuartos" },
      { groups: 4, take: [2, 2, 2, 2], fase: "cuartos" },
      { groups: 4, take: [4, 4, 4, 4], fase: "octavos" },
      { groups: 5, take: [3, 3, 3, 3, 4], fase: "octavos" },
      { groups: 6, take: [3, 3, 3, 3, 2, 2], fase: "octavos" },
      { groups: 8, take: [2, 2, 2, 2, 2, 2, 2, 2], fase: "octavos" },
    ];
    cases.forEach((item, index) => {
      const qualified = makeQualified(item.groups, item.take, mulberry32(100 + index));
      if (qualified.length > 16) return;
      const fase =
        qualified.length <= 4
          ? "semifinal"
          : qualified.length <= 8
            ? item.fase === "semifinal"
              ? "cuartos"
              : item.fase
            : "octavos";
      const generated = generateBracketV2(item.groups, fase, qualified);
      assertIntegrity(generated.slots, qualified);
      const playing = playingTeams(generated.slots);
      expect(countSameGroupMatches(generated.slots)).toBe(
        minimumSameGroupMatches(playing)
      );
    });
  });

  it("elige el mínimo cuando la revancha es inevitable", () => {
    const same = [1, 2, 3, 4].map((pos) =>
      team({
        parejaId: `same-${pos}`,
        grupoId: "solo",
        posEnGrupo: pos,
        ptsFav: 20 - pos,
      })
    );
    const generated = generateBracketV2(1, "semifinal", same);
    expect(countSameGroupMatches(generated.slots)).toBe(2);
    expect(generated.avisoGrupoInevitable).toMatch(/no puede evitarse/);
    assertIntegrity(generated.slots, same);
  });

  it("bloquea un cuadro V2 que deja una revancha evitable", () => {
    const qualified = rankQualifiedTeamsV2(productionCase());
    const bad: BracketSlotEntry[] = [
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "1A")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "3A")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "3B")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "1C")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "1B")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "2A")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "2B")! },
      { type: "team", qualifier: qualified.find((item) => item.parejaId === "2C")! },
    ];
    const check = validateBracketV2(bad, qualified);
    expect(check.ok).toBe(false);
  });

  it("compara cuadros pequeños con fuerza bruta", () => {
    const samples = [
      productionCase(),
      makeQualified(2, [2, 2], mulberry32(3)),
      makeQualified(4, [2, 2, 2, 2], mulberry32(4)),
      makeQualified(2, [3, 3], mulberry32(5)).slice(0, 4),
    ];
    samples.forEach((qualified) => {
      const fase = phaseFor(qualified.length);
      const generated = generateBracketV2(3, fase, qualified);
      const playing = playingTeams(generated.slots);
      expect(playing.length).toBeLessThanOrEqual(8);
      expect(countSameGroupMatches(generated.slots)).toBe(bruteMinimum(playing));
    });
  });

  it("un torneo existente sin versión sigue en V1", () => {
    const bundle = {
      torneo: {
        id: "old",
        nombre: "Old",
        organizador_id: "u1",
        estado: "en_curso",
        source_tournament_id: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      grupos: [],
      parejasPorGrupo: {},
      partidosPorGrupo: {},
      eliminatoriaPartidos: [],
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    } as unknown as TorneoExpressBundle;
    expect(resolveBracketAlgorithmVersion(bundle.torneo.bracket_algorithm_version)).toBe(1);
    expect(calcularBracketInicial).toBeDefined();
  });
});

describe("simulaciones V2", () => {
  it("ejecuta 10000 escenarios reproducibles", () => {
    const rand = mulberry32(20261212);
    let inevitable = 0;
    let avoidableLeft = 0;
    let invalid = 0;
    const started = Date.now();

    for (let i = 0; i < 10000; i += 1) {
      const kind = i % 5;
      let qualified: BracketQualifier[];
      if (kind === 0) qualified = makeQualified(2, [2, 2], rand);
      else if (kind === 1) qualified = productionCase().map((item, index) => ({
        ...item,
        ptsFav: item.ptsFav + Math.floor(rand() * 4),
        dif: item.dif + (index % 2),
      }));
      else if (kind === 2) qualified = makeQualified(4, [2, 2, 2, 2], rand);
      else if (kind === 3) qualified = makeQualified(4, [2, 2, 2, 1], rand);
      else if (i % 17 === 0) {
        qualified = [1, 2, 3, 4].map((pos) =>
          team({
            parejaId: `solo-${i}-${pos}`,
            grupoId: "solo",
            posEnGrupo: pos,
            ptsFav: 20 - pos,
          })
        );
      } else qualified = makeQualified(3, [3, 3, 2], rand);

      const fase = phaseFor(qualified.length);
      let generated;
      try {
        generated = generateBracketV2(4, fase, qualified);
      } catch {
        invalid += 1;
        continue;
      }
      const ids = idsOf(generated.slots);
      if (new Set(ids).size !== ids.length || ids.length !== qualified.length) {
        invalid += 1;
      }
      const playing = playingTeams(generated.slots);
      const minimum =
        playing.length <= 8 ? bruteMinimum(playing) : minimumSameGroupMatches(playing);
      const rematches = countSameGroupMatches(generated.slots);
      if (rematches > minimum) avoidableLeft += 1;
      if (minimum > 0) inevitable += 1;

      if (i % 250 === 0) {
        const shuffled = [...qualified].sort(() => rand() - 0.5);
        const again = generateBracketV2(4, fase, shuffled);
        if (pairSignature(again.slots).join() !== pairSignature(generated.slots).join()) {
          invalid += 1;
        }
      }
    }

    const elapsed = Date.now() - started;
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        scenarios: 10000,
        inevitable,
        avoidableLeft,
        invalid,
        elapsedMs: elapsed,
      })
    );
    expect(invalid).toBe(0);
    expect(avoidableLeft).toBe(0);
  }, 120000);

  it("mide el tiempo de generación de 4, 8 y 16 parejas", () => {
    const sizes = [
      makeQualified(2, [2, 2], mulberry32(1)),
      productionCase(),
      makeQualified(8, [2, 2, 2, 2, 2, 2, 2, 2], mulberry32(2)),
    ];
    const timings: Record<string, number> = {};
    sizes.forEach((qualified) => {
      const start = Date.now();
      generateBracketV2(8, phaseFor(qualified.length), qualified);
      timings[String(qualified.length)] = Date.now() - start;
    });
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ timings, unsupported: [32, 64] }));
    expect(Object.keys(timings)).toEqual(["4", "8", "16"]);
  }, 60000);
});
