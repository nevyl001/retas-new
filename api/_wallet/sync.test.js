const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const { sharedSearch, geocode } = require("./geocode");

test("0196 · señal privada por club, anulación, revocación, caché global y reversión", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const a = randomUUID(),
    b = randomUUID(),
    master = randomUUID();
  await require("./fixture.cjs")(db, master, "RIV-12345678");
  await db.exec(`create schema auth;
    create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
    update wallet_network_settings set enabled=true,interval_minutes=60;
    insert into organizador_game_modes(organizador_id,wallet_checkin) values('${a}',true),('${b}',true);
    create publication supabase_realtime;`);
  await db.exec(
    fs.readFileSync("supabase/migrations/0196_wallet_network_sync.sql", "utf8"),
  );
  const rpc = async (_, args) => ({
    data: (
      await db.query(
        "select wallet_geocode_slot($1,$2,$3) v",
        [args.p_key, args.p_lease, JSON.stringify(args.p_result) || null].map(
          (x) => (x === "null" ? null : x),
        ),
      )
    ).rows[0].v,
  });
  let hits = 0;
  const search = sharedSearch({ rpc }, async () => {
    hits++;
    return { ok: true, json: () => [] };
  });
  const run = (name) => geocode({ name }, search);
  await assert.rejects(run("Hack Pádel"), /geocode_no_results/);
  await assert.rejects(run("Hack Pádel"), /geocode_no_results/);
  await assert.rejects(run("Otro club"), /geocode_busy/);
  assert.equal(hits, 1);
  await db.exec(
    `insert into wallet_network_signal(club) values('${a}'),('${b}'); set role authenticated;`,
  );
  for (const [actor, count] of [
    [a, 1],
    [b, 1],
    [master, 2],
    [randomUUID(), 0],
  ]) {
    await db.exec("set test.actor='" + actor + "'");
    const rows = (await db.query("select * from wallet_network_signal")).rows;
    assert.equal(rows.length, count);
    if (count === 1) assert.equal(rows[0].club, actor);
  }
  await assert.rejects(
    db.query("select * from wallet_geocode_cache"),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select * from wallet_visits"),
    /permission denied/,
  );
  await db.exec(
    `reset role;update organizador_game_modes set wallet_checkin=false;set role authenticated;set test.actor='${a}'`,
  );
  assert.equal(
    (await db.query("select * from wallet_network_signal")).rows.length,
    0,
  );
  await db.exec("reset role");
  await db.exec(
    fs.readFileSync("supabase/rollback-0196-wallet-network-sync.sql", "utf8"),
  );
});
