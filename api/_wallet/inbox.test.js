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
    "0217",
    "0217",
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
  await t.test("Inscripciones idempotentes, opt-out, caída del proveedor y 410", async child => {
    await require("./enrollmentFixture.cjs")(child, db, sql, p, rid, session);
  });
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
  const old = { endpoint: "https://example.org/old", keys: { auth: "original" } };
  const replacement = { ...old, keys: { auth: "new" } };
  await call(null, "push", { subscription: old });
  const { id, subscription: delivered } = await call(a, "send", offer);
  assert.deepEqual(delivered, old);
  const expire = (message, sub) => sql("club_inbox_expire_push($1,$2)", message, sub);
  assert.equal(await sql("has_function_privilege('authenticated','club_inbox_expire_push(uuid,jsonb)','execute')"), false);
  await call(null, "push", { subscription: replacement });
  assert.equal(await expire(id, old), false);
  assert.equal(await expire(randomUUID(), replacement), false);
  assert.equal((await call(null, "inbox")).push, true);
  assert.equal(await expire(id, replacement), true);
  assert.equal(await expire(id, replacement), false);
  assert.equal((await call(null, "inbox")).push, false);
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
    { rpc: async () => ({ data: { id: randomUUID(), subscription: null } }) },
    { command: "send", rid: "RIV-00000001", body: "Invitación" },
    "club",
    null,
  );
  assert.deepEqual(result, { ok: true, push: "off" });
});
for (const worker of ["public/sw.js", "public/mi-riviera-card/sw.js"]) {
  test(worker + " · aviso privado, navegación local y sin caché de API/QR", async () => {
    const listeners = {}, opened = [], alerts = [], requests = [], focused = [];
    const id = randomUUID(), path = "/mi-riviera-card/RIV-12345678";
    const origin = "https://example.org";
    let session = { active: true, rivieraId: "RIV-12345678" };
    let windows = [];
    const vm = require("node:vm");
    const ctx = vm.createContext({
      location: { origin }, URL, AbortController, setTimeout, clearTimeout,
      addEventListener: (name, listener) => { listeners[name] = listener; },
      importScripts: file => vm.runInContext(fs.readFileSync("public" + file, "utf8"), ctx),
      registration: { showNotification: async (title, options) => alerts.push({ title, ...options }) },
      clients: {
        matchAll: async () => windows,
        openWindow: async url => opened.push(url),
      },
      fetch: async (url, options) => {
        requests.push({url, options});
        return { ok: true, json: async () => session };
      },
    });
    vm.runInContext(fs.readFileSync(worker, "utf8"), ctx);
    for (const url of ["/api/wallet", "/wallet/qr", "/api/wallet-pass"]) {
      listeners.fetch({ request: { method: "GET", url: origin + url, mode: "cors" },
        respondWith: () => assert.fail("private request intercepted") });
    }
    const send = json => listeners.push({ data: { json }, waitUntil: () => {} });
    send(() => { throw Error(); });
    send(() => ({ id: "https://example.org" }));
    assert.equal(alerts.length, 0);
    send(() => ({ id, body: "Oferta privada", rid: "RIV-12345678" }));
    send(() => ({ id }));
    assert.equal(alerts[0].tag, "riviera-clubs-" + id);
    assert.equal(alerts[0].tag, alerts[1].tag);
    assert.doesNotMatch(JSON.stringify(alerts), /Oferta privada|RIV-/);
    const click = async () => {
      let pending;
      listeners.notificationclick({ notification: { ...alerts[0], close() {} },
        waitUntil: promise => { pending = promise; } });
      await pending;
    };
    const destination = path + "#mensajes/" + id;
    await click();
    assert.deepEqual(opened, [destination]);
    assert.equal(requests[0].url, "/api/wallet");
    assert.equal(requests[0].options.cache, "no-store");
    windows = [
      { url: origin + "/mi-riviera-card/RIV-00000001" },
      { url: origin + path, navigate: async url => ({ focus: async () => focused.push(url) }) },
    ];
    await click();
    assert.deepEqual(focused, [destination]);
    assert.equal(opened.length, 1);
    session = { active: false };
    await click();
    assert.equal(opened[1], "/");
    const notice = { id, type: "enrollment", title: "Has sido inscrito en Domingo · Americano" };
    for (const path of ["//example.org", "/mi-riviera-card/RIV-12345678", "/jugar/.."]) {
      send(() => ({ ...notice, cta_url: path }));
    }
    assert.equal(alerts.length, 2);
    send(() => ({ ...notice, cta_url: "/jugar/domingo" }));
    assert.doesNotMatch(alerts[2].body, /Domingo/);
    assert.match(alerts[2].body, /Toca para ver la convocatoria/);
    let pending;
    listeners.notificationclick({ notification: { ...alerts[2], close() {} },
      waitUntil: promise => { pending = promise; } });
    await pending;
    assert.equal(opened[2], "/jugar/domingo");
  });
}

