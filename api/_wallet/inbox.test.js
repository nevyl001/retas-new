const test = require("node:test"),
  assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { inbox, subscription } = require("./inbox");
const fs = require("node:fs");
test("Buzón · visitas, consentimiento, aislamiento, límites, lectura y revocación", async (t) => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-12345678",
    session = "s".repeat(64);
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  for (const n of [
    "0190",
    "0191",
    "0193",
    "0194",
    "0195",
    "0196",
    "0197",
    "0202",
    "0205",
    "0206",
    "0209",
    "0210",
    "0211",
    "0212",
    "0212",
    "0213",
    "0213",
    "0214",
    "0214",
    "0215",
    "0215",
    "0216",
    "0216",
  ]) {
    if (n === "0190")
      await db.exec(
        "create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)",
      );
    if (n === "0196")
      await db.exec(
        "create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$",
      );
    if (n === "0197")
      await db.exec(
        "alter table riviera_jugadores add created_at timestamptz default now(),add legacy_player_id uuid,add legacy_liga_jugador_id uuid;alter table jugador_stats add total_partidos int default 21,add racha_actual int;",
      );
    const dir = "supabase/migrations/";
    await db.exec(
      fs.readFileSync(
        dir + fs.readdirSync(dir).find((x) => x.startsWith(n + "_")),
        "utf8",
      ),
    );
  }
  const sql = async (q, ...args) =>
    (await db.query("select " + q + " v", args)).rows[0].v;
  const [a, b, z] = (await db.query("select id from users limit 3")).rows.map(
    (x) => x.id,
  );
  await db.exec(`update membership_pilot_control set enabled=true;
 update riviera_jugadores set organizador_id='${p}',email='test@example.org',telefono='5550000000';
 insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,selected_at,session_hash,session_until)
 select official_player_key,'${p}',riviera_id,now(),now(),'${session}',now()+interval '1 hour' from riviera_official_player_identity`);
  for (const hour of ["15:39", "23:59", "00:01"]) {
    assert.equal(await sql("wallet_next_club_day($1) = '2027-01-01 00:01-06'::timestamptz",
      "2026-12-31 " + hour + "-06"), true);
  }
  const network = (op, x) => sql("wallet_network($1,$2,$3)", p, op, x);
  await network("settings", { enabled: true, minutes: 60 });
  for (const club of [a, b]) await network("grant", { club, enabled: true });
  const call = (actor, op, x = {}) =>
    sql(
      "club_inbox_promo($1,$2,$3,$4,$5)",
      actor,
      actor ? null : session,
      actor ? null : rid,
      op,
      x,
    );
  assert.equal(
    await sql(
      "has_function_privilege('authenticated','club_inbox_promo(uuid,text,text,text,jsonb)','execute')",
    ),
    false,
  );
  assert.equal(await call(z, "audience"), null);
  const visit = async (club) =>
    db.exec(`insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
 select gen_random_uuid(),id,official_player_key,verified_profile,riviera_id,'${club}','${club}','camera' from wallet_credentials`);
  await visit(a);
  await visit(b);
  await call(a, "rule", { minimum: 2 });
  const send = { rid, body: "10% y una bebida" };
  assert.equal(await call(a, "send", send), null);
  assert.equal((await call(a, "audience")).players[0].blocked, "minimum");
  assert.equal((await call(b, "audience")).players[0].blocked, "setup");
  assert.equal((await call(b, "audience", { offset: 20 })).players.length, 0);
  const prefs = { club: a, invitations: true, email: true, phone: false };
  await call(null, "preferences", prefs);
  assert.equal(await call(a, "send", send), null);
  await visit(a);
  assert.equal((await call(a, "audience")).players.length, 1);
  assert.equal((await call(b, "audience")).players[0].visits, 1);
  assert.equal(
    (await call(null, "inbox")).clubs.find((x) => x.club === b).invitations,
    true,
  );
  assert.deepEqual(await call(a, "contact", { rid }), { locked: true });
  const promo = {
    minimum: 2,
    promo_title: "10 % y bebida",
    promo_active: true,
    eligibility: "BLACK",
  };
  await call(a, "rule", promo);
  const audience = await call(a, "audience");
  assert.equal(audience.players[0].eligible, false);
  assert.equal((await call(b, "audience")).promo_title, undefined);
  const offer = {
    rid,
    body: "Hola, {promocion}",
    minimum: 2,
    promo_version: audience.promo_version,
  };
  assert.deepEqual(await call(a, "send", offer), { unavailable: true });
  await db.exec(`insert into membership_gifts(player,starts,actor)
    select official_player_key,now()-interval '1 day','${a}' from wallet_credentials`);
  assert.equal((await call(a, "audience")).players[0].eligible, true);
  await call(a, "rule", { ...promo, promo_active: false });
  assert.deepEqual(await call(a, "send", offer), { unavailable: true });
  await call(a, "rule", promo);
  assert.deepEqual(await call(a, "send", offer), { unavailable: true });
  offer.promo_version = (await call(a, "audience")).promo_version;
  const { id } = await call(a, "send", offer);
  await call(a, "rule", {
    ...promo,
    promo_title: "Otra oferta",
    promo_active: false,
  });
  assert.equal((await call(null, "inbox")).messages[0].promo_minimum, 2);
  assert.ok(id);
  assert.deepEqual(await call(a, "send", send), { limited: true });
  assert.deepEqual(await call(a, "email", { rid }), { locked: true });
  assert.equal(
    (await call(null, "inbox")).messages[0].body,
    "Hola, 10 % y bebida",
  );
  await call(null, "read", { id });
  assert.deepEqual(await call(a, "contact", { rid }), {
    email: "test@example.org",
    drafted: false,
  });
  assert.equal((await call(a, "email", { rid })).email, "test@example.org");
  assert.equal(await call(a, "email", { rid }), null);
  await call(null, "preferences", { ...prefs, phone: true, email: false });
  assert.equal((await call(a, "contact", { rid })).phone, "5550000000");
  await call(b, "rule", { ...promo, minimum: 1, eligibility: "ALL" });
  const list = await call(b, "audience", { search: rid });
  assert.equal(list.players[0].blocked, null);
  assert.equal(list.players[0].rid, rid);
  assert.equal(
    (await call(b, "audience", { search: "RIV-00000000" })).players.length,
    0,
  );
  const first = await call(b, "send", {
    ...offer,
    minimum: 1,
    promo_version: list.promo_version,
  });
  assert.ok(first.id);
  const history = (actor, before = null, search = null) =>
    sql("club_invitation_history($1,$2,$3)", actor, before, search);
  assert.equal(
    await sql(
      "has_function_privilege('authenticated','club_invitation_history(uuid,uuid,text)','execute')",
    ),
    false,
  );
  assert.equal(await history(z), null);
  assert.equal(await history(a, first.id), null);
  assert.deepEqual((await history(a, null, "RIV-00000000")).items, []);
  const sent = await history(a, null, rid);
  assert.equal(sent.items.length, 1);
  assert.equal(sent.items[0].id, id);
  assert.equal(sent.items[0].opened, true);
  assert.equal(sent.items[0].body, "Hola, 10 % y bebida");
  assert.equal(sent.items[0].promo_minimum, 2);
  assert.equal("email" in sent.items[0], false);
  assert.equal("phone" in sent.items[0], false);
  const own = await history(b);
  assert.deepEqual(own.items.map((x) => x.id), [first.id]);
  assert.equal(own.items[0].opened, false);
  assert.ok(!(await history(a)).items.some((x) => x.id === first.id));
  assert.equal(await history(b, id), null);
  await db.exec(`insert into club_inbox_messages(credential,club,body,sent_at)
   select credential,club,'Anterior',now()-interval '45 days' from club_inbox_messages cross join generate_series(1,11) where id='${id}'`);
  const page = await history(a);
  assert.equal(page.items.length, 10);
  assert.equal(page.more, true);
  const rest = await history(a, page.items[9].id);
  assert.equal(rest.items.length, 2);
  assert.equal(rest.more, false);
  assert.equal(
    new Set([...page.items, ...rest.items].map((x) => x.id)).size,
    12,
  );
  await call(null, "read", { id: first.id });
  assert.deepEqual(await call(b, "contact", { rid }), { drafted: false });
  assert.deepEqual(await call(b, "send", send), { limited: true });
  await call(null, "preferences", {
    club: b,
    invitations: false,
    email: false,
    phone: false,
  });
  assert.equal((await call(b, "audience")).players[0].blocked, "paused");
  assert.equal(await call(b, "send", send), null);
  await call(null, "hide", { id: first.id });
  await db.exec(
    `update wallet_visits set voided_at=now(),voided_by='${a}' where club='${a}'`,
  );
  assert.equal(await call(a, "contact", { rid }), null);
  const card = (op, key = session) => sql("club_inbox_card($1,$2,$3,$4)", key, rid, op, { id });
  assert.equal(await card("accept", "invalid"), null);
  const accepted = await card("accept");
  assert.ok(accepted.accepted_at);
  assert.deepEqual(await card("accept"), accepted);
  assert.equal((await card("inbox")).messages[0].accepted_at, accepted.accepted_at);
  assert.equal((await history(a)).items[0].accepted_at, accepted.accepted_at);
  await call(null, "hide", { id });
  assert.equal(await card("accept"), null);
  assert.deepEqual((await call(null, "inbox")).messages, []);
  await db.exec("update wallet_credentials set revoked_at=now()");
  assert.equal(await call(null, "inbox"), null);
});
test("Push solo a proveedores autorizados y sin devolver suscripciones", async () => {
  assert.throws(() => subscription({ endpoint: "https://localhost/" }));
  const result = await inbox(
    { rpc: async () => ({ data: { id: "1", subscription: null } }) },
    { command: "send", rid: "RIV-00000001", body: "Invitación" },
    "club",
    null,
  );
  assert.deepEqual(result, { ok: true, push: "off" });
});
test("Alertas · el aviso es privado y abre solamente la tarjeta local", async () => {
  const listeners = {},
    opened = [],
    alerts = [];
  const host = {
    addEventListener: (kind, handle) => {
      listeners[kind] = handle;
    },
    registration: {
      showNotification: async (title, options) =>
        alerts.push({ title, options }),
    },
    clients: { openWindow: async (url) => opened.push(url) },
  };
  require("node:vm").runInNewContext(
    fs.readFileSync("public/mi-riviera-card/sw.js", "utf8"),
    { globalThis: host },
  );
  const event = {
    data: { json: () => ({ rid: "RIV-12345678", body: "Oferta privada" }) },
    waitUntil: () => {},
  };
  listeners.push(event);
  assert.equal(alerts.length, 1);
  assert.doesNotMatch(alerts[0].options.body, /Oferta privada/);
  for (const rid of ["https://example.org", "RIV-12345678"]) {
    listeners.notificationclick({
      ...event,
      notification: { close: () => {}, data: { rid } },
    });
  }
  assert.deepEqual(opened, ["/mi-riviera-card/RIV-12345678#mensajes"]);
  const id = "11111111-2222-4444-aaaa-123456789abc";
  listeners.push({
    ...event,
    data: { json: () => ({ id, rid: "RIV-12345678" }) },
  });
  listeners.notificationclick({
    ...event,
    notification: { close: () => {}, data: alerts[1].options.data },
  });
  assert.equal(opened[1], "/mi-riviera-card/RIV-12345678#mensajes/" + id);
});
test("Push · una falla del proveedor no invalida la entrega interna", async (t) => {
  const original = { ...process.env };
  t.after(() => {
    for (const k of [
      "RIVIERA_VAPID_PRIVATE_KEY",
      "RIVIERA_VAPID_PUBLIC_KEY",
      "WALLET_ORIGIN",
    ])
      if (original[k] === undefined) delete process.env[k];
      else process.env[k] = original[k];
  });
  process.env.RIVIERA_VAPID_PRIVATE_KEY = "test";
  process.env.RIVIERA_VAPID_PUBLIC_KEY = "test";
  process.env.WALLET_ORIGIN = "https://example.org";
  const result = await inbox(
    {
      rpc: async () => ({
        data: { id: "1", subscription: { endpoint: "http://invalid" } },
      }),
    },
    { command: "send", rid: "RIV-00000001", body: "Invitación" },
    "club",
    null,
  );
  assert.deepEqual(result, { ok: true, push: "failed" });
});

