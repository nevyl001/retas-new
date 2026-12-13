import type {
  BracketFase,
  BracketQualifier,
  BracketResolverResult,
  BracketSlotEntry,
} from "./bracketTypes";
import { resolverBracket, validarChoques } from "./resolverBracket";
import type { TorneoExpressClasificacionModo } from "./types";
import { DEFAULT_CLASIFICACION_MODO } from "./types";

export const AVISO_REVANCHA_INEVITABLE =
  "Debido a la distribución de los clasificados, existe un enfrentamiento del mismo grupo que no puede evitarse. El sistema ha generado la combinación con el menor número posible de coincidencias.";

type Team = BracketQualifier;
type Pair = [Team, Team];

function compareSport(
  a: Team,
  b: Team,
  modo: TorneoExpressClasificacionModo
): number {
  if (modo === "setto_pg") {
    const puntosA = a.puntos ?? a.pg * 2;
    const puntosB = b.puntos ?? b.pg * 2;
    if (puntosB !== puntosA) return puntosB - puntosA;
    if (b.dif !== a.dif) return b.dif - a.dif;
    const setsA = (a.setsFav ?? 0) - (a.setsCon ?? 0);
    const setsB = (b.setsFav ?? 0) - (b.setsCon ?? 0);
    if (setsB !== setsA) return setsB - setsA;
    if ((b.setsFav ?? 0) !== (a.setsFav ?? 0)) {
      return (b.setsFav ?? 0) - (a.setsFav ?? 0);
    }
  } else {
    if (b.ptsFav !== a.ptsFav) return b.ptsFav - a.ptsFav;
    if (b.dif !== a.dif) return b.dif - a.dif;
    if (b.pg !== a.pg) return b.pg - a.pg;
  }
  return a.parejaId.localeCompare(b.parejaId);
}

/** Semillas V2: bloques por puesto de grupo, y dentro de cada bloque el mérito oficial. */
export function rankQualifiedTeamsV2(
  teams: readonly Team[],
  modo: TorneoExpressClasificacionModo = DEFAULT_CLASIFICACION_MODO
): Team[] {
  return [...teams]
    .sort((a, b) => {
      if (a.posEnGrupo !== b.posEnGrupo) return a.posEnGrupo - b.posEnGrupo;
      return compareSport(a, b, modo);
    })
    .map((team, index) => ({ ...team, seed: index + 1 }));
}

function sameGroup(a: Team, b: Team): boolean {
  return a.grupoId === b.grupoId;
}

function pairKey(a: Team, b: Team): string {
  return a.parejaId < b.parejaId
    ? `${a.parejaId}|${b.parejaId}`
    : `${b.parejaId}|${a.parejaId}`;
}

type BracketScore = { parts: number[]; signature: string };

function compareScore(a: BracketScore, b: BracketScore): number {
  const n = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < n; i += 1) {
    const delta = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return a.signature.localeCompare(b.signature);
}

function halfOf(slot: number, size: number): number {
  return slot < size / 2 ? 0 : 1;
}

function quarterOf(slot: number): number {
  return Math.floor(slot / 4);
}

function eighthOf(slot: number): number {
  return Math.floor(slot / 2);
}

function classicOpponents(size: number): Map<number, number> {
  const opponent = new Map<number, number>();
  const count = size;
  for (let seed = 1; seed <= count; seed += 1) {
    const mirror = count + 1 - seed;
    opponent.set(seed, mirror);
  }
  // Classic bracket does not pair seed with size+1-seed in every position,
  // but stronger seeds should meet weaker seeds. Use that as the ideal rival.
  return opponent;
}

