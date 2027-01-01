import { loadRetaCloseRoster } from "./retaCloseRoster";
import { finalizeCareerEvent } from "./pipeline";
import type { Match, Pair, Tournament } from "../../db/types";

jest.mock("../../waitForSupabaseSession", () => ({
  waitForSupabaseSession: async () => true,
}));
jest.mock("../../supabaseClient", () => {
  const client = {
    from: (table: string) => mockQuery(table),
    rpc: (name: string, args: Row) => ({
      select() {
        return this;
      },
      order() {
        return this;
      },
      range() {
        return this;
      },
      then(done: (value: unknown) => unknown) {
        return mockRpc(name, args).then(done);
      },
    }),
  };
  return { supabase: client, supabasePublicRead: client };
});

type Row = Record<string, unknown>;
const uuid = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const org = uuid(1);
const date = "2026-10-01T11:00:00Z";
const tournament: Tournament = {
  id: uuid(2),
  name: "RR",
  user_id: org,
  courts: 3,
  format: "round_robin",
  is_started: true,
  is_finished: true,
  created_at: date,
  updated_at: date,
};
const players = Array.from({ length: 12 }, (_, i) => ({
  id: uuid(100 + i),
  legacy_player_id: uuid(200 + i),
  organizador_id: org,
  estado: "activo",
  suma_ranking: true,
  nombre: "P" + i,
  riviera_id: "RIV-" + String(i + 1).padStart(8, "0"),
}));
const pairs: Pair[] = Array.from({ length: 6 }, (_, i) => ({
  id: uuid(300 + i),
  tournament_id: tournament.id,
  created_at: date,
  player1_id: players[2 * i].legacy_player_id,
  player1_name: players[2 * i].nombre,
  player2_id: players[2 * i + 1].legacy_player_id,
  player2_name: players[2 * i + 1].nombre,
}));
const matches: Match[] = pairs.flatMap((a, i) =>
  pairs.slice(i + 1).map((b, j) => ({
    id: uuid(400 + i * 10 + j),
    tournament_id: tournament.id,
    created_at: date,
    pair1_id: a.id,
    pair2_id: b.id,
    pair1_name: "A",
    pair2_name: "B",
    court: 1,
    status: "finished",
    pair1_score: 6,
    pair2_score: 2,
  }))
);
// Una carga de control independiente de los 12 participantes. Nunca se
// consultan cuentas reales. RETA_LATENCY_MS solo se usa para medir localmente.
const extra = Array.from({ length: 100 }, (_, i) => ({
  id: uuid(1000 + i),
  organizador_id: org,
  suma_ranking: true,
  estado: "activo",
}));
const grants: Row[] = extra.map((row, i) => ({
  id: uuid(2000 + i),
  jugador_id: uuid(3000 + i),
  local_jugador_id: row.id,
  owner_organizador_id: uuid(4),
  grantee_organizer_id: org,
  is_active: true,
}));
const participations = new Map<string, Row>();
const ratings = new Map<string, Row>();
const ratingOrder: string[] = [];
let corrected = false;
let failRating = false;
let failGames = false;
const counts: Record<string, number> = {};
const unknownCalls = new Set<string>();
async function reply(name: string, data: unknown) {
  counts[name] = (counts[name] ?? 0) + 1;
  if (process.env.RETA_LATENCY_MS)
    await new Promise((resolve) =>
      setTimeout(resolve, Number(process.env.RETA_LATENCY_MS))
    );
  if (
    (failRating && name === "aplicar_rating_partido") ||
    (failGames && name === "games")
  ) {
    return { data: null, error: { code: "TEST", message: "Fallo sintético" } };
  }
  return { data, error: null };
}
function mockQuery(table: string) {
  let single = false;
  const tables: Record<string, Row[]> = {
    riviera_jugadores: [...players, ...extra],
    tournaments: [{ ...tournament }],
    organizer_player_access: grants,
    jugador_participaciones: Array.from(participations.values()),
    rating_historial: Array.from(ratings.values()),
    riviera_official_player_identity: [],
    riviera_official_player_profile_link: [],
    jugador_stats: players.map((p) => ({ jugador_id: p.id })),
    games: matches.map((match, i) => ({
      id: uuid(600 + i),
      match_id: match.id,
      game_number: 1,
      pair1_games: corrected && i === 0 ? 0 : 6,
      pair2_games: corrected && i === 0 ? 6 : 2,
      is_tie_break: false,
    })),
  };
  if (!(table in tables)) unknownCalls.add(table);
  let rows = tables[table] ?? [];
  return {
    select() {
      return this;
    },
    update() {
      return this;
    },
    eq(k: string, v: unknown) {
      rows = rows.filter((r) => r[k] === v);
      return this;
    },
    in(k: string, vs: unknown[]) {
      rows = rows.filter((r) => vs.includes(r[k]));
      return this;
    },
    range(a: number, b: number) {
      rows = rows.slice(a, b + 1);
      return this;
    },
    limit(n: number) {
      rows = rows.slice(0, n);
      return this;
    },
    maybeSingle() {
      single = true;
      return this;
    },
    or(expr: string) {
      if (table === "organizer_player_access")
        rows = rows.filter(
          (r) =>
            expr.includes(String(r.jugador_id)) || expr.includes(String(r.local_jugador_id))
        );
      return this;
    },
    order() {
      return this;
    },
    not() {
      return this;
    },
    then(done: (value: unknown) => unknown) {
      return reply(table, single ? (rows[0] ?? null) : rows).then(done);
    },
  };
}
function mockRpc(name: string, args: Row) {
  const id = args.p_jugador_id ?? args.p_riviera_jugador_id;
  const player = players.find((p) => p.id === id);
  switch (name) {
    case "ensure_riviera_identity":
    case "ensure_official_profile_link_for_participacion":
      return reply(name, {
        linked: true,
        already_linked: true,
        confidence: "OK",
        official_player_key: id,
        riviera_id: player?.riviera_id,
        riviera_jugador_id: id,
        registration_jugador_id: id,
      });
    case "registrar_participacion_jugador_con_ledger": {
      const key = [id, args.p_tipo_evento, args.p_evento_id].join(":");
      participations.set(key, {
        id: key,
        jugador_id: id,
        tipo_evento: args.p_tipo_evento,
        evento_id: args.p_evento_id,
        metadata: args.p_metadata,
        puntos_obtenidos: args.p_puntos_obtenidos,
      });
      return reply(name, { ok: true, participacion_id: key });
    }
    case "aplicar_rating_partido":
      if (failRating) return reply(name, null);
      ratingOrder.push(String(args.p_partido_ref));
      for (const jugador_id of [args.p_j1, args.p_j2, args.p_j3, args.p_j4]) {
        const partido_ref = args.p_partido_ref;
        ratings.set([jugador_id, partido_ref].join(":"), { jugador_id, partido_ref, ganador: args.p_ganador });
      }
      return reply(name, true);
    case "get_public_riviera_ids_for_jugadores":
      return reply(
        name,
        players.map((p) => ({ jugador_id: p.id, riviera_id: p.riviera_id }))
      );
    case "list_public_grants_for_ranking":
      return reply(name, grants);
    case "riviera_jugadores_privados_listar":
      return reply(name, players);
    case "refresh_jugador_stats":
      return reply(name, true);
    case "is_jugador_participacion_excluded":
      return reply(name, false);
    default:
      unknownCalls.add(name);
      return reply(name, null);
  }
}
const input = {
  kind: "reta" as const,
  organizadorId: org,
  tournament,
  pairs,
  matches,
  options: { telemetry: true, identityCache: true },
};

