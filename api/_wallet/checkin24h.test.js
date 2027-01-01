const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const { locate, venue } = require("./geo");

const migration = (n) =>
  fs.readFileSync(
    "supabase/migrations/" +
      fs.readdirSync("supabase/migrations").find((x) => x.startsWith(n + "_")),
    "utf8",
  );

test("Ventana de 24 h por jugador y club en QR y GPS", async (t) => {
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-24242424",
    session = "e".repeat(64);
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  await db.exec(
    "create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)",
  );
  for (const n of ["0190", "0191", "0193", "0194", "0195"])
    await db.exec(migration(n));
  await db.exec(
    "create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$",
  );
  await db.exec(migration("0196"));
  await db.exec(`alter table riviera_jugadores add created_at timestamptz default now(),add legacy_player_id uuid,add legacy_liga_jugador_id uuid;
    alter table jugador_stats add total_partidos int default 21,add racha_actual int;`);
  for (const n of ["0197", "0202", "0205", "0206", "0209"]) await db.exec(migration(n));
  const sql = async (q, ...a) =>
    (await db.query("select " + q + " v", a)).rows[0].v;
  await db.exec(`update membership_pilot_control set enabled=true;
update riviera_jugadores set organizador_id='${p}',foto_url='https://pilot.example.org/jugadores-avatars/${p}/${p}.jpg';
insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,selected_at,session_hash,session_until)
select official_player_key,'${p}',riviera_id,now(),now(),'${session}',now()+interval '1 hour' from riviera_official_player_identity`);
  const id = await sql("(select id from wallet_credentials)"),
    [x, y, z] = (await db.query("select id from users limit 3")).rows.map(
      (c) => c.id,
    );
  const network = (actor, op, input = {}) =>
    sql("wallet_network($1,$2,$3)", actor, op, input);
  await network(p, "settings", { enabled: true, minutes: 1440 });
  for (const club of [x, y, z]) {
    await network(p, "grant", { club, enabled: club !== z });
    await network(
      p,
      "venue",
      venue({
        club,
        venue: {
          name: "Sede",
          address: "Calle 1",
          lat: 19,
          lng: -99,
          radius: 100,
          gps: true,
          qr: true,
        },
      }),
    );
  }
  assert.equal((await network(x, "club")).minutes, 1440);
  const place = (time_zone) => venue({ club: x, venue: {
    name: "Sede", address: "Calle 1", lat: 19, lng: -99, radius: 100, gps: true, qr: true, time_zone,
  } });
  await assert.rejects(network(p, "venue", place("Mars/Olympus")), /invalid timezone/);
  await network(p, "venue", place("America/Cancun"));
  assert.throws(() => place("America/Cancun; drop"), /invalid_request/);

  process.env.WALLET_NETWORK_ENABLED = "true";
  process.env.WALLET_SECRET_BASE64 = randomBytes(32).toString("base64");
  const adapter = {
    rpc: async (n, a) => ({
      data: await sql(
        n === "wallet_geo_nearby"
          ? "wallet_geo_nearby($1,$2,$3)"
          : "wallet_geo($1,$2,$3,$4,$5)",
        ...Object.values(a),
      ),
    }),
  };
  const gps = async (club) => {
    const fix = { lat: 19, lng: -99, accuracy: 5, at: Date.now() };
    const options = await locate(adapter, session, {
      rivieraId: rid,
      operation: "nearby",
      fix,
    });
    return locate(adapter, session, {
      rivieraId: rid,
      operation: "checkin",
      fix,
      club,
      visit: options.visit,
      proof: options.clubs.find((c) => c.id === club).proof,
    });
  };
  const qr = (club, visit = randomUUID()) =>
    network(club, "confirm", {
      visit,
      digest: randomBytes(32).toString("hex"),
      binding: session,
      deadline: Date.now() + 90000,
      confirmed: true,
      method: "camera",
      credential: id,
    });
  const age = (expr) =>
    db.exec(`update wallet_visits set visited_at=now()-interval '${expr}'`);
  const visits = () => sql("(select count(*)::int from wallet_visits)");

  const first = randomUUID();
  assert.ok((await qr(x, first)).id);
  assert.equal((await qr(x, first)).repeated, true);
  assert.equal(await visits(), 1);
  const cross = await qr(y);
  assert.equal(cross.error, "duplicate");
  assert.equal(cross.scope, "network");
  assert.ok(Date.parse(cross.nextAt) - Date.parse(cross.serverAt) <= 60000);

  await age("2 minutes");
  assert.ok((await qr(y)).id, "otro club acepta una visita consecutiva");

  await age("23 hours 59 minutes");
  const blocked = await qr(x);
  assert.equal(blocked.error, "duplicate");
  assert.equal(blocked.scope, "club");
  assert.equal(blocked.zone, "America/Cancun");
  const wait = Date.parse(blocked.nextAt) - Date.parse(blocked.serverAt);
  assert.ok(wait > 0 && wait <= 60000, "nextAt sale del intervalo configurado: " + wait);
  await assert.rejects(gps(x), (e) =>
    e.status === 409 && e.message === "duplicate" && e.retry.scope === "club" &&
    e.retry.zone === "America/Cancun" && Date.parse(e.retry.nextAt) > Date.parse(e.retry.serverAt));
  assert.equal(await visits(), 2);

  await age("24 hours 1 minute");
  const accepted = await gps(x);
  assert.equal(await visits(), 3);
  // Las dos visitas previas pueden pertenecer al mes anterior en CDMX.
  const sameMonth = await sql(`(select
    date_trunc('month', min(visited_at) at time zone 'America/Mexico_City') =
    date_trunc('month', max(visited_at) at time zone 'America/Mexico_City')
    from wallet_visits)`);
  assert.equal(accepted.remaining, sameMonth ? 7 : 9);
  assert.equal((await qr(x)).error, "duplicate");
  await age("24 hours 1 minute");
  assert.ok((await qr(x)).id);
  assert.equal(await visits(), 4);

  assert.equal((await qr(z)).error, "forbidden");
  assert.ok(!(await locate(adapter, session, {
    rivieraId: rid,
    operation: "nearby",
    fix: { lat: 19, lng: -99, accuracy: 5, at: Date.now() },
  })).clubs.some((c) => c.id === z));
  assert.equal(await visits(), 4);

  await db.exec(fs.readFileSync("supabase/rollback-0209-wallet-retry.sql", "utf8"));
  const restored = await qr(x);
  assert.equal(restored.error, "duplicate");
  assert.equal(restored.nextAt, undefined);
  assert.equal(await sql("(select count(*)::int from information_schema.columns where table_name='wallet_venues' and column_name='time_zone')"), 0);
  await db.exec(migration("0209"));
  assert.equal((await qr(x)).scope, "club");
});