function scoreSlots(slots: BracketSlotEntry[]): BracketScore {
  const size = slots.length;
  const bySeed = new Map<number, number>();
  slots.forEach((slot, index) => {
    if (slot.type === "team") bySeed.set(slot.qualifier.seed, index);
  });

  let seedSplit = 0;
  const slot1 = bySeed.get(1);
  const slot2 = bySeed.get(2);
  if (slot1 != null && slot2 != null && halfOf(slot1, size) === halfOf(slot2, size)) {
    seedSplit += 1;
  }

  let quarterClash = 0;
  if (size >= 8) {
    const quarters = [1, 2, 3, 4]
      .map((seed) => bySeed.get(seed))
      .filter((slot): slot is number => slot != null)
      .map((slot) => quarterOf(slot));
    quarterClash = quarters.length - new Set(quarters).size;
  }

  let eighthClash = 0;
  if (size >= 16) {
    const eighths = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((seed) => bySeed.get(seed))
      .filter((slot): slot is number => slot != null)
      .map((slot) => eighthOf(slot));
    eighthClash = eighths.length - new Set(eighths).size;
  }

  let firstVsFirst = 0;
  let deviation = 0;
  const ideal = classicOpponents(size);
  for (let i = 0; i < size; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type !== "team" || b?.type !== "team") continue;
    if (a.qualifier.posEnGrupo === 1 && b.qualifier.posEnGrupo === 1) {
      firstVsFirst += 1;
    }
    const expected = ideal.get(a.qualifier.seed);
    if (expected != null && b.qualifier.seed !== expected && a.qualifier.seed !== expected) {
      deviation += 1;
    }
    deviation += Math.abs(a.qualifier.seed - b.qualifier.seed) === 0 ? 1 : 0;
  }

  let later = 0;
  const teams = slots
    .map((slot, index) =>
      slot.type === "team" ? { team: slot.qualifier, index } : null
    )
    .filter((item): item is { team: Team; index: number } => item != null);

  for (let i = 0; i < teams.length; i += 1) {
    for (let j = i + 1; j < teams.length; j += 1) {
      const left = teams[i];
      const right = teams[j];
      if (!left || !right) continue;
      if (left.team.grupoId !== right.team.grupoId) continue;
      if (Math.floor(left.index / 2) === Math.floor(right.index / 2)) continue;
      if (halfOf(left.index, size) === halfOf(right.index, size)) later += 2;
      if (
        size >= 8 &&
        quarterOf(left.index) === quarterOf(right.index)
      ) {
        later += 3;
      }
      const positions = [left.team.posEnGrupo, right.team.posEnGrupo].sort(
        (a, b) => a - b
      );
      if (
        positions[0] === 1 &&
        positions[1] === 2 &&
        halfOf(left.index, size) === halfOf(right.index, size)
      ) {
        later += 4;
      }
    }
  }

  const signature = slots
    .map((slot) => (slot.type === "team" ? slot.qualifier.parejaId : "bye"))
    .join(",");

  return {
    parts: [seedSplit, quarterClash, eighthClash, firstVsFirst, deviation, later],
    signature,
  };
}

function rematchCount(pairs: Pair[]): number {
  return pairs.reduce(
    (total, [a, b]) => total + (sameGroup(a, b) ? 1 : 0),
    0
  );
}

function cloneSlots(slots: BracketSlotEntry[]): BracketSlotEntry[] {
  return slots.map((slot) =>
    slot.type === "team"
      ? { type: "team", qualifier: { ...slot.qualifier } }
      : { type: "bye" }
  );
}

function applyPairs(
  slots: BracketSlotEntry[],
  matchStarts: number[],
  pairs: Pair[],
  order: number[]
): BracketSlotEntry[] {
  const next = cloneSlots(slots);
  order.forEach((pairIndex, slotIndex) => {
    const pair = pairs[pairIndex];
    const start = matchStarts[slotIndex];
    if (!pair || start == null) return;
    const leftFirst = pair[0].seed <= pair[1].seed;
    const left = leftFirst ? pair[0] : pair[1];
    const right = leftFirst ? pair[1] : pair[0];
    next[start] = { type: "team", qualifier: { ...left } };
    next[start + 1] = { type: "team", qualifier: { ...right } };
  });
  return next;
}

function permutations(n: number): number[][] {
  const items = Array.from({ length: n }, (_, i) => i);
  const out: number[][] = [];
  const walk = (start: number) => {
    if (start === n) {
      out.push([...items]);
      return;
    }
    for (let i = start; i < n; i += 1) {
      const tmp = items[start]!;
      items[start] = items[i]!;
      items[i] = tmp;
      walk(start + 1);
      items[i] = items[start]!;
      items[start] = tmp;
    }
  };
  walk(0);
  return out;
}

