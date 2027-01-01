const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const { locate, venue } = require("./geo");
test("GPS y QR · perímetro, permisos, confirmación, concurrencia y cupo único", async (t) => {
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-12345678",
    session = "b".repeat(64);
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  await db.exec(
    "create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)",
  );
  for (const n of ["0190", "0191", "0193", "0194", "0195"])
    await db.exec(
      fs.readFileSync(
        "supabase/migrations/" +
          fs
            .readdirSync("supabase/migrations")
            .find((x) => x.startsWith(n + "_")),
        "utf8",
      ),
    );
  await db.exec(
    "create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$",
  );
  await db.exec(
    fs.readFileSync("supabase/migrations/0196_wallet_network_sync.sql", "utf8"),
  );
  await db.exec(`alter table riviera_jugadores add created_at timestamptz default now(),add legacy_player_id uuid,add legacy_liga_jugador_id uuid;
    alter table jugador_stats add total_partidos int default 21,add racha_actual int;`);
  for (const file of [
    "0197_memberships29",
    "0202_wallet_compact",
    "0205_wallet_geo_diagnostics",
    "0206_wallet_reception",
    "0209_wallet_retry",
    "0210_club_validation",
  ]) {
    const migration=fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8");
    if(file.startsWith("0205")||file.startsWith("0206")){
      const fn=file.startsWith("0205")?"wallet_geo_nearby(text,text,jsonb)":"wallet_reception_pass(text)";
      await db.exec(migration.replace(/commit;\s*$/i,"rollback;"));
      assert.equal((await db.query("select to_regprocedure($1) as fn",[fn])).rows[0].fn,null);
    }
    await db.exec(migration);
  }
  const sql = async (q, ...a) =>
    (await db.query("select " + q + " v", a)).rows[0].v;
  await db.exec(`update membership_pilot_control set enabled=true;
update riviera_jugadores set organizador_id='${p}',foto_url='https://pilot.example.org/jugadores-avatars/${p}/${p}.jpg';
insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,selected_at,session_hash,session_until)
select official_player_key,'${p}',riviera_id,now(),now(),'${session}',now()+interval '1 hour' from riviera_official_player_identity`);
  assert.equal(await sql("wallet_renew($1,$2)",session,rid),true);
  assert.equal(await sql("(select session_until>now()+interval '29 days' from wallet_credentials)"),true);
  assert.equal(await sql("wallet_renew($1,$2)","bad",rid),false);
  await db.exec("begin;update wallet_credentials set session_until=now()");
  assert.equal(await sql("wallet_renew($1,$2)",session,rid),false);
  await db.exec("rollback");
  const id = await sql("(select id from wallet_credentials)"),
    [x, y, z] = (await db.query("select id from users limit 3")).rows.map(
      (c) => c.id,
    );
  const network = (actor, op, input = {}) =>
    sql("wallet_network($1,$2,$3)", actor, op, input);
  await network(p, "settings", { enabled: true, minutes: 60 });
  const config = (club, v = {}) =>
    venue({
      club,
      venue: {
        name: "Norte",
        address: "Calle 1",
        lat: 19,
        lng: -99,
        radius: 100,
        gps: true,
        qr: true,
        ...v,
      },
    });
  await assert.rejects(network(x, "venue", config(x)));
  for (const club of [x, y, z]) {
    await network(p, "grant", { club, enabled: club !== z });
    await network(p, "venue", config(club));
  }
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
  const fix = { lat: 19, lng: -99, accuracy: 5, at: Date.now() };
  const near = (f = {}, key = session) =>
    locate(adapter, key, {
      rivieraId: rid,
      operation: "nearby",
      fix: { ...fix, ...f },
    });
  for (const f of [
    { lat: NaN },
    { lng: 181 },
    { at: Date.now() - 31000 },
    { accuracy: 51 },
    { accuracy: 0 },
    { lat: 19.002 },
    { lat: 19.00088 },
  ])
    await assert.rejects(near(f));
  await assert.rejects(near({}, "c".repeat(64)));
  await network(p, "venue", config(z, { name: "No autorizado", lat: 19.002 }));
  await assert.rejects(near({ lat: 19.002 }), (e) => {
    assert.equal(e.status, 403);
    assert.deepEqual(e.nearest, {
      name: "Norte",
      distance: 222.4,
      radius: 100,
      reason: "distance",
    });
    return true;
  });
  await assert.rejects(
    near({ lat: 19.00088 }),
    (e) => e.nearest.reason === "precision",
  );
  await assert.rejects(
    near({ lat: 19.002 }, "c".repeat(64)),
    (e) => !e.nearest,
  );
  assert.equal(await sql("(select count(*)::int from wallet_visits)"), 0);
  await network(p, "venue", config(x, { max_accuracy: 85, min_minutes: 45 }));
  assert.equal((await network(x, "club")).minutes, 1440);
  assert.equal((await near({ accuracy: 80 })).clubs.length, 1);
  await assert.rejects(near({ accuracy: 80, lat: 19.0004 }));
  assert.throws(() => config(x, { max_accuracy: 101 }));
  await network(p, "venue", config(x, { max_accuracy: 50, min_minutes: null }));
  const options = await near();
  assert.equal(options.clubs[0].distance, 0);
  assert.equal(options.clubs[0].radius, 100);
  assert.equal(options.clubs.length, 2);
  assert(!JSON.stringify(options).includes("lat"));
  const confirm = (club = x, mods = {}) =>
    locate(adapter, session, {
      rivieraId: rid,
      operation: "checkin",
      fix,
      club,
      visit: options.visit,
      proof: options.clubs.find((c) => c.id === x).proof,
      ...mods,
    });
  await assert.rejects(confirm(y));
  await assert.rejects(confirm(x, { fix: { ...fix, lat: 19.0001 } }));
  await network(p, "venue", config(x, { gps: false }));
  await assert.rejects(confirm());
  await network(p, "venue", config(x));
  const qr = () =>
    network(x, "confirm", {
      visit: randomUUID(),
      digest: randomBytes(32).toString("hex"),
      binding: session,
      deadline: Date.now() + 90000,
      confirmed: true,
      method: "camera",
      credential: id,
    });
  await db.query(
    "insert into wallet_passes(credential,provider,next_sync) values($1,'apple',null)",
    [id],
  );
  const digest = "c".repeat(64);
  await db.query("update wallet_passes set fingerprint=$1", [
    "v5:photo:card:" + digest,
  ]);
  assert.equal(await sql("wallet_reception_pass($1)", digest), null);
  await db.exec("update wallet_passes set issued_at=now()");
  assert.equal((await sql("wallet_reception_pass($1)", digest)).credential, id);
  assert.equal((await sql("wallet_compact($1)", id)).card.rank, 12);
  assert.ok((await sql("wallet_compact($1)", id)).card.photo);
  const reviewSql = fs.readFileSync("supabase/migrations/0210_club_validation.sql","utf8");
  const undoReview = fs.readFileSync("supabase/rollback-0210-club-validation.sql","utf8");
  await db.exec(reviewSql);
  await db.exec(undoReview);
  await db.exec(reviewSql);
  const desk = actor => sql("wallet_activity($1,'club',null,'{}')",actor);
  const card = async () => (await sql("wallet_compact($1)",id)).state;
  const fresh = async () => {
    const request = await near();
    return confirm(x,{visit:request.visit,proof:request.clubs.find(c=>c.id===x).proof});
  };
  assert.equal((await fresh()).pending,true);
  const first = (await desk(x)).pending[0];
  assert.equal((await card()).arrivals.length,1);
  assert.equal((await desk(y)).pending,null);
  assert.equal((await card()).remaining,10);
  const approve = (actor, visit) => network(actor,"approve",{visit});
  assert.ok((await approve(y,first.id)).error);
  assert.equal((await fresh()).expires,first.expires);
  await db.exec("update wallet_arrivals set requested_at=clock_timestamp()-interval '30 minutes'");
  assert.equal((await approve(x,first.id)).error,"expired");
  assert.equal((await card()).remaining,10);
  await fresh();
  const second = (await desk(x)).pending[0];
  const approvals = await Promise.all([approve(x,second.id),approve(x,second.id)]);
  assert.equal(approvals.filter(r=>r.id && !r.repeated).length,1);
  assert.equal((await card()).remaining,9);
  assert.equal((await card()).validations[0].id,second.id);
  assert.equal((await desk(x)).pending,null);
  assert.equal((await qr()).error,"duplicate");
  assert.equal(await sql("wallet_clear_notices($1,$2,$3)",session,rid,second.id),true);
  assert.equal((await card()).validations,null);
  assert.equal((await desk(x)).total,1);
  // Exercise the new rule on both channels without changing historical fixtures.
  await db.exec("begin");
  for (const file of ["0211_club_inbox","0212_club_promotions","0213_club_visitors","0214_club_invitation_history","0215_club_day"]) {
    const migration = fs.readFileSync("supabase/migrations/" + file + ".sql","utf8");
    await db.exec(migration.replace(/^begin;/i,"").replace(/commit;\s*$/i,""));
  }
  const dailyCutoff = (await desk(x)).rows[0].next_at;
  assert.equal(Date.parse((await qr()).nextAt), Date.parse(dailyCutoff));
  await assert.rejects(fresh(), e => Date.parse(e.retry.nextAt) === Date.parse(dailyCutoff));
  await db.exec(`update wallet_visits set visited_at=(((now() at time zone 'America/Mexico_City' - interval '1 minute')::date - 1)
    + time '15:39') at time zone 'America/Mexico_City'`);
  assert.ok((await fresh()).pending);
  assert.ok((await approve(x, (await desk(x)).pending[0].id)).id);
  assert.equal((await qr()).error,"duplicate");
  await db.exec("rollback");
  const seedVisits = n => db.exec(`insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method,plan)
    select gen_random_uuid(),credential,player_key,profile_id,riviera_id,'${z}','${z}','gps',plan
    from (select * from wallet_visits limit 1) v cross join generate_series(1,${n})`);
  await seedVisits(8);
  await db.exec("update wallet_arrivals set requested_at=clock_timestamp()-interval '31 minutes'");
  // Keep the quota fixture in this month even on the first day.
  await db.exec("update wallet_visits set club='"+z+"',visited_at=clock_timestamp() where club='"+x+"'");
  await fresh();
  const other = await near();
  await confirm(y,{visit:other.visit,proof:other.clubs.find(c=>c.id===y).proof});
  const both = await Promise.all([approve(x,(await desk(x)).pending[0].id),approve(y,(await desk(y)).pending[0].id)]);
  assert.equal(both.filter(r=>r.id).length,1);
  assert.equal(both.filter(r=>r.error==="quota").length,1);
  assert.equal((await card()).remaining,0);
  await seedVisits(3);
  assert.equal((await card()).validations.length,10);
  assert.equal((await desk(z)),null);
  await db.exec("truncate wallet_visits,wallet_arrivals,wallet_network_signal;update wallet_passes set next_sync=null");
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select * from wallet_arrivals"),/permission denied/);
  await db.exec("reset role");
  await db.exec("begin;update riviera_jugadores set foto_url=null");
  assert.equal((await sql("wallet_compact($1)", id)).card.photo, null);
  assert.equal((await qr()).error, "inactive");
  assert.equal((await confirm()).pending, true);
  assert.ok((await approve(x,(await desk(x)).pending[0].id)).id);
  await db.exec("rollback;begin");
  const input = {
    visit: randomUUID(),
    digest,
    binding: session,
    deadline: Date.now() + 45000,
    confirmed: true,
    native: true,
    method: "camera",
    credential: id,
  };
  assert.equal((await network(x, "confirm", input)).id, input.visit);
  assert.equal((await network(x, "confirm", input)).repeated, true);
  const another = actor => network(actor,"confirm",{...input,visit:randomUUID(),digest:randomBytes(32).toString("hex")});
  assert.ok((await another(y)).id);
  await network(p,"grant",{club:z,enabled:true});
  assert.ok((await another(z)).id);
  const blocked = await another(x);
  assert.equal(blocked.error,"duplicate");
  assert.equal(Date.parse(blocked.nextAt)-new Date(await sql("(select visited_at from wallet_visits where club=$1)",x)).getTime(),86400000);
  await db.exec("update wallet_visits set visited_at=clock_timestamp()-interval '23 hours 59 minutes'");
  assert.equal((await another(x)).error,"duplicate");
  await db.exec("update wallet_visits set visited_at=clock_timestamp()-interval '24 hours'");
  assert.ok((await another(x)).id);
  assert.equal(
    (await sql("wallet_activity($1,'club',null,$2)", x, { method: "wallet" }))
      .rows[0].method,
    "wallet",
  );
  await db.exec("update wallet_credentials set revoked_at=now()");
  assert.equal(await sql("wallet_reception_pass($1)", digest), null);
  await db.exec("rollback");
  const results = await Promise.allSettled([confirm(), confirm()]);
  assert(results.some((r) => r.value?.pending));
  assert.ok((await approve(x,(await desk(x)).pending[0].id)).id);
  assert.equal((await qr()).error, "duplicate");
  assert.equal((await sql("wallet_compact($1)", id)).state.remaining, 9);
  assert.equal(
    await sql("(select next_sync is not null from wallet_passes)"),
    true,
  );
  const history = (actor) => sql("wallet_activity($1,'club',null,'{}')", actor);
  assert.equal((await history(x)).rows[0].method, "gps");
  assert.equal(
    (
      await sql("wallet_activity($1,'club',null,$2)", x, {
        plan: "ID",
        method: "gps",
      })
    ).total,
    1,
  );
  assert.equal(
    (await sql("wallet_activity($1,'club',null,$2)", x, { method: "wallet" }))
      .total,
    0,
  );
  assert.equal((await history(x)).hours[0].n, 1);
  assert.equal((await history(x)).days[0].n, 1);
  assert.equal(
    (await sql("wallet_activity($1,'master',null,$2)", p, { club: y })).total,
    0,
  );
  assert.equal((await history(y)).total, 0);
  assert.equal(await history(z), null);
  await db.exec("update wallet_visits set visited_at=now()-interval '24 hours'");
  // La misma visita no debe consumirse por ambos canales a la vez.
  const before = await sql(
    "(select revision from wallet_network_signal where club=$1)",
    x,
  );
  assert.ok(before);
  const race = await near();
  const responses = await Promise.allSettled([
    qr(),
    confirm(x, {
      visit: race.visit,
      proof: race.clubs.find((c) => c.id === x).proof,
    }),
  ]);
  assert.equal(
    responses.filter((r) => r.status === "fulfilled" && !r.value.error && !r.value.pending).length,
    1,
  );
  assert.equal((await history(x)).total, 2);
  assert.notEqual(
    await sql("(select revision from wallet_network_signal where club=$1)", x),
    before,
  );
  assert.equal(
    await sql("(select count(*)::int from wallet_network_signal)"),
    1,
  );
  const next = await near();
  await assert.rejects(
    confirm(x, {
      visit: next.visit,
      proof: next.clubs.find((c) => c.id === x).proof,
    }),
    /duplicate/,
  );
  await network(p, "venue", config(x, { qr: false }));
  assert.equal((await qr()).error, "forbidden");
  const fill = (n) =>
    db.exec(
      `insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method,plan) select gen_random_uuid(),credential,player_key,profile_id,riviera_id,club,actor,'gps',plan from (select * from wallet_visits limit 1) v cross join generate_series(1,${n})`,
    );
  // Tras probar las 24 h, las dos visitas de la prueba de cupo deben estar en el mes vigente.
  await db.exec("update wallet_visits set visited_at=clock_timestamp()");
  await fill(8);
  await assert.rejects(near(), /quota/);
  await sql("membership_admin($1,'gift',$2)", p, {
    rid,
    request: randomUUID(),
    duration: "30",
    reason: "Test",
  });
  assert.equal((await near()).remaining, 20);
  const blackCard = await sql("wallet_compact($1)", id);
  assert.equal(blackCard.card.rank, 12);
  assert.equal(blackCard.state.quota, 30);
  await fill(20);
  await assert.rejects(near(), /quota/);
  assert.equal((await history(x)).total, 30);
  for (const role of ["authenticated", "anon"]) {
    await db.exec("set role " + role);
    await assert.rejects(sql("wallet_compact($1)", id), /permission denied/);
    await assert.rejects(
      sql("wallet_geo_nearby($1,$2,$3)", session, rid, fix),
      /permission denied/,
    );
    await assert.rejects(
      sql("wallet_reception_pass($1)", session),
      /permission denied/,
    );
    await db.exec("reset role");
  }
  await db.exec("set role authenticated");
  await assert.rejects(
    db.query("select * from wallet_venues"),
    /permission denied/,
  );
});
