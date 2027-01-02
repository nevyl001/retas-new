const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { commercial } = require("./membership");
const { context } = require("./pilot");

const actor = randomUUID();
const rid = "RIV-00000011";
const payment = {
  rid, request: randomUUID(), verified: true, mxn: 99,
  reference: "FOLIO-123", end: "2098-03-01", previous: null, order: null,
};

test("el maestro registra pagos externos sin Clip y conserva la restricción del piloto", async () => {
  Object.assign(process.env, {
    RIVIERA_MEMBERSHIPS: "true", RIVIERA_MASTER: "true", RIVIERA_CARD_PUBLIC: "true",
    RIVIERA_PAYMENTS: "false", RIVIERA_CLIP_VERIFIED: "false",
  });
  const calls = [];
  const db = { rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: { ok: true } };
  }};
  const send = (change = {}) => commercial(db, actor, {
    operation: "confirmManual", input: { ...payment, ...change },
  });
  await context.run({ enabled: true }, async () => {
    const dashboard = await commercial(db, actor, { operation: "dashboard" });
    assert.equal(dashboard.payments, false);
    assert.equal(dashboard.manualPayments, true);
    await assert.rejects(send({ verified: false }), /unverified/);
    await assert.rejects(send({ reference: "abc" }), /reference/);
    await assert.rejects(send({ end: "" }), /date/);
    await assert.rejects(send({ rid: "../bad" }));
    assert.equal(calls.length, 1);
    await send({ reference: " folio-123 ", actor: randomUUID() });
    assert.equal(calls[1].name, "membership_confirm_manual");
    assert.equal(calls[1].args.p_actor, actor);
    assert.equal(calls[1].args.p_input.reference, payment.reference);
    assert.equal(calls[1].args.p_input.actor, undefined);
    db.rpc = async () => ({ error: { code: "PGRST202" } });
    await assert.rejects(send(), /manual_missing/);
    db.rpc = async () => ({ error: { code: "23505" } });
    await assert.rejects(send(), /duplicate_reference/);
    db.rpc = async () => ({ data: null });
    await assert.rejects(send(), /manual_unconfirmed/);
  });
  process.env.RIVIERA_CARD_PUBLIC = "false";
  process.env.RIVIERA_PRODUCTION_PILOT = "true";
  await context.run({ ids: [rid] }, () => assert.rejects(send(), /manual_disabled/));
});

test("0231 · fecha inclusiva, pago pendiente, reintento y downgrade sin perder historial", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await require("./fixture.cjs")(db, actor, rid);
  await db.exec(`create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    alter table riviera_jugadores add created_at timestamptz default now(),
    add legacy_player_id uuid, add legacy_liga_jugador_id uuid;
    alter table jugador_stats add total_partidos int default 21, add racha_actual int;`);
  const dir = "supabase/migrations/";
  for (const key of ["0190","0191","0193","0194","0195","0196","0197","0202","0231","0231"]) {
    await db.exec(fs.readFileSync(dir + fs.readdirSync(dir).find(f => f.startsWith(key + "_")), "utf8"));
  }
  const sql = async (q, ...args) => (await db.query("select " + q + " as v", args)).rows[0].v;
  const admin = op => sql("membership_admin($1,$2,$3)", actor, op, JSON.stringify({ rid, request: randomUUID() }));
  const pay = (input, who = actor) => sql("membership_confirm_manual($1,$2)", who, JSON.stringify(input));
  const state = () => sql("wallet_compact((select id from wallet_credentials))->'state'");
  const rows = async () => (await db.query("select * from membership_periods order by starts")).rows;
  await sql("membership_pilot($1,'switch',null,true)",actor);
  const proof = "p".repeat(43), nonce = "x".repeat(43);
  await sql("card_otp($1,$2,$3,'perfil@example.org','5500000000',null)",rid,nonce,proof);
  await sql("membership_pilot_mail($1,$2)",rid,proof);
  await sql("card_otp($1,$2,$3,null,null,$4)",rid,nonce,proof,"b".repeat(64));
  await assert.rejects(pay(payment, randomUUID()), /forbidden/);
  await assert.rejects(pay({ ...payment, mxn: 49 }), /stale/);
  await assert.rejects(pay({ ...payment, end: "2020-01-01" }), /date/);
  await assert.rejects(pay({ ...payment, verified: false }), /unverified/);
  assert.equal((await rows()).length, 0);
  await db.exec("set role service_role");
  assert.deepEqual(await pay(payment), { ok: true });
  assert.equal((await pay(payment)).repeated, true);
  await db.exec("reset role");
  const first = await rows();
  assert.equal(first.length, 1);
  const previous = (await state()).paidEnd;
  assert.equal(new Date(previous).toISOString(), "2098-03-02T06:00:00.000Z");
  assert.equal((await state()).plan, "BLACK");
  const renewal = { ...payment, request: randomUUID(), previous, end: "2098-04-20" };
  await assert.rejects(pay(renewal), /duplicate key/);
  await assert.rejects(pay({ ...renewal, reference: "", note: "abc" }), /reference/);
  await assert.rejects(pay({ ...renewal, end: payment.end }), /date/);
  await db.exec("insert into membership_orders(player,mxn) select official_player_key,99 from wallet_credentials");
  const order = (await state()).pending;
  await assert.rejects(pay(renewal), /stale/);
  const note = "Pago verificado en recepción";
  await pay({ ...renewal, reference: "", order, note });
  const periods = await rows();
  assert.equal(periods.length, 2);
  assert.deepEqual(periods[0], first[0]);
  assert.equal(periods[1].payment, order);
  assert.deepEqual(periods[1].starts, periods[0].ends);
  assert.equal((await state()).pending, null);
  assert.equal((await admin("dashboard")).income, 198);
  const events = (await admin("timeline")).events.filter(e => e.op === "confirm");
  assert.equal(events.length, 2);
  assert.equal(events[0].details.note, note);
  assert.equal(events[0].actor, actor);
  assert.equal(events[1].details.reference, payment.reference);
  assert.equal(await sql("membership_state((select official_player_key from wallet_credentials),$1)->>'plan'", (await state()).paidEnd), "ID");
  await admin("downgrade");
  assert.equal((await state()).plan, "ID");
  assert.equal((await state()).paidEnd, null);
  assert.equal((await rows()).length, 2);
  assert.equal((await admin("timeline")).events.filter(e => e.op === "confirm").length, 2);
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    await assert.rejects(pay(payment), /permission denied/);
    await db.exec("reset role");
  }
});