function improveBySwaps(
  slots: BracketSlotEntry[],
  matchStarts: number[],
  pairs: Pair[],
  startOrder: number[],
  consider: (order: number[]) => void
): void {
  let currentOrder = [...startOrder];
  let improved = true;
  let guard = 0;
  while (improved && guard < 48) {
    improved = false;
    guard += 1;
    const before = applyPairs(slots, matchStarts, pairs, currentOrder);
    const beforeScore = scoreSlots(before);
    for (let i = 0; i < currentOrder.length; i += 1) {
      for (let j = i + 1; j < currentOrder.length; j += 1) {
        const nextOrder = [...currentOrder];
        const tmp = nextOrder[i]!;
        nextOrder[i] = nextOrder[j]!;
        nextOrder[j] = tmp;
        const candidate = applyPairs(slots, matchStarts, pairs, nextOrder);
        const score = scoreSlots(candidate);
        consider(nextOrder);
        if (compareScore(score, beforeScore) < 0) {
          currentOrder = nextOrder;
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }
}

function bestAssignment(
  slots: BracketSlotEntry[],
  matchStarts: number[],
  pairs: Pair[]
): BracketSlotEntry[] {
  if (pairs.length === 0) return cloneSlots(slots);
  const identity = pairs.map((_, index) => index);
  let best = applyPairs(slots, matchStarts, pairs, identity);
  let bestScore = scoreSlots(best);

  const consider = (order: number[]) => {
    const candidate = applyPairs(slots, matchStarts, pairs, order);
    const score = scoreSlots(candidate);
    if (compareScore(score, bestScore) < 0) {
      best = candidate;
      bestScore = score;
    }
  };

  if (pairs.length <= 6) {
    permutations(pairs.length).forEach(consider);
    return best;
  }

  consider([...identity].reverse());
  improveBySwaps(slots, matchStarts, pairs, identity, consider);

  const seedOrder = pairs
    .map((pair, index) => ({
      index,
      seed: Math.min(pair[0].seed, pair[1].seed),
    }))
    .sort((a, b) => a.seed - b.seed || a.index - b.index)
    .map((item) => item.index);
  consider(seedOrder);
  improveBySwaps(slots, matchStarts, pairs, seedOrder, consider);
  return best;
}

function greedyRematchBound(teams: Team[]): number {
  const remaining = [...teams].sort(
    (a, b) => a.seed - b.seed || a.parejaId.localeCompare(b.parejaId)
  );
  let rematches = 0;
  while (remaining.length >= 2) {
    const local = remaining.shift()!;
    let idx = remaining.findIndex((team) => team.grupoId !== local.grupoId);
    if (idx < 0) idx = remaining.length - 1;
    const rival = remaining.splice(idx, 1)[0]!;
    if (rival.grupoId === local.grupoId) rematches += 1;
  }
  return rematches;
}

function optimizeSlots(slots: BracketSlotEntry[]): BracketSlotEntry[] {
  const matchStarts: number[] = [];
  const playing: Team[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team") {
      matchStarts.push(i);
      playing.push(a.qualifier, b.qualifier);
    }
  }
  if (playing.length < 2) return cloneSlots(slots);

  const ordered = [...playing].sort(
    (a, b) => a.seed - b.seed || a.parejaId.localeCompare(b.parejaId)
  );
  const used = new Array<boolean>(ordered.length).fill(false);
  const current: Pair[] = [];
  let nodes = 0;
  const limit = 8_000_000;
  let bestSlots: BracketSlotEntry[] | null = null;
  let bestRematches = greedyRematchBound(ordered);
  let bestScore: BracketScore | null = null;
  const large = playing.length > 10;
  const minimumKnown = large ? minimumSameGroupMatches(ordered) : null;
  const finalists: Array<{ pairs: Pair[]; cheap: number; key: string }> = [];

  const considerPairs = (pairs: Pair[]) => {
    const rematches = rematchCount(pairs);
    if (rematches > bestRematches) return;
    if (minimumKnown != null && rematches > minimumKnown) return;
    if (large) {
      if (rematches < bestRematches) {
        bestRematches = rematches;
        finalists.length = 0;
      }
      const candidate = pairs.map(([a, b]) => [a, b] as Pair);
      const candidateScore = candidate.reduce(
        (total, [a, b]) =>
          total +
          (a.posEnGrupo === 1 && b.posEnGrupo === 1 ? 20 : 0) +
          Math.abs(a.seed - b.seed),
        0
      );
      const candidateKey = candidate
        .map(([a, b]) => pairKey(a, b))
        .sort()
        .join(";");
      if (finalists.length < 32) {
        finalists.push({
          pairs: candidate,
          cheap: candidateScore,
          key: candidateKey,
        });
      } else {
        let worstIndex = 0;
        for (let i = 1; i < finalists.length; i += 1) {
          const current = finalists[i]!;
          const worst = finalists[worstIndex]!;
          if (
            current.cheap > worst.cheap ||
            (current.cheap === worst.cheap && current.key > worst.key)
          ) {
            worstIndex = i;
          }
        }
        const worst = finalists[worstIndex]!;
        if (
          candidateScore < worst.cheap ||
          (candidateScore === worst.cheap && candidateKey < worst.key)
        ) {
          finalists[worstIndex] = {
            pairs: candidate,
            cheap: candidateScore,
            key: candidateKey,
          };
        }
      }
      return;
    }
    const placed = bestAssignment(slots, matchStarts, pairs);
    const score = scoreSlots(placed);
    if (
      !bestScore ||
      rematches < bestRematches ||
      (rematches === bestRematches && compareScore(score, bestScore) < 0)
    ) {
      bestRematches = rematches;
      bestScore = score;
      bestSlots = placed;
    }
  };

  const walk = (partialRematches: number) => {
    nodes += 1;
    if (nodes > limit) {
      throw new Error(
        "El optimizador del cuadro superó el límite de búsqueda y no publicó un resultado incompleto."
      );
    }
    if (partialRematches > bestRematches) return;
    if (bestRematches === 0 && partialRematches > 0 && bestScore) return;
    const first = used.findIndex((flag) => !flag);
    if (first === -1) {
      considerPairs(current.map(([a, b]) => [a, b]));
      return;
    }
    used[first] = true;
    for (let j = first + 1; j < ordered.length; j += 1) {
      if (used[j]) continue;
      used[j] = true;
      const clash = sameGroup(ordered[first]!, ordered[j]!) ? 1 : 0;
      current.push([ordered[first]!, ordered[j]!]);
      walk(partialRematches + clash);
      current.pop();
      used[j] = false;
    }
    used[first] = false;
  };

  if (ordered.length % 2 === 1) {
    throw new Error("El cuadro V2 recibió un número impar de partidos.");
  }
  walk(0);

  if (large) {
    finalists.forEach(({ pairs }) => {
      const placed = bestAssignment(slots, matchStarts, pairs);
      const score = scoreSlots(placed);
      if (!bestScore || compareScore(score, bestScore) < 0) {
        bestScore = score;
        bestSlots = placed;
      }
    });
  }

  if (!bestSlots) {
    throw new Error("No se pudo generar un cuadro V2 válido.");
  }
  return bestSlots;
}

/** Mínimo de cruces del mismo grupo, calculado aparte del generador. */
export function minimumSameGroupMatches(
  teams: ReadonlyArray<{ grupoId: string }>
): number {
  const n = teams.length;
  if (n === 0) return 0;
  if (n % 2 === 1) return Number.POSITIVE_INFINITY;
  if (n > 16) {
    throw new Error("La comprobación independiente cubre hasta 16 partidos en juego.");
  }
  const size = 1 << n;
  const dp = new Array<number>(size).fill(Number.POSITIVE_INFINITY);
  dp[0] = 0;
  for (let mask = 0; mask < size; mask += 1) {
    const current = dp[mask] ?? Number.POSITIVE_INFINITY;
    if (!Number.isFinite(current)) continue;
    let i = 0;
    while (i < n && (mask & (1 << i)) !== 0) i += 1;
    if (i >= n) continue;
    for (let j = i + 1; j < n; j += 1) {
      if ((mask & (1 << j)) !== 0) continue;
      const next = mask | (1 << i) | (1 << j);
      const cost =
        current + (teams[i]?.grupoId === teams[j]?.grupoId ? 1 : 0);
      if (cost < (dp[next] ?? Number.POSITIVE_INFINITY)) dp[next] = cost;
    }
  }
  return dp[size - 1] ?? Number.POSITIVE_INFINITY;
}

export function countSameGroupMatches(slots: readonly BracketSlotEntry[]): number {
  let total = 0;
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team" && sameGroup(a.qualifier, b.qualifier)) {
      total += 1;
    }
  }
  return total;
}

