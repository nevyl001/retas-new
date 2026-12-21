const test = require("node:test"),
  assert = require("node:assert/strict"),
  { PGlite } = require("@electric-sql/pglite"),
  { randomUUID, randomBytes } = require("node:crypto"),
  fs = require("node:fs");
const { token, readToken } = require("./membership");
test("QR temporal firmado, caducidad y rotación de sesión", async () => {
  process.env.WALLET_SECRET_BASE64 = randomBytes(32).toString("base64");
  const id = randomUUID(),
    binding = randomUUID(),
    row = { session_hash: binding, riviera_id: "RIV-00000001" };
  const db = {
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      is() {
        return this;
      },
      gt() {
        return this;
      },
      maybeSingle: async () => ({ data: row }),
    }),
  };
  const { qr } = token(id, binding);
  assert.equal((await readToken(db, qr)).credential, id);
  await assert.rejects(readToken(db, qr + "a"));
  await assert.rejects(
    readToken(db, token(id, binding, Date.now() - 95000).qr),
  );
  row.session_hash = randomUUID();
  await assert.rejects(readToken(db, qr));
});
test("0190 · identidad, derechos, conciliación y visitas en PostgreSQL aislado", async (t) => {
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-12345678",
    session = "x".repeat(64);
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  const sql = async (q, ...args) =>
    (await db.query("select " + q + " as r", args)).rows[0].r;
  const up = fs.readFileSync(
    "supabase/migrations/0190_riviera_memberships.sql",
    "utf8",
  );
  const down = fs.readFileSync(
    "supabase/rollback-0190-riviera-memberships.sql",
    "utf8",
  );
  await db.exec(
    "create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)",
  );
  await db.exec(up);
  await db.exec(down);
  await db.exec(up);
  await db.exec(
    fs.readFileSync(
      "supabase/migrations/0193_riviera_card_requests.sql",
      "utf8",
    ),
  );
  const admin = (op, options = {}, actor = p) =>
    sql("membership_admin($1,$2,$3)", actor, op, {
      rid,
      request: randomUUID(),
      ...options,
    });
  const view = (op = "view") =>
    sql("membership_player($1,$2,$3)", session, rid, op);
  const x = await sql("(select id from users where name='Club 1')"),
    y = await sql("(select id from users where name='Club 2')");
  await assert.rejects(admin("gift", { duration: "30" }, x), /forbidden/);
  await db.exec("set role authenticated");
  await assert.rejects(admin("dashboard"), /permission denied/);
  await db.exec("reset role");
  await admin("gift", { duration: "date", end: "2099-01-31" });
  assert.equal(
    new Date((await admin("dashboard")).rows[0].s.giftEnd).toISOString(),
    "2099-02-01T06:00:00.000Z",
  );
  await admin("gift", { duration: "90", note: "privada" });
  assert.equal(await view(), null);
  assert.equal((await admin("dashboard")).income, 0);
  await db.exec(
    `update riviera_jugadores set organizador_id='${p}',foto_url='https://pilot.example.org/jugadores-avatars/${p}/${p}.jpg'`,
  );
  async function activate() {
    const proof = randomBytes(32).toString("hex");
    await db.exec("update wallet_challenges set sent=now()-interval '2 hours'");
    const otp = (ref) =>
      sql(
        "wallet_otp($1,$2,$3,$4,$5,$6)",
        rid,
        "a".repeat(43),
        "b".repeat(43),
        "perfil@example.org",
        "5500000000",
        ref,
      );
    assert.ok(await otp(null));
    assert.equal(await otp(proof), "pending");
    assert.equal(await otp(proof), null);
    const cid = await sql("wallet_supervise($1,$2,$3,$4)", p, rid, p, proof);
    const go = () => sql("wallet_activate($1,$2,$3)", rid, proof, session);
    assert.deepEqual(await Promise.all([go(), go()]), [cid, null]);
    return cid;
  }
  const id = await activate();
  let s = await view();
  assert.equal(s.plan, "BLACK");
  assert.equal(s.quota, 30);
  assert.ok(!JSON.stringify(s).includes("privada"));
  assert.equal(await view("order"), null);
  await admin("remove");
  await db.exec("update wallet_credentials set selected_at=null");
  assert.equal((await view()).selected, false);
  const pending = await view("order");
  assert.equal(pending.selected, false);
  assert.ok(pending.pendingAt);
  assert.equal((await view()).pending, pending.pending);
  await assert.rejects(
    admin("reject", { order: pending.pending }, x),
    /forbidden/,
  );
  await admin("reject", { order: pending.pending });
  assert.equal((await view()).pending, null);
  await assert.rejects(
    admin("confirm", {
      order: pending.pending,
      verified: true,
      reference: "CLIP-REJECT",
    }),
  );
  assert.equal((await admin("dashboard")).income, 0);
  const requests = await Promise.all([view("order"), view("order")]);
  assert.equal(requests[0].pending, requests[1].pending);
  assert.notEqual(requests[0].pending, pending.pending);
  await admin("reject", { order: requests[0].pending });
  await Promise.all([view("select"), view("select")]);
  assert.equal((await view("select")).plan, "ID");
  const network = (actor, op, input = {}) =>
    sql("wallet_network($1,$2,$3)", actor, op, input);
  await network(p, "settings", { enabled: true, minutes: 1 });
  for (const club of [x, y]) await network(p, "grant", { club, enabled: true });
  const ticket = () => ({
    visit: randomUUID(),
    digest: randomBytes(32).toString("hex"),
    binding: session,
    deadline: Date.now() + 90000,
    confirmed: true,
    method: "camera",
    credential: id,
  });
  const a = ticket();
  assert.equal(
    (await network(x, "confirm", { ...a, deadline: 1 })).error,
    "inactive",
  );
  assert.equal((await network(x, "confirm", a)).id, a.visit);
  assert.ok((await network(x, "confirm", a)).repeated);
  assert.equal(
    (await network(y, "confirm", { ...a, visit: randomUUID() })).error,
    "conflict",
  );
  assert.equal(
    (await network(y, "void", { visit: a.visit, reason: "error" })).error,
    "conflict",
  );
  await network(x, "void", { visit: a.visit, reason: "error" });
  assert.equal((await view()).used, 0);
  const fill = async (n) => {
    for (let i = 0; i < n; i++) {
      const club = randomUUID();
      await db.exec(
        `insert into users values('${club}','Test');insert into organizador_game_modes values('${club}',true)`,
      );
      assert.equal((await network(club, "club")).error, "forbidden");
      await network(p, "grant", { club, enabled: true });
      assert.ok((await network(club, "confirm", ticket())).id);
    }
  };
  await fill(9);
  const res = await Promise.all(
    [x, y].map((club) => network(club, "confirm", ticket())),
  );
  assert.equal(res.filter((r) => r.error === "quota").length, 1);
  assert.equal((await view()).used, 10);
  const history = (actor, scope) =>
    sql("wallet_activity($1,$2,$3,$4)", actor, scope, session, { rid });
  assert.equal((await history(null, "player")).rows.length, 5);
  assert.equal(
    (await history(x, "club")).total + (await history(y, "club")).total,
    1,
  );
  const clubHistory = [await history(x, "club"), await history(y, "club")];
  assert.ok(clubHistory.some((h) => h.rows?.some((v) => v.name === "Perfil")));
  const request = randomUUID();
  await admin("gift", { duration: "forever", request });
  assert.ok((await admin("gift", { duration: "forever", request })).repeated);
  assert.equal((await history(null, "player")).total, 10);
  assert.equal((await view()).remaining, 20);
  const nextMonth = await sql(
    "(select membership_state(official_player_key,(date_trunc('month',now() at time zone 'America/Mexico_City')+interval '1 month') at time zone 'America/Mexico_City') from wallet_credentials)",
  );
  assert.equal(nextMonth.used, 0);
  await fill(20);
  assert.equal((await network(y, "confirm", ticket())).error, "quota");
  await admin("gift", { duration: "30" });
  await db.exec(
    "update membership_gifts set starts=now()-interval '31 days', ends=now()-interval '1 day' where removed is null",
  );
  assert.equal((await view()).remaining, 0);
  assert.equal((await network(y, "confirm", ticket())).error, "quota");
  assert.ok(
    (await admin("timeline")).events.some((e) => e.op === "gift_expired"),
  );
  assert.equal((await view()).plan, "ID");
  await db.exec(
    "update wallet_visits set visited_at=now()-interval '2 months'",
  );
  assert.equal((await view()).used, 0);
  const order = (await view("order")).pending;
  assert.equal((await view("order")).pending, order);
  assert.equal((await view()).plan, "ID");
  const pay = (order, reference) =>
    admin("confirm", { order, reference, verified: true });
  await pay(order, "CLIP-12345");
  await fill(30);
  assert.equal((await network(x, "confirm", ticket())).error, "quota");
  const first = (await view()).paidEnd;
  assert.equal((await view()).quota, 30);
  const order2 = (await view("order")).pending;
  await assert.rejects(pay(order2, "clip-12345"), /unique/);
  await pay(order2, "CLIP-12346");
  assert.equal(
    await sql(
      "(select starts=$1::timestamptz from membership_periods where payment=$2)",
      first,
      order2,
    ),
    true,
  );
  await admin("gift", { duration: "year" });
  await admin("remove");
  assert.equal((await view()).plan, "BLACK");
  assert.equal((await admin("dashboard")).income, 98);
  await db.exec(
    "update membership_periods set starts=starts-interval '4 months',ends=ends-interval '4 months'",
  );
  assert.equal((await view()).plan, "ID");
  await pay((await view("order")).pending, "CLIP-12347");
  assert.equal(
    await sql(
      "(select starts=confirmed from membership_periods join membership_orders on id=payment order by ends desc limit 1)",
    ),
    true,
  );
  await admin("limits", { ID: 11, BLACK: 31 });
  assert.equal((await view()).quota, 31);
  assert.ok(
    (await admin("timeline")).events.some(
      (e) => e.actor === p && e.op === "remove",
    ),
  );
  await sql("membership_manage($1,$2,'revoke')", p, id);
  assert.equal(await view(), null);
  assert.equal((await network(x, "confirm", ticket())).error, "inactive");
  assert.equal(await activate(), id);
  assert.equal(await sql("(select count(*)::int from wallet_credentials)"), 1);
  await assert.rejects(db.exec(down), /Archivar/);
});
