/**
 * @jest-environment node
 */
/**
 * Ejecutar integración real Postgres (PGlite):
 * RUN_SQL_INTEGRATION=1 NODE_OPTIONS=--experimental-vm-modules \
 *   npx react-scripts test --watchAll=false --runInBand \
 *   src/lib/rivieraJugadores/ligaRatingMigration0178.integration.test.ts
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import type { PGlite as PGliteType } from "@electric-sql/pglite";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const nodeBuffer = require("buffer");
if (typeof (global as { Blob?: unknown }).Blob === "undefined") {
  (global as { Blob?: unknown }).Blob = nodeBuffer.Blob;
}

const ORG = "11111111-1111-4111-8111-111111111111";
const ORIGIN_ORG = "11111111-1111-4111-8111-111111111199";

const RJ_1 = "20000000-0000-4000-8000-000000000001";
const RJ_2 = "20000000-0000-4000-8000-000000000002";
const RJ_3 = "20000000-0000-4000-8000-000000000003";
const RJ_4_ORIGIN = "20000000-0000-4000-8000-000000000099";
const RJ_4_LOCAL = "20000000-0000-4000-8000-000000000004";

const LJ_1 = "30000000-0000-4000-8000-000000000001";
const LJ_2 = "30000000-0000-4000-8000-000000000002";
const LJ_3 = "30000000-0000-4000-8000-000000000003";
const LJ_4 = "30000000-0000-4000-8000-000000000004";

const PAIR_A = "40000000-0000-4000-8000-000000000001";
const PAIR_B = "40000000-0000-4000-8000-000000000002";

const LIGA_FLEX = "50000000-0000-4000-8000-000000000001";
const LIGA_FIJAS = "50000000-0000-4000-8000-000000000002";
const LIGA_ROTATIVA = "50000000-0000-4000-8000-000000000003";
const LIGA_PLAYOFFS = "50000000-0000-4000-8000-000000000004";

const J_FLEX_OLD = "60000000-0000-4000-8000-000000000001";
const J_FIJAS = "60000000-0000-4000-8000-000000000002";
const J_ROTATIVA = "60000000-0000-4000-8000-000000000003";
const J_PLAYOFFS = "60000000-0000-4000-8000-000000000004";

const P_FLEX_OLD = "70000000-0000-4000-8000-000000000001";
const P_FIJAS = "70000000-0000-4000-8000-000000000002";
const P_ROTATIVA = "70000000-0000-4000-8000-000000000003";
const P_PLAYOFFS_OK = "70000000-0000-4000-8000-000000000004";
const P_PLAYOFFS_WO = "70000000-0000-4000-8000-000000000005";
const P_FLEX_LIVE = "70000000-0000-4000-8000-000000000006";

function splitSql(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let i = 0;
  let dollar: string | null = null;
  while (i < sql.length) {
    if (dollar) {
      if (sql.startsWith(dollar, i)) {
        current += dollar;
        i += dollar.length;
        dollar = null;
        continue;
      }
      current += sql[i];
      i += 1;
      continue;
    }
    if (sql.startsWith("--", i)) {
      const nl = sql.indexOf("\n", i);
      if (nl < 0) {
        current += sql.slice(i);
        break;
      }
      current += sql.slice(i, nl + 1);
      i = nl + 1;
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      current += sql.slice(i, j);
      i = j;
      continue;
    }
    if (sql[i] === "$") {
      const match = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (match) {
        dollar = match[0];
        current += dollar;
        i += dollar.length;
        continue;
      }
    }
    if (sql[i] === ";") {
      if (current.trim()) out.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += sql[i];
    i += 1;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const maybeDescribe =
  process.env.RUN_SQL_INTEGRATION === "1" ? describe : describe.skip;

maybeDescribe("0178_liga_all_modalities_rating_and_backfill (PGlite)", () => {
  let db: PGliteType;

  beforeAll(async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    db = new PGlite();

    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.user_id', true), '')::uuid
      $$;

      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          CREATE ROLE anon NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated NOLOGIN;
        END IF;
      END $$;

      CREATE TABLE public.riviera_jugadores (
        id uuid PRIMARY KEY,
        organizador_id uuid NOT NULL,
        nombre text NOT NULL,
        email text,
        estado text NOT NULL DEFAULT 'activo',
        legacy_liga_jugador_id uuid,
        rating numeric(4,2) DEFAULT 3.00,
        rating_partidos integer DEFAULT 0,
        rating_fiabilidad numeric(3,2) DEFAULT 0.20,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE public.organizer_player_access (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        jugador_id uuid NOT NULL,
        grantee_organizer_id uuid NOT NULL,
        local_jugador_id uuid,
        is_active boolean NOT NULL DEFAULT true,
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE public.rating_historial (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        jugador_id uuid NOT NULL,
        fecha timestamptz NOT NULL DEFAULT now(),
        rating_antes numeric(4,2) NOT NULL,
        rating_despues numeric(4,2) NOT NULL,
        delta numeric(4,2) NOT NULL,
        modo_juego text NOT NULL,
        descripcion text,
        partido_ref text
      );

      CREATE UNIQUE INDEX idx_rating_historial_jugador_partido_ref
        ON public.rating_historial (jugador_id, partido_ref)
        WHERE partido_ref IS NOT NULL;

      CREATE TABLE public.ligas (
        id uuid PRIMARY KEY,
        organizador_id uuid NOT NULL,
        nombre text NOT NULL,
        modalidad text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE public.liga_jugadores (
        id uuid PRIMARY KEY,
        liga_id uuid,
        organizador_id uuid,
        nombre text NOT NULL,
        email text,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE public.liga_jornadas (
        id uuid PRIMARY KEY,
        liga_id uuid NOT NULL,
        numero integer NOT NULL,
        fecha date,
        estado text NOT NULL DEFAULT 'pending'
      );

      CREATE TABLE public.liga_jornada_parejas (
        id uuid PRIMARY KEY,
        jornada_id uuid,
        jugador1_id uuid NOT NULL,
        jugador2_id uuid NOT NULL
      );

      CREATE TABLE public.liga_partidos (
        id uuid PRIMARY KEY,
        jornada_id uuid,
        liga_id uuid,
        pareja1_id uuid NOT NULL,
        pareja2_id uuid NOT NULL,
        ronda integer DEFAULT 1,
        cancha integer DEFAULT 1,
        hora_inicio time,
        estado text NOT NULL DEFAULT 'pending',
        score_pareja1 integer,
        score_pareja2 integer,
        set_scores jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE FUNCTION public._assert_rating_rpc_authenticated()
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      BEGIN
        IF auth.uid() IS NULL THEN
          RAISE EXCEPTION 'No autorizado';
        END IF;
      END;
      $$;

      CREATE FUNCTION public._assert_rating_rpc_organizador_caller(p_org uuid)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      BEGIN
        IF auth.uid() IS DISTINCT FROM p_org THEN
          RAISE EXCEPTION 'No autorizado';
        END IF;
      END;
      $$;

      CREATE FUNCTION public._revert_rating_for_partido_ref(p_partido_ref text)
      RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      DECLARE
        v_rec record;
        v_count int := 0;
        v_new_partidos int;
        v_new_fiab numeric;
      BEGIN
        FOR v_rec IN
          DELETE FROM public.rating_historial
          WHERE partido_ref = p_partido_ref
          RETURNING jugador_id, delta
        LOOP
          v_count := v_count + 1;
          SELECT GREATEST(COALESCE(rating_partidos, 1) - 1, 0)
            INTO v_new_partidos
          FROM public.riviera_jugadores
          WHERE id = v_rec.jugador_id;

          v_new_fiab := LEAST(1.0, 0.2 + COALESCE(v_new_partidos, 0) * 0.04);

          UPDATE public.riviera_jugadores
          SET
            rating = GREATEST(1.0, LEAST(7.0, ROUND((COALESCE(rating, 3.0) - v_rec.delta)::numeric, 2))),
            rating_partidos = COALESCE(v_new_partidos, 0),
            rating_fiabilidad = ROUND(v_new_fiab::numeric, 2),
            updated_at = now()
          WHERE id = v_rec.jugador_id;
        END LOOP;
        RETURN v_count;
      END;
      $$;
    `);

    // Seed jugadores: 2 enlazados, 1 sin enlace (resuelto por nombre), 1 cedido multiclub
    await db.exec(`
      INSERT INTO public.riviera_jugadores (id, organizador_id, nombre, email, legacy_liga_jugador_id, rating, rating_partidos, rating_fiabilidad)
      VALUES
        ('${RJ_1}', '${ORG}', 'Ana Uno', 'ana@club.mx', '${LJ_1}', 3.05, 1, 0.24),
        ('${RJ_2}', '${ORG}', 'Beto Dos', 'beto@club.mx', '${LJ_2}', 3.05, 1, 0.24),
        ('${RJ_3}', '${ORG}', 'Carlos Tres', 'carlos@club.mx', NULL, 2.95, 1, 0.24),
        ('${RJ_4_ORIGIN}', '${ORIGIN_ORG}', 'Diana Origen', 'diana@club.mx', NULL, 2.95, 1, 0.24),
        ('${RJ_4_LOCAL}', '${ORG}', 'Diana Origen', 'diana@club.mx', '${LJ_4}', 3.00, 0, 0.20);

      INSERT INTO public.organizer_player_access (jugador_id, grantee_organizer_id, local_jugador_id, is_active)
      VALUES ('${RJ_4_ORIGIN}', '${ORG}', '${RJ_4_LOCAL}', true);

      -- Partido de Americano histórico previo en 2026-10-15 (después de P_FLEX_OLD 2026-10-01)
      INSERT INTO public.rating_historial (jugador_id, fecha, rating_antes, rating_despues, delta, modo_juego, descripcion, partido_ref)
      VALUES
        ('${RJ_1}', '2026-10-15T20:00:00Z', 3.00, 3.05, 0.05, 'americano', 'Americano Mid', 'americano:m1'),
        ('${RJ_2}', '2026-10-15T20:00:00Z', 3.00, 3.05, 0.05, 'americano', 'Americano Mid', 'americano:m1'),
        ('${RJ_3}', '2026-10-15T20:00:00Z', 3.00, 2.95, -0.05, 'americano', 'Americano Mid', 'americano:m1'),
        ('${RJ_4_ORIGIN}', '2026-10-15T20:00:00Z', 3.00, 2.95, -0.05, 'americano', 'Americano Mid', 'americano:m1');

      INSERT INTO public.ligas (id, organizador_id, nombre, modalidad) VALUES
        ('${LIGA_FLEX}', '${ORG}', 'Riviera League Flex', 'flex_league'),
        ('${LIGA_FIJAS}', '${ORG}', 'Liga Parejas Fijas', 'parejas_fijas'),
        ('${LIGA_ROTATIVA}', '${ORG}', 'Liga Rotativa', 'individual_rotativo'),
        ('${LIGA_PLAYOFFS}', '${ORG}', 'Liga Playoffs', 'parejas_fijas_playoffs');

      INSERT INTO public.liga_jugadores (id, liga_id, organizador_id, nombre, email) VALUES
        ('${LJ_1}', '${LIGA_FLEX}', '${ORG}', 'Ana Uno', 'ana@club.mx'),
        ('${LJ_2}', '${LIGA_FLEX}', '${ORG}', 'Beto Dos', 'beto@club.mx'),
        ('${LJ_3}', '${LIGA_FLEX}', '${ORG}', 'Carlos Tres', 'carlos@club.mx'),
        ('${LJ_4}', '${LIGA_FLEX}', '${ORG}', 'Diana Origen', 'diana@club.mx');

      INSERT INTO public.liga_jornadas (id, liga_id, numero, fecha, estado) VALUES
        ('${J_FLEX_OLD}', '${LIGA_FLEX}', 1, '2026-10-01', 'completed'),
        ('${J_FIJAS}', '${LIGA_FIJAS}', 1, '2026-11-01', 'completed'),
        ('${J_ROTATIVA}', '${LIGA_ROTATIVA}', 1, '2026-11-05', 'completed'),
        ('${J_PLAYOFFS}', '${LIGA_PLAYOFFS}', 1, '2026-11-10', 'completed');

      INSERT INTO public.liga_jornada_parejas (id, jornada_id, jugador1_id, jugador2_id) VALUES
        ('${PAIR_A}', '${J_FLEX_OLD}', '${LJ_1}', '${LJ_2}'),
        ('${PAIR_B}', '${J_FLEX_OLD}', '${LJ_3}', '${LJ_4}');

      INSERT INTO public.liga_partidos (id, jornada_id, liga_id, pareja1_id, pareja2_id, ronda, cancha, hora_inicio, estado, score_pareja1, score_pareja2, set_scores) VALUES
        ('${P_FLEX_OLD}', '${J_FLEX_OLD}', '${LIGA_FLEX}', '${PAIR_A}', '${PAIR_B}', 1, 1, '19:00', 'completed', 6, 3, NULL),
        ('${P_FIJAS}', '${J_FIJAS}', '${LIGA_FIJAS}', '${PAIR_A}', '${PAIR_B}', 1, 1, '19:00', 'completed', 13, 8, '[[6,3],[7,5]]'::jsonb),
        ('${P_ROTATIVA}', '${J_ROTATIVA}', '${LIGA_ROTATIVA}', '${PAIR_A}', '${PAIR_B}', 1, 1, '19:00', 'completed', 6, 4, NULL),
        ('${P_PLAYOFFS_OK}', '${J_PLAYOFFS}', '${LIGA_PLAYOFFS}', '${PAIR_A}', '${PAIR_B}', 1, 1, '19:00', 'completed', 2, 1, '{"format":"bo3_stb","sets":[[6,4],[3,6],[10,7]]}'::jsonb),
        ('${P_PLAYOFFS_WO}', '${J_PLAYOFFS}', '${LIGA_PLAYOFFS}', '${PAIR_A}', '${PAIR_B}', 2, 1, '19:30', 'completed', 2, 0, '{"format":"bo3_stb","sets":[[6,0],[6,0]],"wo":true}'::jsonb);
    `);

    const sql0178 = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/0178_liga_all_modalities_rating_and_backfill.sql"
      ),
      "utf8"
    );
    for (const stmt of splitSql(sql0178)) {
      await db.exec(stmt);
    }
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it("backfill retroactivo procesa todas las modalidades en orden cronológico, excluye WO y es 100% idempotente", async () => {
    const histRes = await db.query<{
      partido_ref: string;
      modo_juego: string;
      cnt: string;
    }>(`
      SELECT partido_ref, modo_juego, COUNT(*)::text AS cnt
      FROM public.rating_historial
      GROUP BY partido_ref, modo_juego
      ORDER BY MIN(fecha) ASC, partido_ref ASC
    `);

    expect(histRes.rows).toEqual([
      { partido_ref: `liga:${P_FLEX_OLD}`, modo_juego: "flex_league", cnt: "4" },
      { partido_ref: "americano:m1", modo_juego: "americano", cnt: "4" },
      { partido_ref: `liga:${P_FIJAS}`, modo_juego: "liga", cnt: "4" },
      { partido_ref: `liga:${P_ROTATIVA}`, modo_juego: "liga", cnt: "4" },
      { partido_ref: `liga:${P_PLAYOFFS_OK}`, modo_juego: "liga", cnt: "4" },
    ]);

    // Walkover NO debe generar historial
    const woRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.rating_historial WHERE partido_ref = $1`,
      [`liga:${P_PLAYOFFS_WO}`]
    );
    expect(Number(woRes.rows[0]?.cnt)).toBe(0);

    // Jugador 3 (sin legacy link previo) y Jugador 4 origen (cedido multiclub) recibieron los 5 partidos (4 ligas + 1 americano)
    const jRes = await db.query<{
      id: string;
      rating: string;
      rating_partidos: number;
      rating_fiabilidad: string;
    }>(
      `SELECT id, rating::text, rating_partidos, rating_fiabilidad::text
       FROM public.riviera_jugadores
       WHERE id IN ('${RJ_1}', '${RJ_2}', '${RJ_3}', '${RJ_4_ORIGIN}', '${RJ_4_LOCAL}')
       ORDER BY id ASC`
    );
    const byId = Object.fromEntries(jRes.rows.map((r) => [r.id, r]));
    expect(byId[RJ_1].rating_partidos).toBe(5);
    expect(byId[RJ_3].rating_partidos).toBe(5);
    expect(byId[RJ_4_ORIGIN].rating_partidos).toBe(5);
    expect(byId[RJ_4_LOCAL].rating_partidos).toBe(0);
    // 0.2 + 5 * 0.04 = 0.40
    expect(Number(byId[RJ_1].rating_fiabilidad)).toBeCloseTo(0.4, 2);
    expect(Number(byId[RJ_1].rating)).toBeGreaterThan(3.05);
    expect(Number(byId[RJ_4_ORIGIN].rating)).toBeLessThan(2.95);

    // Cronología real: P_FLEX_OLD fue el primer evento antes de americano:m1
    const firstHistory = await db.query<{
      partido_ref: string;
      rating_antes: string;
      rating_despues: string;
    }>(
      `SELECT partido_ref, rating_antes::text, rating_despues::text
       FROM public.rating_historial
       WHERE jugador_id = '${RJ_1}'
       ORDER BY fecha ASC`
    );
    expect(firstHistory.rows[0].partido_ref).toBe(`liga:${P_FLEX_OLD}`);
    expect(Number(firstHistory.rows[0].rating_antes)).toBeCloseTo(3.0, 2);
    expect(firstHistory.rows[1].partido_ref).toBe("americano:m1");
    expect(Number(firstHistory.rows[1].rating_antes)).toBeCloseTo(
      Number(firstHistory.rows[0].rating_despues),
      2
    );

    // Segunda ejecución de backfill es 100% no-op
    const secondRun = await db.query<{
      res: {
        ok: boolean;
        applied: number;
        reverted: number;
        replayed_events: number;
        replayed_players: number;
      };
    }>(
      `SELECT public.backfill_liga_ratings_chronological() AS res`
    );
    expect(secondRun.rows[0].res).toEqual({
      ok: true,
      applied: 0,
      reverted: 0,
      replayed_events: 0,
      replayed_players: 0,
    });
  });

  it("trigger en liga_partidos aplica, corrige sin duplicar y revierte al pasar a in_progress o WO", async () => {
    const beforeP1 = await db.query<{ rating: string; rating_partidos: number }>(
      `SELECT rating::text, rating_partidos FROM public.riviera_jugadores WHERE id = '${RJ_1}'`
    );
    const startRating = Number(beforeP1.rows[0].rating);
    const startPartidos = beforeP1.rows[0].rating_partidos;

    // 1) Insert pendiente -> no mueve rating
    await db.exec(`
      INSERT INTO public.liga_partidos (id, jornada_id, liga_id, pareja1_id, pareja2_id, ronda, cancha, estado)
      VALUES ('${P_FLEX_LIVE}', '${J_FLEX_OLD}', '${LIGA_FLEX}', '${PAIR_A}', '${PAIR_B}', 2, 1, 'in_progress')
    `);
    let countLive = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.rating_historial WHERE partido_ref = 'liga:${P_FLEX_LIVE}'`
    );
    expect(Number(countLive.rows[0].cnt)).toBe(0);

    // 2) Captura marcador completed (gana pareja B) -> aplica automáticamente
    await db.exec(`
      UPDATE public.liga_partidos
      SET estado = 'completed', score_pareja1 = 2, score_pareja2 = 6
      WHERE id = '${P_FLEX_LIVE}'
    `);
    countLive = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.rating_historial WHERE partido_ref = 'liga:${P_FLEX_LIVE}'`
    );
    expect(Number(countLive.rows[0].cnt)).toBe(4);
    const afterLoss = await db.query<{ rating: string; rating_partidos: number }>(
      `SELECT rating::text, rating_partidos FROM public.riviera_jugadores WHERE id = '${RJ_1}'`
    );
    expect(afterLoss.rows[0].rating_partidos).toBe(startPartidos + 1);
    expect(Number(afterLoss.rows[0].rating)).toBeLessThan(startRating);

    // 3) Corrección de marcador (ahora gana pareja A) -> reconcilia exactamente sin duplicar
    await db.exec(`
      UPDATE public.liga_partidos
      SET score_pareja1 = 6, score_pareja2 = 2
      WHERE id = '${P_FLEX_LIVE}'
    `);
    countLive = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.rating_historial WHERE partido_ref = 'liga:${P_FLEX_LIVE}'`
    );
    expect(Number(countLive.rows[0].cnt)).toBe(4);
    const afterWin = await db.query<{ rating: string; rating_partidos: number }>(
      `SELECT rating::text, rating_partidos FROM public.riviera_jugadores WHERE id = '${RJ_1}'`
    );
    expect(afterWin.rows[0].rating_partidos).toBe(startPartidos + 1);
    expect(Number(afterWin.rows[0].rating)).toBeGreaterThan(startRating);

    // 4) Pasar a walkover -> revierte completamente
    await db.exec(`
      UPDATE public.liga_partidos
      SET set_scores = '{"wo": true}'::jsonb
      WHERE id = '${P_FLEX_LIVE}'
    `);
    countLive = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.rating_historial WHERE partido_ref = 'liga:${P_FLEX_LIVE}'`
    );
    expect(Number(countLive.rows[0].cnt)).toBe(0);
    const afterRevert = await db.query<{ rating: string; rating_partidos: number }>(
      `SELECT rating::text, rating_partidos FROM public.riviera_jugadores WHERE id = '${RJ_1}'`
    );
    expect(afterRevert.rows[0].rating_partidos).toBe(startPartidos);
    expect(Number(afterRevert.rows[0].rating)).toBeCloseTo(startRating, 2);
  });
});