test("Web Push · entrega confirmada, caducidad, límites y respaldo sin reintentos", async t => {
  const provider = require("web-push");
  const id = randomUUID();
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    keys: { auth: "a".repeat(22), p256dh: "p".repeat(87) },
  };
  const original = process.env;
  process.env = { ...original, RIVIERA_VAPID_PRIVATE_KEY: "test",
    RIVIERA_VAPID_PUBLIC_KEY: "test", WALLET_ORIGIN: "https://example.org" };
  t.after(() => { process.env = original; });
  let code = 201, replay = false, cleanupError = false;
  const records = [], cleanups = [], deliveries = [];
  const db = { rpc: async (name, args) => {
    if (name === "club_invitation_send") {
      if (replay) return { data: { id, replayed: true } };
      records.push(args.x.body);
      return { data: { id, subscription: sub } };
    }
    cleanups.push({ name, args });
    return cleanupError ? { error: "missing RPC" } : { data: true };
  }};
  t.mock.method(provider, "sendNotification", async (recipient, payload) => {
    deliveries.push({ recipient, payload, stored: records.length });
    if (code !== 201) throw Object.assign(Error("provider"), { statusCode: code });
  });
  const deliver = () => inbox(db, { command: "send", rid: "RIV-00000011",
    body: "Hola, {promocion}", minimum: 1, promo_version: randomUUID() }, "club", null);
  assert.deepEqual(await deliver(), { ok: true, push: "accepted" });
  assert.deepEqual(deliveries, [{ recipient: sub, payload: JSON.stringify({ id }), stored: 1 }]);
  replay = true;
  assert.deepEqual(await deliver(), { ok: true, push: "replayed" });
  assert.equal(deliveries.length, 1);
  replay = false;
  for (code of [404, 410]) {
    assert.deepEqual(await deliver(), { ok: true, push: "expired" });
    assert.deepEqual(cleanups.at(-1), { name: "club_inbox_expire_push",
      args: { p_message: id, p_subscription: sub } });
  }
  code = 503;
  assert.deepEqual(await deliver(), { ok: true, push: "failed" });
  assert.equal(cleanups.length, 2);
  code = 410;
  cleanupError = true;
  assert.deepEqual(await deliver(), { ok: true, push: "expired_pending" });
  assert.equal(records.length, 5);
  assert.equal(deliveries.length, records.length);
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
        data: { id: randomUUID(), subscription: { endpoint: "http://invalid" } },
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
  for (const n of ["0190","0191","0193","0194","0195","0196","0197","0202","0205","0206","0209","0210","0211","0212","0213","0214","0215","0216","0216","0217","0218","0218","0219","0220","0220","0221","0221","0222","0222"]) {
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
    fn === "club_invitation_send" ? "select club_invitation_send($1,$2) v" : ["club_promo_delivery", "club_promo_links"].includes(fn)
      ? `select ${fn}($1,$2,$3) v`
      : "select club_inbox_promo($1,$2,$3,$4,$5) v",
    fn === "club_invitation_send" ? [a.p_actor, a.x] : ["club_promo_delivery", "club_promo_links"].includes(fn) ? [a.p_actor, a.op, a.x] : [a.p_actor, a.sess, a.rid, a.op, a.x],
  )).rows[0].v }) });
  const asClub = (command, extra = {}) => inbox(rpc(), { command, ...extra }, club, null);
  const asPlayer = () => inbox(rpc(), { operation: "steps", rivieraId: rid }, null, session);
  const visit = () => db.exec(`insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
 select gen_random_uuid(),id,official_player_key,verified_profile,riviera_id,'${club}','${club}','camera' from wallet_credentials`);

  assert.equal(await sql("has_function_privilege('authenticated','club_promo_cycles(uuid,text,jsonb)','execute')"), false);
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

  const group = "https://chat.whatsapp.com/CourtABC?mode=invite";
  const saved = await asClub("saveSteps", { steps: [
    { min_checkins: 2, reward_label: "Bebida gratis", eligibility: "ALL", status: "active", redeem_whatsapp_url: group },
    { min_checkins: 3, reward_label: "Reta gratis", eligibility: "BLACK", status: "active", redeem_whatsapp_url: "+52 555 987 6543" },
    { min_checkins: 4, reward_label: "Gorra", eligibility: "ALL", status: "paused" },
  ] });
  assert.equal(saved.steps.length, 3);
  assert.equal(await sql("has_function_privilege('authenticated','club_promo_links(uuid,text,jsonb)','execute')"), false);
  assert.equal(await sql("has_function_privilege('service_role','club_promo_links(uuid,text,jsonb)','execute')"), true);
  const reordered = [...saved.steps].reverse();
  reordered[0] = { ...reordered[0], redeem_whatsapp_url: "https://wa.me/message/ABCD" };
  reordered[2] = { ...reordered[2], redeem_whatsapp_url: undefined };
  await asClub("saveSteps", { steps: reordered });
  assert.deepEqual((await asClub("steps")).steps.map(s => s.redeem_whatsapp_url),
    [group, "https://wa.me/525559876543", "https://wa.me/message/ABCD"]);

  await visit();
  for (const invalid of [["javascript", "alert(1)"].join(":"), "data:text/plain,test", "file:///tmp/test", "https://wa.me.evil.com/12345678", "http://wa.me/12345678", "https://api.whatsapp.com/send?phone=bad"]) {
    await assert.rejects(asClub("saveSteps", { steps: [{ ...saved.steps[0], redeem_whatsapp_url: invalid }] }));
    await assert.rejects(asClub("saveSteps", { steps: saved.steps, whatsapp: invalid, redemption_whatsapp: "" }));
  }
  await asClub("saveSteps", { steps: saved.steps, whatsapp: "+52 (555) 123-4567", redemption_whatsapp: "" });
  assert.equal((await asPlayer()).clubs[0].whatsapp, "525551234567");
  await asClub("saveSteps", { steps: saved.steps, whatsapp: "https://wa.me/525551234567",
    redemption_whatsapp: "https://api.whatsapp.com/send?phone=525559999999&text=old" });
  assert.equal((await asPlayer()).clubs[0].whatsapp, "525551234567");
  assert.equal((await asClub("steps")).steps[2].redeem_whatsapp_url, null);
  await asClub("rule", { minimum: 1 });
  const offer = { rid: " " + rid.toLowerCase(), body: "Hola Ana, disfruta de {promocion}.",
    perk: { type: "courtesy", eligibility: "BLACK", until: "2099-12-01", label: "Cancha gratis" } };
  assert.equal((await asClub("send", { ...offer, rid: "RIV-99999999" })).unavailable, true);
  assert.equal((await asClub("send", offer)).ok, true);
  const visible = async () => (await sql("club_inbox_card($1,$2,'inbox','{}')", session, rid)).messages;
  const [msg] = await visible();
  assert.match(msg.body, /Hola Ana, disfruta de Cancha gratis/);
  const [personal] = (await asPlayer()).personal;
  assert.equal(personal.perk.unlocked, false);
  assert.equal(personal.whatsapp, "525559999999");
  assert.equal(await sql("club_promo_delivery($1,'revoke',$2)", p, { id: msg.id }), null);
  const log = () => sql("club_invitation_log($1,null,null)", club);
  assert.equal((await log()).items.length, 1);
  const invalidations = [];
  await inbox({
    ...rpc(),
    channel: topic => ({ httpSend: async (event, payload) => invalidations.push({ topic, event, payload }) }),
    removeChannel: async () => {},
  }, { command: "revoke", id: msg.id }, club, null);
  assert.deepEqual(invalidations, [{ topic: "club-promos-" + club, event: "refresh", payload: {} }]);
  assert.deepEqual((await log()).items, []);
  assert.deepEqual(await visible(), []);
  assert.deepEqual((await asPlayer()).personal, []);
  assert.deepEqual((await asPlayer()).revoked, [msg.id]);
  const stale = await inbox({
    rpc: async () => ({ data: {
      clubs: [], plan: "BLACK", revoked: [msg.id],
      personal: [{ id: msg.id, body: msg.body, name: "Club" }],
    } }),
  }, { operation: "steps", rivieraId: rid }, null, session);
  assert.deepEqual(stale.personal, []);
  assert.equal(await sql("club_inbox_card($1,$2,'accept',$3)", session, rid, { id: msg.id }), null);
  assert.equal(await sql("has_function_privilege('authenticated','club_promo_delivery(uuid,text,jsonb)','execute')"), false);
  assert.equal(await sql("has_function_privilege('authenticated','club_invitation_send(uuid,jsonb)','execute')"), false);
  const retry = { ...offer, request_id: randomUUID() };
  const pair = await Promise.all([asClub("send", retry), asClub("send", retry)]);
  assert.deepEqual(pair.map(r => r.push).sort(), ["off", "replayed"]);
  assert.equal((await visible()).length, 1);
  for (let i = 0; i < 10; i++) assert.equal((await asClub("send", offer)).ok, true);
  assert.equal((await visible()).length, 10);
  assert.equal((await log()).more, true);
  assert.equal((await asClub("send", {rid,body:"Hola {promocion}",minimum:1,promo_version:randomUUID()})).unavailable, true);
  await sql("club_inbox_promo(null,$1,$2,'preferences',$3)", session, rid,
    { club, invitations:false, email:false, phone:false });
  assert.equal((await asClub("send", offer)).unavailable, true);
  await sql("club_inbox_promo(null,$1,$2,'preferences',$3)", session, rid,
    { club, invitations:true, email:false, phone:false });
  let mine = await asPlayer();
  assert.equal(mine.clubs[0].steps[0].redeem_whatsapp_url, null);
  assert.equal(mine.clubs[0].visits, 1);
  assert.equal(mine.clubs[0].claims.length, 0, "con 1 visita aún no desbloquea nada");
  await visit();
  mine = await asPlayer();
  assert.equal(mine.clubs[0].steps[0].redeem_whatsapp_url, group);
  assert.equal(mine.clubs[0].claims[0].redeem_whatsapp_url, group);
  assert.equal(mine.clubs[0].steps[1].redeem_whatsapp_url, null);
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
  assert.equal(pending.min_checkins, 2);
  assert.equal(pending.reward_label, "Bebida gratis");
  const other = await sql("(select id from users where id<>$1 and id<>$2 limit 1)", club, p);
  await sql("wallet_network($1,$2,$3)", p, "grant", { club: other, enabled: true });
  const otherClub = (command, extra = {}) => inbox(rpc(), { command, ...extra }, other, null);
  await otherClub("saveSteps", { steps: [{ min_checkins: 1, reward_label: "Agua", status: "active", eligibility: "ALL" }] });
  await db.exec(`insert into wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
    select gen_random_uuid(),id,official_player_key,verified_profile,riviera_id,'${other}','${other}','camera' from wallet_credentials`);
  const otherId = (await otherClub("claims")).claims[0].id;
  await assert.rejects(otherClub("redeem", { claim: pending.id }));
  assert.equal(pending.checkins, 3);
  assert.equal(pending.status, "unlocked");
  assert.equal("name" in pending, false);
  const [redeemed, duplicate] = await Promise.all([1,2].map(() => asClub("redeem", { claim: pending.id })));
  assert.deepEqual(redeemed, duplicate);
  assert.equal(redeemed.status, "redeemed");
  assert.equal(redeemed.next_cycle_index, 2);
  assert.equal(redeemed.checkins_consumed, 2);
  assert.equal(redeemed.reward_label, "Bebida gratis");
  assert.equal((await otherClub("claims")).claims[0].id, otherId);
  const venue = async () => (await asPlayer()).clubs.find(v => v.club === club);
  const state = async () => (await venue()).steps.find(step => step.id === drink.id);
  assert.equal((await venue()).visits, 3);
  assert.equal((await state()).checkins, 0);
  assert.equal((await state()).cycle_index, 2);
  assert.equal((await state()).status, "locked");
  assert.equal((await venue()).steps[1].status, "unlocked");
  assert.equal((await asClub("claims")).recent.length, 1);
  await visit();
  assert.equal((await state()).checkins, 1);
  await visit();
  const again = (await asClub("claims")).claims.find(item => item.step === drink.id);
  assert.notEqual(again.id, pending.id);
  assert.equal(again.reward_label, "Otra cosa");
  assert.equal(again.cycle_index, 2);
  await db.exec(`update wallet_visits set voided_at=now(),voided_by='${club}' where id=(
    select id from wallet_visits where club='${club}' order by visited_at desc limit 1)`);
  await assert.rejects(asClub("redeem", {claim: again.id}));
  assert.equal((await state()).checkins, 1);
  await visit();
  const valid = (await asClub("claims")).claims.find(item => item.step === drink.id);
  assert.notEqual(valid.id, again.id);
  await asClub("redeem", {claim:valid.id});
  assert.equal((await state()).checkins, 0);
  assert.equal((await asClub("claims")).recent.length, 2);
  assert.equal(await sql("has_table_privilege('authenticated','club_promo_redemptions','select')"), false);
  assert.equal(await sql("has_function_privilege('service_role','club_promo_settings_0216(uuid,text,jsonb)','execute')"), false);
  assert.deepEqual(await sql("club_promo_steps_club($1,$2,$3)", club, "redeem", {claim:pending.id}), redeemed);
  assert.equal(await sql("(select count(*)::int from club_promo_redemptions where status='redeemed')"), 2);
  assert.equal(await sql("(select count(*)::int from wallet_visits where club=$1)", club), 6);
  assert.ok(redeemed.redeemed_at);
  assert.equal((await asClub("redeem", { claim: pending.id })).redeemed_at, redeemed.redeemed_at, "canje idempotente");
  await assert.rejects(asClub("redeem", { claim: randomUUID() }));
  assert.equal((await db.query("select count(*)::int n from rating_historial")).rows[0].n, 0, "las promociones no tocan el rating");

  const water = (await otherClub("steps")).steps[0];
  const beforePause = await otherClub("steps");
  await assert.rejects(asClub("saveSteps", { change: { id: water.id, action: "remove" } }));
  const signals = [];
  const broadcaster = {
    ...rpc(),
    channel: topic => ({ httpSend: async (event, payload) => signals.push({ topic, event, payload }) }),
    removeChannel: async () => {},
  };
  await inbox(broadcaster, { command: "saveSteps", change: { id: water.id, action: "pause" } }, other, null);
  assert.deepEqual(signals, [{ topic: "club-promos-" + other, event: "refresh", payload: {} }]);
  assert.equal((await otherClub("steps")).steps[0].status, "paused");
  assert.equal((await asPlayer()).clubs.some(v => v.club === other), false);
  assert.equal((await otherClub("claims")).claims.some(claim => claim.id === otherId), false, "pausar retira el canje pendiente");
  assert.equal(await sql("(select count(*)::int from wallet_visits where club=$1 and voided_at is null)", other), 1);
  await assert.rejects(otherClub("redeem", { claim: otherId }));
  assert.ok(await venue());
  await otherClub("saveSteps", { steps: beforePause.steps });
  assert.equal((await asPlayer()).clubs.find(v => v.club === other).claims[0].id, otherId);
  assert.equal((await otherClub("claims")).claims.some(claim => claim.id === otherId), true, "reactivar devuelve el canje si sigue elegible");
  await otherClub("saveSteps", { change: { id: water.id, action: "remove" } });
  assert.deepEqual((await otherClub("steps")).steps, []);
  assert.equal((await asPlayer()).clubs.some(v => v.club === other), false);
  assert.equal((await otherClub("claims")).claims.some(claim => claim.id === otherId), false, "quitar retira el canje pendiente");
  assert.equal(await sql("(select count(*)::int from wallet_visits where club=$1 and voided_at is null)", other), 1);
  assert.equal((await asClub("claims")).recent.length, 2);
  assert.equal((await otherClub("claims")).recent.length, 0);

  const mexicoDay = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() + offset * 86400000));
  await otherClub("saveSteps", { steps: [{
    min_checkins: 1, reward_label: "Gorra", status: "active", eligibility: "ALL",
    starts_at: mexicoDay(1), ends_at: mexicoDay(4),
  }] });
  const upcoming = (await asPlayer()).clubs.find((v) => v.club === other);
  assert.equal(upcoming.steps[0].reward_label, "Gorra", "el jugador ve el escalón activo aunque la vigencia empiece después");
  assert.equal(upcoming.steps[0].status, "locked");
  assert.equal(upcoming.claims.some((claim) => claim.reward_label === "Gorra"), false, "no se desbloquea antes de starts_at");
  await db.exec(`update club_promo_steps set starts_at=now()-interval '2 days', ends_at=now()-interval '1 hour' where club='${other}'`);
  assert.equal(((await asPlayer()).clubs.find((v) => v.club === other)?.steps || []).length, 0, "un escalón vencido no se muestra");
});