export function validateBracketV2(
  slots: readonly BracketSlotEntry[],
  expected: readonly Team[]
): { ok: true; rematches: number; minimum: number } | { ok: false; error: string } {
  const ids = slots
    .filter((slot): slot is { type: "team"; qualifier: Team } => slot.type === "team")
    .map((slot) => slot.qualifier.parejaId);
  const unique = new Set(ids);
  if (unique.size !== ids.length) {
    return { ok: false, error: "El cuadro V2 tiene una pareja duplicada." };
  }
  const expectedIds = new Set(expected.map((team) => team.parejaId));
  if (ids.length !== expected.length || ids.some((id) => !expectedIds.has(id))) {
    return { ok: false, error: "El cuadro V2 no conserva exactamente a los clasificados." };
  }
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team" && a.qualifier.parejaId === b.qualifier.parejaId) {
      return { ok: false, error: "Una pareja no puede enfrentarse a sí misma." };
    }
  }

  const playing: Team[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team") {
      playing.push(a.qualifier, b.qualifier);
    }
  }
  const rematches = countSameGroupMatches(slots);
  const minimum = minimumSameGroupMatches(playing);
  if (rematches > minimum) {
    return {
      ok: false,
      error: "El cuadro V2 dejó un cruce del mismo grupo que se podía evitar.",
    };
  }
  return { ok: true, rematches, minimum };
}