test("Promociones escalonadas · validación, elegibilidad real, snapshot congelado y canje", async (t) => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite(),
    p = randomUUID(),
    rid = "RIV-12345678",
    session = "s".repeat(64);
  t.after(() => db.close());
  await require("./fixture.cjs")(db, p, rid);
  for (const n of ["0190","0191","0193","0194","0195","0196","0197","0202","0205","0206","0209","0210","0211","0212","0213","0214","0215","0216","0216"]) {
    if (n === "0190")
      await db.exec("create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric)");
    if (n === "0196")
      await db.exec("create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$");
    if (n === "0197")
      await db.exec("alter table riviera_jugadores add created_at timestamptz default now(),add legacy_player_id uuid,add legacy_liga_jugador_id uuid;alter table jugador_stats add total_partidos int default 21,add racha_actual int;");
    const dir = "supabase/migrations/";
    await db.exec(fs.readFileSync(dir + fs.readdirSync(dir).find((x) => x.startsWith(n + "_")), "utf8"));
  }
  await db.exec(`update membership_pilot_control set enabled=true;
 update riviera_jugadores set organizador_id='${p}',email='test@example.org',telefono='5550000000';
 insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,selected_at,session_hash,session_until)
 select official_player_key,'${p}',riviera_id,now(),now(),'${session}',now()+interval '1 hour' from riviera_official_player_identity`);
  const club = (await db.query("select id from users where id <> $1 limit 1", [p])).rows[0].id;
  const sql = async (q, ...args) => (await db.query("select " + q + " v", args)).rows[0].v;
  await sql("wallet_network($1,$2,$3)", p, "settings", { enabled: true, minutes: 60 });
  await sql("wallet_network($1,$2,$3)", p, "grant", { club, enabled: true });
  const rpc = (name, args) => ({ rpc: async (fn, a) => ({ data: (await db.query(
    fn === "club_promo_steps_club"
      ? "select club_promo_steps_club($1,$2,$3) v"
      : "select club_inbox_promo($1,$2,$3,$4,$5) v",
    fn === "club_promo_steps_club" ? [a.p_actor, a.op, a.x] : [a.p_actor, a.sess, a.rid, a.op, a.x],
  )).rows[0].v }) });
  const asClub = (command, extra = {}) => inbox(rpc(), { command, ...extra }, club, null);
  const asPlayer = () => inbox(rpc(), { operation: "steps", rivieraId: rid }, null, session);
  const visit = () => db.exec(`insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
 select gen_random_uuid(),id,official_player_key,verified_profile,riviera_id,'${club}','${club}','camera' from wallet_credentials`);

  assert.equal(await sql("has_function_privilege('authenticated','club_promo_steps_club(uuid,text,jsonb)','execute')"), false);
  for (const bad of [
    { min_checkins: 0, reward_label: "Bebida", eligibility: "ALL", status: "active" },
    { min_checkins: 3, reward_label: "", eligibility: "ALL", status: "active" },
    { min_checkins: 3, reward_label: "{promocion}", eligibility: "ALL", status: "active" },
    { min_checkins: 3, reward_label: "Bebida", eligibility: "VIP", status: "active" },
    { min_checkins: 3, reward_label: "Bebida", eligibility: "ALL", status: "draft" },
    { min_checkins: 3, reward_label: "Bebida", eligibility: "ALL", status: "active", starts_at: "2026-12-10", ends_at: "2026-12-01" },
  ])
    await assert.rejects(asClub("saveSteps", { steps: [bad] }));
  await assert.rejects(asClub("saveSteps", { steps: Array.from({ length: 9 }, (_, i) => ({ min_checkins: i + 1, reward_label: "B", eligibility: "ALL", status: "active" })) }));

  const saved = await asClub("saveSteps", { steps: [
    { min_checkins: 2, reward_label: "Bebida gratis", eligibility: "ALL", status: "active" },
    { min_checkins: 3, reward_label: "Reta gratis", eligibility: "BLACK", status: "active" },
    { min_checkins: 4, reward_label: "Gorra", eligibility: "ALL", status: "paused" },
  ] });
  assert.equal(saved.steps.length, 3);

  await visit();
  let mine = await asPlayer();
  assert.equal(mine.clubs[0].visits, 1);
  assert.equal(mine.clubs[0].claims.length, 0, "con 1 visita aún no desbloquea nada");
  await visit();
  mine = await asPlayer();
  assert.equal(mine.plan, "ID");
  assert.equal(mine.clubs[0].visits, 2);
  assert.deepEqual(mine.clubs[0].steps.map((x) => x.min_checkins), [2, 3], "los pausados no se muestran");
  assert.deepEqual(mine.clubs[0].claims.map((x) => x.reward_label), ["Bebida gratis"]);

  await visit();
  mine = await asPlayer();
  assert.equal(mine.clubs[0].claims.length, 1, "BLACK no se desbloquea con plan ID");
  await db.exec(`insert into membership_gifts(player,starts,actor) select official_player_key,now()-interval '1 day','${club}' from wallet_credentials`);
  mine = await asPlayer();
  assert.equal(mine.plan, "BLACK");
  assert.deepEqual(mine.clubs[0].claims.map((x) => x.reward_label).sort(), ["Bebida gratis", "Reta gratis"]);

  const drink = saved.steps.find((x) => x.reward_label === "Bebida gratis");
  await asClub("saveSteps", { steps: saved.steps.map((x) => x.id === drink.id ? { ...x, reward_label: "Otra cosa" } : x) });
  mine = await asPlayer();
  assert.ok(mine.clubs[0].claims.some((x) => x.reward_label === "Bebida gratis"), "el snapshot no cambia al editar");

  const pending = (await asClub("claims")).claims.find((x) => x.reward_label === "Bebida gratis");
  assert.equal(pending.rid, rid);
  assert.equal(pending.rid, rid);
  const other = (await db.query("select id from users where id not in ($1,$2) limit 1", [club, p])).rows[0].id;
  await sql("wallet_network($1,$2,$3)", p, "grant", { club: other, enabled: true });
  assert.deepEqual((await inbox(rpc(), { command: "claims" }, other, null)).claims, []);
  await assert.rejects(inbox(rpc(), { command: "redeem", claim: pending.id }, other, null));
  const redeemed = await asClub("redeem", { claim: pending.id });
  const refreshed = (await asClub("claims")).claims.find(c => c.id === pending.id);
  assert.equal(refreshed.redeemed_at, redeemed.redeemed_at);
  assert.equal(refreshed.reward_label, "Bebida gratis");
  assert.ok(redeemed.redeemed_at);
  assert.equal((await asClub("redeem", { claim: pending.id })).redeemed_at, redeemed.redeemed_at, "canje idempotente");
  await assert.rejects(asClub("redeem", { claim: randomUUID() }));
  assert.equal((await db.query("select count(*)::int n from rating_historial")).rows[0].n, 0, "las promociones no tocan el rating");
});