test("Inscripción · descarta datos de contacto y destinos ajenos a la convocatoria", () => {
  const { payload } = require("./enrollments");
  const row = { id: randomUUID(), cta_url: "/jugar/domingo", subscription: { endpoint: "private" } };
  for (const name of ["Nombre Apellido", "correo@example.org", "+52 5555555555", "RIV-12345678", "token_abcdef123456"]) {
    const notice = payload({ ...row, title: "Has sido inscrito en " + name + " · Americano" });
    assert.equal(notice.title, "Has sido inscrito en una convocatoria");
    assert.equal("subscription" in notice, false);
  }
  for (const cta_url of ["/jugar/..", "/mi-riviera-card/RIV-12345678", "https://example.org", "/jugar/test?token=private"]) {
    assert.equal(payload({ ...row, cta_url }), null);
  }
});

test("La tarjeta utiliza las RPC deportivas solo para operaciones del titular", async t => {
  const original = process.env;
  process.env = { ...original, RIVIERA_ENROLLMENTS:"true" };
  t.after(() => { process.env = original; });
  const rid = "RIV-12345678", id = randomUUID();
  const calls = [];
  const db = { rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: { messages: [], enrollments: [{ id }], pushOff: true } };
  }};
  const result = await inbox(db, {operation:"inbox",rivieraId:rid}, null,"session");
  assert.equal(result.enrollments[0].id,id);
  assert.equal(result.pushOff,true);
  await inbox(db, {operation:"hide",rivieraId:rid,id,enrollment:true},null,"session");
  await inbox(db, {operation:"read",rivieraId:rid,id},null,"session");
  assert.deepEqual(calls.map(c => c.name),["card_enrollment_inbox","card_enrollment_inbox","club_inbox_promo"]);
  assert.equal(calls[1].args.x.id,id);
});

test("canje y share-og rechazan destinos ajenos a las rutas permitidas", async () => {
  const { redeemHref } = require("../../src/lib/redeemWhatsapp");
  const shareOg = require("../share-og");
  // eslint-disable-next-line no-script-url -- entrada negativa, nunca se navega.
  for (const dest of ["javascript:void(0)", "//example.org", "https://example.org/"]) {
    assert.equal(redeemHref(dest, null, "Canje"), null);
    assert.equal(redeemHref(null, dest, "Canje"), null);
    const res = { end() {} };
    await shareOg({ query: { dest } }, res);
    assert.equal(res.statusCode, 404);
  }
});
