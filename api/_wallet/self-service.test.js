const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const { liveReady } = require("./pilot");

test("Apertura general exige entorno protegido y aprobación explícita de Clip", () => {
  const config = {
    VERCEL_ENV: "production",
    WALLET_MODE: "on",
    REACT_APP_RIVIERA_WALLET: "true",
    RIVIERA_CARD_PUBLIC: "true",
    RIVIERA_MASTER: "true",
    RIVIERA_MEMBERSHIPS: "true",
    WALLET_OTP_EMAIL: "true",
    RIVIERA_PILOT_MAIL_KEY: "a".repeat(64),
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_fixture",
    WALLET_ORIGIN: "https://appriviera.rivieraopen.com",
    REACT_APP_SUPABASE_URL: "https://giswxhmjgjepoobdoljb.supabase.co",
  };
  assert(liveReady(config));
  assert(!liveReady({ ...config, RIVIERA_PAYMENTS: "true" }));
  assert(
    liveReady({
      ...config,
      RIVIERA_PAYMENTS: "true",
      RIVIERA_CLIP_VERIFIED: "true",
    }),
  );
  assert(!liveReady({ ...config, WALLET_PILOT_IDS: "*" }));
});

test("0194 · correo y teléfono, OTP único, sesión, cuotas y revocación sin lista de jugadores", async (t) => {
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-76543210";
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  await db.exec(
    "create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)",
  );
  for (const key of ["0190", "0191", "0193", "0194"]) {
    const dir = "supabase/migrations/";
    await db.exec(
      fs.readFileSync(
        dir + fs.readdirSync(dir).find((f) => f.startsWith(key + "_")),
        "utf8",
      ),
    );
  }
  const sql = async (q, ...args) =>
    (await db.query("select " + q + " result", args)).rows[0].result;
  const email = "perfil@example.org",
    phone = "5500000000",
    nonce = "n".repeat(43),
    proof = "p".repeat(43),
    session = "a".repeat(64);
  const send = (e = email, ph = phone, id = rid) =>
    sql("card_otp($1,$2,$3,$4,$5,null)", id, nonce, proof, e, ph);
  const mail = () => sql("membership_pilot_mail($1,$2)", rid, proof);
  const verify = (value = proof, s = session) =>
    sql("card_otp($1,$2,$3,null,null,$4)", rid, nonce, value, s);
  const restart = () =>
    db.exec(
      "update wallet_challenges set sent=now()-interval '2 minutes',window_start=now()-interval '2 hours'",
    );
  const status = () => sql("card_status($1)", rid);
  const read = (s = session, op = "view", id = rid) =>
    sql("membership_player($1,$2,$3)", s, id, op);
  const change = (op, actor = p) =>
    sql("membership_admin($1,$2,$3)", actor, op, {
      rid,
      request: randomUUID(),
      duration: "30",
      reason: "Prueba",
    });
  assert.equal(await send(), null);
  await sql("membership_pilot($1,'switch',null,true)", p);
  await db.exec(`
    insert into riviera_jugadores(id,estado,visible_publico,email,telefono)
    values(gen_random_uuid(),'activo',true,'other@example.org','5500000001');
    insert into riviera_official_player_identity
    select gen_random_uuid(),id,'RIV-76543211' from riviera_jugadores
    where email='other@example.org';
  `);
  assert.equal(await send("other@example.org", "5500000001"), null);
  assert.equal(await send("other@example.org"), null);
  assert.equal(await send(email, "5500000001"), null);
  assert.equal(await send(email, phone, "RIV-00000001"), null);
  assert.equal(await sql("(select count(*)::int from wallet_challenges)"), 0);
  assert.equal(await sql("(select count(*)::int from wallet_credentials)"), 0);
  assert.equal(await send(), email);
  assert.equal(await verify(), null);
  assert.equal(await mail(), email);
  assert.equal(await mail(), null);
  assert.equal(await send(), null);
  for (let i = 0; i < 5; i++) assert.equal(await verify("x".repeat(43)), null);
  assert.equal(await verify(), null);
  await db.exec("update wallet_challenges set sent=now()-interval '2 minutes'");
  assert.equal(await send(), email);
  await mail();
  await db.exec(
    "update wallet_challenges set expires=now()-interval '1 second',sent=now()-interval '2 minutes'",
  );
  assert.equal(await verify(), null);
  assert.equal(await send(), email);
  await db.exec("update wallet_challenges set sent=now()-interval '2 minutes'");
  assert.equal(await send(), null);
  await restart();
  assert.equal(await send(), email);
  await mail();
  const results = await Promise.all([verify(), verify()]);
  assert.equal(results.filter((r) => r === "ok").length, 1);
  assert.equal(await verify(), null);
  assert.equal(await status(), false);
  assert.equal((await read()).selected, false);
  assert.equal(await read(session, "view", "RIV-00000001"), null);
  assert.equal((await read(session, "select")).quota, 10);
  assert.equal(await status(), true);
  const card = await sql("(select id from wallet_credentials)");
  await restart();
  await send();
  await mail();
  const next = "b".repeat(64);
  assert.equal(await verify(proof, next), "ok");
  assert.equal(await read(), null);
  assert.equal((await read(next)).selected, true);
  assert.equal(await sql("(select id from wallet_credentials)"), card);
  await assert.rejects(change("gift", randomUUID()));
  await change("gift");
  assert.equal((await read(next)).quota, 30);
  await change("remove");
  assert.equal((await read(next)).quota, 10);
  await sql("wallet_manage($1,'revoke',$2,$3,null)", p, rid, card);
  await restart();
  assert.equal(await send(), null);
  assert.equal(await status(), false);
  assert.equal(await read(next), null);
  await db.exec("set role authenticated");
  await assert.rejects(send(), /permission denied/);
  await assert.rejects(status(), /permission denied/);
});