beforeEach(() => {
  window.__pipelineTelemetryReports = [];
  participations.clear();
  ratings.clear();
  ratingOrder.length = 0;
  unknownCalls.clear();
  for (const key of Object.keys(counts)) delete counts[key];
  grants.length = extra.length;
  corrected = false;
  failRating = false;
  failGames = false;
});

it("agrupa el doble cierre y reintenta sin acumular puntos ni rating", async () => {
  const [result, duplicate] = await Promise.all([
    finalizeCareerEvent(input),
    finalizeCareerEvent({ ...input }),
  ]);
  expect(result.ok).toBe(true);
  expect(duplicate).toBe(result);
  expect(unknownCalls.size).toBe(0);
  expect(participations.size).toBe(12);
  expect(ratings.size).toBe(60);
  const points = Array.from(participations.values()).map((r) => r.puntos_obtenidos);
  expect(points.some((n) => Number(n) > 0)).toBe(true);
  expect(ratingOrder).toEqual(matches.map((m) => "reta:" + m.id));
  expect(counts).toMatchObject({
    registrar_participacion_jugador_con_ledger: 12,
    aplicar_rating_partido: 15,
    ensure_riviera_identity: 12,
    ensure_official_profile_link_for_participacion: 12,
    is_jugador_participacion_excluded: 12,
    refresh_jugador_stats: 12,
    riviera_jugadores: 1,
    list_public_grants_for_ranking: 1,
    games: 1,
    rating_historial: 1,
    jugador_stats: 1,
  });
  expect(counts.riviera_jugadores_privados_listar).toBeUndefined();
  expect((await finalizeCareerEvent(input)).ok).toBe(true);
  expect(Array.from(participations.values()).map((r) => r.puntos_obtenidos)).toEqual(
    points
  );
  expect(ratings.size).toBe(60);
  const reports = window.__pipelineTelemetryReports ?? [];
  expect(reports).toHaveLength(2);
  expect(result.retaCloseTelemetry).toEqual({
    durationMs: result.durationMs,
    totalRequests: reports[0].requests.length,
    stageRequestCounts: reports[0].stageRequestCounts,
    rpcCounts: reports[0].rpcCounts,
    usedCatalogFallback: false,
  });
  for (const report of reports) {
    expect(report.requests.length).toBeLessThanOrEqual(90);
    expect(report.rpcCounts.aplicar_rating_partido).toBe(15);
    expect(report.rpcCounts.registrar_participacion_jugador_con_ledger).toBe(12);
    expect(report.stageRequestCounts.ratingMs).toBe(16);
    expect(report.stageRequestCounts.unassigned).toBeUndefined();
  }
  expect(reports.flatMap((r) => r.requests)).toHaveLength(
    Object.values(counts).reduce((a, b) => a + b, 0)
  );
}, 30000);

