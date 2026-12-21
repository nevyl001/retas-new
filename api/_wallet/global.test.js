const test = require("node:test");
const assert = require("node:assert/strict");
const { PGlite } = require("@electric-sql/pglite");
const { randomUUID, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const { normalize, otp } = require("./otp");
const { profile, verifyQr } = require("./core");
const { sports } = require("./fields");

test("OTP y trayectoria con datos sintéticos en PostgreSQL aislado", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const p = randomUUID(),
    rid = "RIV-00001234";
  await require("./fixture.cjs")(db, p, rid);
  const sql = async (q, params = []) =>
    (await db.query("select " + q + " as result", params)).rows[0].result;
  const call = (
    proof,
    session = null,
    phone = "5500000000",
    mail = "perfil@example.org",
    nonce = "n",
  ) =>
    sql("wallet_otp($1,$2,$3,$4,$5,$6)", [
      rid,
      nonce.repeat(43),
      proof.repeat(43),
      mail,
      phone,
      session,
    ]);
  const session = "s".repeat(64);
  assert.deepEqual(normalize(" PERFIL@EXAMPLE.ORG ", "+52 55 0000 0000"), {
    p_email: "perfil@example.org",
    p_phone: "5500000000",
  });
  await db.exec("set role anon");
  await assert.rejects(call("a"), /permission denied/);
  await db.exec("reset role");
  assert.equal(await call("a", null, "5500000001"), null);
  assert.equal(await call("a", null, "5500000000", "otra@example.org"), null);
  await db.exec("update riviera_jugadores set telefono=null");
  assert.equal(await call("a"), null);
  const fill = (actor) =>
    sql("wallet_complete_contact($1,$2,$3,$4,$5)", [
      actor,
      rid,
      p,
      "otro@example.org",
      "5500000000",
    ]);
  assert.equal(await fill(randomUUID()), false);
  assert.equal(await fill(p), true);
  assert.equal(await fill(p), false);
  assert.equal(await call("a"), "perfil@example.org");
  assert.equal(await call("b"), null);
  assert.equal(await call("a", session, undefined, undefined, "x"), null);
  for (let i = 0; i < 5; i++) assert.equal(await call("b", session), null);
  assert.equal(await call("a", session), null);
  const age = () =>
    db.exec("update wallet_challenges set sent=now()-interval '61 seconds'");
  await age();
  await call("a");
  await db.exec("update wallet_challenges set expires=now()");
  assert.equal(await call("a", session), null);
  await age();
  await call("c");
  await age();
  assert.equal(await call("d"), null);
  assert.equal(await call("c", session), "pending");
  assert.equal(await sql("(select count(*)::int from wallet_credentials)"), 0);
  const approve = async (ref) =>
    sql("wallet_supervise($1,$2,$3,$4)", [p, rid, p, ref]);
  const activate = async (ref) =>
    sql("wallet_activate($1,$2,$3)", [rid, ref, session]);
  assert.equal(await approve("x".repeat(64)), null);
  const id = await approve(session);
  assert.equal(await approve(session), null);
  assert.equal(await activate(session), id);
  assert.equal(await activate(session), null);
  assert.ok(id);
  assert.equal(await call("c", session), null);
  await db.exec(
    "update wallet_challenges set window_start=now()-interval '2 hours'",
  );
  await call("d");
  const next = "z".repeat(64);
  assert.equal(await call("d", next), "pending");
  assert.equal(await approve(next), id);
  assert.equal(await activate(next), id);
  assert.equal(await sql("(select count(*)::int from wallet_credentials)"), 1);
  Object.assign(process.env, {
    WALLET_ORIGIN: "https://pilot.example.org",
    WALLET_SECRET_BASE64: randomBytes(32).toString("base64"),
  });
  const read = () =>
    profile(
      {
        rpc: async (name, args) => ({
          data: await sql(name + "($1)", [args.p_id]),
        }),
      },
      id,
      true,
    );
  const result = await read();
  assert.equal(result.ranking, "#12");
  assert.equal(result.points, 920);
  assert.equal(result.clubs.length, 8);
  assert.equal(result.clubs[0].position, null);
  assert.equal(result.clubs[1].points, 500);
  assert.deepEqual(result.stats, { matches: 16, wins: 8, losses: 8, rate: 50 });
  assert.equal(result.formats.events, 8);
  assert.equal(result.activity, undefined);
  assert.equal(result.photo, null);
  assert.equal(verifyQr(result.qr), id);
  assert.ok(!JSON.stringify(result).includes("perfil@example.org"));
  assert.match(
    sports(result).find((f) => f.id === "clubs").body,
    /Sin clasificación/,
  );
  await db.exec("update riviera_jugadores set suma_ranking=false");
  assert.equal((await read()).ranking, "Sin clasificación nacional");
  assert.equal((await read()).points, null);
  await age();
  await call("e");
  await db.exec("update riviera_jugadores set email='new@example.org'");
  assert.equal(await call("e", session), null);
  const network = (actor, op, input = {}) =>
    sql("wallet_network($1,$2,$3)", [actor, op, input]);
  const history = (actor, scope = "club", filter = {}) =>
    sql("wallet_activity($1,$2,$3,$4)", [
      actor,
      scope,
      session,
      { rid, ...filter },
    ]);
  const x = await sql("(select id from users where name='Club 1')"),
    y = await sql("(select id from users where name='Visita')");
  assert.equal((await network(x, "club")).error, "forbidden");
  await assert.rejects(
    network(x, "grant", { club: x, enabled: true }),
    /forbidden/,
  );
  await network(p, "settings", { enabled: true, minutes: 90 });
  await network(p, "grant", { club: x, enabled: true });
  const input = {
    credential: id,
    confirmed: true,
    method: "manual",
    visit: randomUUID(),
  };
  assert.equal((await network(y, "confirm", input)).error, "forbidden");
  assert.equal((await network(x, "scan", input)).error, "inactive");
  await db.exec(
    `update riviera_jugadores set organizador_id='${p}',foto_url='https://pilot.example.org/jugadores-avatars/${p}/${p}.jpg'`,
  );
  await db.exec(
    `insert into wallet_passes(credential,provider,next_sync,issued_at)values('${id}','google',null,now())`,
  );
  assert.equal((await network(x, "scan", input)).previous, 0);
  assert.equal(
    (await network(x, "confirm", { ...input, confirmed: false })).error,
    "unconfirmed",
  );
  const both = await Promise.all([
    network(x, "confirm", input),
    network(x, "confirm", input),
  ]);
  assert.equal(both.filter((v) => v.repeated).length, 1);
  assert.equal(
    (await network(x, "confirm", { ...input, visit: randomUUID() })).error,
    "duplicate",
  );
  await network(p, "grant", { club: y, enabled: true });
  assert.equal((await history(y)).total, 0);
  assert.equal(
    (await network(y, "void", { visit: input.visit, reason: "prueba" })).error,
    "conflict",
  );
  assert.equal(await history(x, "master"), null);
  await network(y, "confirm", { ...input, visit: randomUUID() });
  const card = await sql("wallet_network_profile($1)", [id]);
  assert.equal(card.visits, 2);
  assert.equal(card.clubs.length, 9);
  assert.equal(card.clubs.find((c) => c.name === "Visita").position, undefined);
  assert.equal(card.activity.length, 8);
  assert.equal((await history(p, "master")).unique, 1);
  assert.equal((await history(null, "player")).total, 2);
  assert.equal((await history(x)).total, 1);
  assert.equal((await network(p, "overview")).providers[0].issued, 1);
  assert.equal(
    (await network(x, "void", { visit: input.visit, reason: "prueba" })).voided,
    true,
  );
  assert.equal((await history(x)).total, 0);
  assert.equal((await history(x)).rows.length, 1);
  assert.equal((await history(null, "player")).total, 1);
  assert.ok(await sql("(select next_sync is not null from wallet_passes)"));
  const transfer = (token, redeem) =>
    sql("wallet_transfer($1,$2,$3,$4)", [rid, next, token, redeem]);
  assert.ok(await transfer(session, false));
  assert.ok(await transfer("a".repeat(64), true));
  assert.equal(await transfer(session, true), false);
  assert.equal(await history(null, "player"), null);
  await db.exec("update wallet_credentials set revoked_at=now()");
  assert.equal((await network(x, "confirm", input)).error, "inactive");
  assert.equal(await read(), null);
  await age();
  assert.equal(
    await call("f", null, "5500000000", "new@example.org"),
    "new@example.org",
  );
  for (const migration of ["0189-wallet-network", "0188-wallet-global"]) {
    await db.exec(
      fs.readFileSync("supabase/rollback-" + migration + ".sql", "utf8"),
    );
  }
  assert.equal(
    await sql("(select count(*)::int from wallet_archive.wallet_visits)"),
    2,
  );
});
test("el transporte no devuelve el OTP ni entrega correo a un destinatario diferente", async (t) => {
  Object.assign(process.env, {
    WALLET_OTP_EMAIL: "true",
    RESEND_API_KEY: "re_test",
    WALLET_SECRET_BASE64: randomBytes(32).toString("base64"),
  });
  const sent = [];
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    sent.push(JSON.parse(options.body));
    return new Response("{}");
  });
  const req = {
    headers: {},
    body: {
      action: "sendOtp",
      rivieraId: "RIV-00000001",
      email: "demo@example.org",
      phone: "5500000000",
    },
  };
  const run = async (mail, input = {}, status = 200) => {
    let saved, cookie;
    const db = {
      rpc: async (name, args) => {
        if (name === "check_rate_limit")
          return { data: { allowed: !input.block } };
        saved = args;
        return { data: mail };
      },
    };
    db.from = (table) => ({
      select() {
        return this;
      },
      eq(k, v) {
        this[k] = v;
        return this;
      },
      async maybeSingle() {
        return {
          data:
            table === "riviera_official_player_identity"
              ? this.riviera_id === req.body.rivieraId
                ? { canonical_riviera_jugador_id: "p" }
                : null
              : this.id === "p"
                ? { email: req.body.email, telefono: "+52 55 0000 0000" }
                : null,
        };
      },
    });
    const res = { setHeader: (k, v) => (cookie = v), json: (o) => o };
    if (status !== 200) {
      await assert.rejects(
        otp(db, { ...req, body: { ...req.body, ...input } }, res),
        { status },
      );
      assert.equal(cookie, undefined);
      if (status === 422) assert.equal(saved, undefined);
      return;
    }
    const result = await otp(db, req, res);
    assert.deepEqual(result, { ok: true, accepted: true });
    assert.equal(saved.p_proof.length, 43);
    assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
    return cookie;
  };
  const [cookie] = await Promise.all([
    run("demo@example.org"),
    run(null, { block: true }, 429),
    run(null, {}, 429),
    run("otra@example.org", {}, 429),
    run(null, { email: "otro@example.org" }, 422),
    run(null, { phone: "5522222222" }, 422),
    run(null, { phone: "5522222222", email: "otro@example.org" }, 422),
    run(null, { rivieraId: "RIV-99999999" }, 422),
  ]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["demo@example.org"]);
  assert.match(sent[0].text, /\b\d{6}\b/);
  assert.ok(!cookie.includes("demo@example.org"));
});
