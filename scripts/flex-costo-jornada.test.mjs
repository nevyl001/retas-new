// node --test scripts/flex-costo-jornada.test.mjs — PostgreSQL local en memoria
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

function sql(file) {
  return readFileSync(new URL("../supabase/migrations/" + file, import.meta.url), "utf8");
}

function definition(file, name) {
  const src = sql(file);
  const start = src.indexOf("CREATE OR REPLACE FUNCTION public." + name + "(");
  assert.ok(start >= 0);
  return src.slice(start, src.indexOf("\n$$;", start) + 4);
}

test("costo opcional por jornada, sin alterar las demás ni la programación anterior", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('test.actor')::uuid $$;
      CREATE FUNCTION is_master_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE FUNCTION is_restricted_sub_account(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE TABLE ligas(id uuid PRIMARY KEY, organizador_id uuid, modalidad text, estado text);
      CREATE TABLE liga_jornadas(id uuid PRIMARY KEY, liga_id uuid, estado text, fecha date);
      CREATE TABLE liga_jornada_flex(jornada_id uuid PRIMARY KEY, liga_id uuid, hora_inicio time, hora_fin time,
        canchas int, rondas int, duracion_ronda_min int, descanso_min int, updated_at timestamptz);
      SELECT set_config('test.actor',md5('org'),false);
      INSERT INTO ligas VALUES(md5('liga')::uuid,auth.uid(),'flex_league','in_progress');
      INSERT INTO liga_jornadas SELECT md5('j'||n)::uuid,id,'upcoming',NULL FROM ligas,generate_series(8,9) n;
      INSERT INTO liga_jornada_flex(jornada_id,liga_id) SELECT id,liga_id FROM liga_jornadas;
    `);
    await db.exec(definition("0137_liga_flex_league.sql", "flex_league_can_write"));
    await db.exec(definition("0140_liga_flex_cierre_oficial.sql", "flex_programar_jornada"));
    await db.exec(sql("0230_flex_costo_jornada.sql"));
    const costs = async () => (await db.query(`SELECT costo_mxn::float AS price FROM liga_jornada_flex
      ORDER BY jornada_id=md5('j8')::uuid DESC`)).rows.map((r) => r.price);
    const save = async (amount) => (await db.query(`
      SELECT flex_programar_jornada_con_costo(md5('j8')::uuid,'2027-01-02','08:00','10:00',3,5,20,3,$1) AS result
    `, [amount])).rows[0].result.ok;
    assert.deepEqual(await costs(), [null, null]);
    await db.exec("SET ROLE anon");
    await assert.rejects(save(200), /permission denied/);
    await db.exec("SET ROLE authenticated; SELECT set_config('test.actor',md5('otro'),false)");
    assert.equal(await save(200), false);
    await db.exec("SELECT set_config('test.actor',md5('org'),false)");
    for (const bad of [-5, 1.123, 100000000]) assert.equal(await save(bad), false);
    await db.exec("RESET ROLE");
    assert.deepEqual((await db.query("SELECT fecha FROM liga_jornadas")).rows, [{ fecha: null }, { fecha: null }]);
    await db.exec("SET ROLE authenticated");
    assert.equal(await save(250.5), true);
    await db.exec("RESET ROLE");
    await db.exec(sql("0230_flex_costo_jornada.sql"));
    assert.deepEqual(await costs(), [250.5, null]);
    await db.exec("SET ROLE authenticated");
    await db.query("SELECT flex_programar_jornada(md5('j8')::uuid,'2027-01-02','09:00','11:00',3,5,20,3)");
    await db.exec("RESET ROLE");
    assert.deepEqual(await costs(), [250.5, null]);
    await db.exec("SET ROLE authenticated");
    assert.equal(await save(0), true);
    await db.exec("RESET ROLE");
    assert.deepEqual(await costs(), [0, null]);
    await db.exec("SET ROLE authenticated");
    assert.equal(await save(null), true);
    await db.exec("RESET ROLE");
    assert.deepEqual(await costs(), [null, null]);
    await db.exec("UPDATE liga_jornadas SET estado='completed'");
    assert.equal(await save(200), false);
    assert.deepEqual(await costs(), [null, null]);
  } finally {
    await db.close();
  }
});