it("asigna el rating al origen de un concedido y la participación al perfil local", async () => {
  const local = players[0].id;
  const source = uuid(9000);
  grants.push({ ...grants[0], jugador_id: source, local_jugador_id: local });
  expect((await finalizeCareerEvent(input)).ok).toBe(true);
  expect(Array.from(participations.values()).some((p) => p.jugador_id === local)).toBe(
    true
  );
  expect(Array.from(ratings.values()).filter((r) => r.jugador_id === source)).toHaveLength(
    5
  );
  expect(Array.from(ratings.values()).some((r) => r.jugador_id === local)).toBe(false);
});

it("no usa el lote para una concesión revocada ni un vínculo incompleto", async () => {
  grants.push({ ...grants[0], local_jugador_id: players[0].id, is_active: false });
  expect(await loadRetaCloseRoster(org, pairs)).toBeUndefined();
  grants.pop();
  expect(
    await loadRetaCloseRoster(org, [{ ...pairs[0], player1_id: uuid(9999) }])
  ).toBeUndefined();
});

it("no registra puntos con juegos incompletos ni confirma un fallo de rating", async () => {
  failGames = true;
  expect((await finalizeCareerEvent(input)).ok).toBe(false);
  expect(participations.size).toBe(0);
  failGames = false;
  failRating = true;
  expect((await finalizeCareerEvent(input)).ok).toBe(false);
  expect(participations.size).toBe(12);
  expect(ratings.size).toBe(0);
  failRating = false;
  expect((await finalizeCareerEvent(input)).ok).toBe(true);
  expect(participations.size).toBe(12);
  expect(ratings.size).toBe(60);
}, 30000);

it("reenvía el resultado corregido con la misma referencia aun con historial existente", async () => {
  const key = players[0].id + ":reta:" + matches[0].id;
  expect((await finalizeCareerEvent(input)).ok).toBe(true);
  expect(ratings.get(key)?.ganador).toBe("a");
  corrected = true;
  expect((await finalizeCareerEvent(input)).ok).toBe(true);
  expect(ratings.get(key)?.ganador).toBe("b");
  expect(participations.size).toBe(12);
  expect(ratings.size).toBe(60);
});