export function generateBracketV1(
  numGrupos: number,
  fase: BracketFase,
  clasificados: BracketQualifier[]
): BracketResolverResult {
  return resolverBracket(numGrupos, fase, clasificados);
}

export function generateBracketV2(
  numGrupos: number,
  fase: BracketFase,
  clasificados: BracketQualifier[],
  modo: TorneoExpressClasificacionModo = DEFAULT_CLASIFICACION_MODO
): BracketResolverResult & { avisoGrupoInevitable?: string } {
  const ranked = rankQualifiedTeamsV2(clasificados, modo);
  const base = resolverBracket(numGrupos, fase, ranked);
  if (!base.valido) return base;

  let slots = optimizeSlots(base.slots);
  let check = validateBracketV2(slots, ranked);
  if (!check.ok) {
    slots = optimizeSlots(base.slots);
    check = validateBracketV2(slots, ranked);
  }
  if (!check.ok) {
    console.warn("[bracket-v2]", check.error);
    throw new Error(check.error);
  }

  const byeDirecto = slots
    .filter((slot, index) => {
      if (slot.type !== "team") return false;
      const partner = slots[index % 2 === 0 ? index + 1 : index - 1];
      return partner?.type === "bye";
    })
    .map((slot) => (slot.type === "team" ? slot.qualifier : null))
    .filter((team): team is Team => team != null);

  const partidosPrevios = base.partidosPrevios.map((partido, index) => {
    const start = index * 2;
    const localSlot = slots[start];
    const visitSlot = slots[start + 1];
    if (localSlot?.type !== "team" || visitSlot?.type !== "team") return partido;
    return {
      ...partido,
      local: localSlot.qualifier,
      visitante: visitSlot.qualifier,
      choqueDeGrupo: sameGroup(localSlot.qualifier, visitSlot.qualifier),
    };
  });

  return {
    ...base,
    slots,
    partidosPrevios,
    byeDirecto,
    advertencias: validarChoques(slots),
    avisoGrupoInevitable:
      check.rematches > 0 && check.rematches === check.minimum
        ? AVISO_REVANCHA_INEVITABLE
        : undefined,
  };
}

export function pairSignature(slots: readonly BracketSlotEntry[]): string[] {
  const pairs: string[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    if (a?.type === "team" && b?.type === "team") {
      pairs.push(pairKey(a.qualifier, b.qualifier));
    }
  }
  return pairs.sort();
}
