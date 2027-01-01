const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const sharp = require("sharp");
const wallet = require("../wallet");
const apple = require("./apple");
const { hash, decrypt } = require("./core");

test("API local con transporte Supabase de prueba: sesión, límites, tarea y protocolo de dispositivos", async (t) => {
  const id = randomUUID(),
    rivieraId = "RIV-23456789";
  const origin = "https://wallet.example.org";
  const storage = "https://tttttttttttttttttttt.supabase.co";
  const avatar =
    storage +
    "/storage/v1/object/public/jugadores-avatars/" +
    randomUUID() +
    "/" +
    randomUUID() +
    ".jpg?v=8";
  let downloads = 0;
  Object.assign(process.env, {
    WALLET_ORIGIN: origin,
    WALLET_SECRET_BASE64: randomBytes(32).toString("base64"),
    WALLET_WORKER_SECRET: randomBytes(32).toString("hex"),
    SUPABASE_URL: storage,
    SUPABASE_SERVICE_ROLE_KEY: "test",
    APPLE_WALLET_TEAM_ID: "test",
    WALLET_LEGACY_PROVIDERS: "true",
    APPLE_WALLET_PASS_TYPE: "pass.org.example.test",
    APPLE_WALLET_CERT_BASE64: "test",
    APPLE_WALLET_KEY_BASE64: "test",
    APPLE_WALLET_WWDR_BASE64: "test",
  });
  let session,
    device,
    qrAllowed = true,
    allowed = true;
  t.mock.method(global, "fetch", async (input, opts) => {
    const url = new URL(input);
    assert.equal(url.origin, storage);
    if (url.href === avatar) {
      downloads++;
      const pixels = Buffer.alloc(3 * 64 * 64, 100);
      const image = await sharp(pixels, {
        raw: { width: 64, height: 64, channels: 3 },
      })
        .jpeg()
        .toBuffer();
      return new Response(image, { headers: { "Content-Type": "image/jpeg" } });
    }
    const path = url.pathname.split("/").pop();
    const payload = opts.body ? JSON.parse(opts.body) : {};
    if (path === "wallet_logout") {
      assert.deepEqual(payload, { p_session: session });
      return new Response(null, { status: 204 });
    }
    if (path === "check_rate_limit") {
      const qr = payload.p_max_requests === 10 && payload.p_window_seconds === 60;
      return Response.json({ allowed: allowed && (!qr || qrAllowed) });
    }
    if (path === "membership_player") {
      assert.equal(payload.p_session, session);
      assert.equal(payload.p_rid, rivieraId);
      return Response.json({ plan: "ID", selected: true });
    }
    if (path === "card_black_coaching") {
      assert.deepEqual(payload, { p_session: session, p_rid: rivieraId });
      return Response.json([]);
    }
    if (path === "membership_card29") {
      assert.equal(payload.p_session, session);
      assert.equal(payload.p_rid, rivieraId);
      return Response.json({
        rid: rivieraId,
        name: "Prueba",
        matches: 0,
        registration: null,
      });
    }
    if (path === "wallet_claim") return Response.json(null);
    if (path === "wallet_activate") {
      session = payload.p_session;
      return Response.json(id);
    }
    if (path === "wallet_profile" || path === "wallet_network_profile")
      return Response.json({
        rid: rivieraId,
        name: "Prueba",
        category: "open",
        gender: null,
        rank: null,
        photo: avatar,
      });
    if (path === "wallet_credentials") {
      const requested = url.searchParams.get("riviera_id");
      if (requested && requested !== "eq." + rivieraId) return Response.json([]);
      if (url.searchParams.get("session_hash") !== "eq." + session)
        return Response.json([]);
      return Response.json([
        {
          id,
          riviera_id: rivieraId,
          activated_at: "2026-01-01T00:00:00Z",
          selected_at: "2026-01-01T00:00:00Z",
          revoked_at: null,
          wallet_devices: [{ count: 0 }],
          wallet_passes: [],
        },
      ]);
    }
    if (path === "wallet_compact")
      return Response.json({
        state: { plan: "ID", selected: true },
        card: { rid: rivieraId, name: "Prueba" },
      });
    if (path === "wallet_devices") {
      if (opts.method === "POST") device = payload;
      if (opts.method === "DELETE") device = null;
      return Response.json(device ? [{ credential: id }] : []);
    }
    if (path === "wallet_passes")
      return Response.json([
        { credential: id, changed_at: "2026-01-01T00:00:00Z" },
      ]);
    throw new Error("Solicitud inesperada");
  });
  async function send(
    body,
    headers = {},
    url = "/api/wallet",
    method = "POST",
  ) {
    const req = {
      body,
      method,
      url,
      headers: { origin, "content-type": "application/json", ...headers },
    };
    const res = {
      code: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      status(n) {
        this.code = n;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
      end() {
        return this;
      },
    };
    await wallet(req, res);
    return res;
  }
  process.env.REACT_APP_RIVIERA_WALLET_PILOT = "false";
  process.env.WALLET_PILOT_PROJECT_REF = "";
  process.env.WALLET_PILOT_IDS = "";
  process.env.WALLET_MODE = "off";
  assert.equal((await send({ action: "view", rivieraId })).code, 404);
  process.env.WALLET_MODE = "on";
  assert.equal((await send({ action: "view", rivieraId })).code, 401);
  assert.equal((await send({ action: "list", admin: true })).code, 401);
  assert.equal((await send({ action: "worker" })).code, 401);
  const ok = await send(
    { action: "worker" },
    { authorization: "Bearer " + process.env.WALLET_WORKER_SECRET },
  );
  assert.deepEqual(ok.body, { failed: 0, processed: 0 });
  assert.equal(
    (
      await send(
        {},
        {},
        "/api/wallet-pass/v1/passes/" + apple.passType() + "/" + id,
        "GET",
      )
    ).code,
    401,
  );
  assert.equal(downloads, 0);
  process.env.WALLET_MODE = "pilot";
  assert.equal((await send({ action: "view", rivieraId })).code, 503);
  Object.assign(process.env, {
    REACT_APP_SUPABASE_URL: storage,
    WALLET_PILOT_PROJECT_REF: "t".repeat(20),
    REACT_APP_RIVIERA_WALLET: "false",
    WALLET_PILOT_IDS: "",
    VERCEL_ENV: "preview",
    WALLET_PILOT_GOOGLE_PHOTOS: "false",
  });
  const attempt = { action: "activate", rivieraId, code: "c".repeat(32) };
  assert.equal((await send(attempt)).code, 403);
  process.env.WALLET_PILOT_IDS = "RIV-99999999";
  assert.equal((await send(attempt)).code, 403);
  assert.equal(session, undefined);
  process.env.WALLET_PILOT_IDS = rivieraId;
  assert.equal(
    (await send({ action: "activate", rivieraId, code: "a".repeat(64) })).code,
    403,
  );
  const active = await send(
    { action: "activate", rivieraId },
    { cookie: "__Host-wallet-pair=" + "b".repeat(32) },
  );
  const cookie = active.headers["Set-Cookie"];
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  assert.equal(hash(cookie.split(";")[0].split("=")[1]), session);
  const view = await send({ action: "view", rivieraId }, { cookie });
  assert.equal(view.body.card.rid, rivieraId);
  const auth = await send({ action: "authenticity", qr: view.body.card.qr });
  assert.deepEqual(auth.body, { active: true, url: view.body.card.url });
  assert.equal(
    (await send({ action: "authenticity", qr: view.body.card.qr + "0" })).code,
    403,
  );
  assert.equal(view.body.googlePortrait, false);
  process.env.WALLET_PILOT_IDS = "";
  assert.equal(
    (await send({ action: "view", rivieraId }, { cookie })).code,
    403,
  );
  assert.equal(
    (await send({ action: "issue", rivieraId, provider: "google" }, { cookie }))
      .code,
    403,
  );
  process.env.WALLET_PILOT_IDS = rivieraId;
  assert.equal(view.body.card.branch, null);
  assert.equal(downloads, 1);
  assert.match(view.body.card.photo, /^data:image\/jpeg;base64,/);
  assert.ok(!JSON.stringify(view.body).includes(storage));
  assert.equal(view.headers["Cache-Control"], "private, no-store, no-cache, must-revalidate, max-age=0");
  assert.equal(view.headers.Pragma, "no-cache");
  const route =
    "/api/wallet-pass/v1/devices/device1/registrations/" + apple.passType();
  const headers = { authorization: "ApplePass " + apple.authToken(id) };
  const token = { pushToken: randomBytes(32).toString("hex") };
  assert.equal((await send(token, {}, route + "/" + id)).code, 401);
  assert.equal((await send(token, headers, route + "/" + id)).code, 201);
  assert.equal(decrypt(device.encrypted_push), token.pushToken);
  assert.equal((await send(token, headers, route + "/" + id)).code, 200);
  const rewritten = "/api/wallet?walletPath=" + encodeURIComponent(route.split("/v1/")[1]);
  assert.equal((await send(token, {}, rewritten + "%2F" + id)).code, 401);
  assert.equal((await send(token, headers, rewritten + "%2F" + id)).code, 200);
  const updates = await send({}, {}, route, "GET");
  assert.deepEqual(updates.body.serialNumbers, [id]);
  assert.deepEqual((await send({}, {}, rewritten, "GET")).body, updates.body);
  assert.equal((await send({}, {}, rewritten + "&passesUpdatedSince=" + updates.body.lastUpdated, "GET")).code, 204);
  assert.equal(
    (
      await send(
        {},
        {},
        route + "?passesUpdatedSince=" + updates.body.lastUpdated,
        "GET",
      )
    ).code,
    204,
  );
  assert.equal((await send({}, headers, route + "/" + id, "DELETE")).code, 200);
  assert.equal(device, null);
  assert.equal(downloads, 1);
  process.env.RIVIERA_MEMBERSHIPS = "true";
  process.env.RIVIERA_PAYMENTS = "false";
  const statusNoCookie = await send({ action: "status", rivieraId });
  assert.equal(statusNoCookie.code, 200);
  assert.equal(statusNoCookie.body.hasSession, false);
  const statusWithCookie = await send(
    { action: "status", rivieraId },
    { cookie },
  );
  assert.equal(statusWithCookie.code, 200);
  assert.equal(statusWithCookie.body.hasSession, true);
  assert.deepEqual((await send({ action: "session" })).body, { active: false });
  assert.deepEqual(
    (await send({ action: "session" }, { cookie: "__Host-riviera-wallet=otro" })).body,
    { active: false },
  );
  const owner = await send({ action: "session", rivieraId: "RIV-99999999" }, { cookie });
  assert.deepEqual(owner.body, { active: true, rivieraId });
  assert.ok(!/@|email|phone|telefono/i.test(JSON.stringify(owner.body)));
  assert.equal(
    (await send({ action: "session" }, { cookie, origin: "https://evil.example" })).code,
    403,
  );
  const coaching = { action: "coaching", rivieraId, jugadorId: "ignored" };
  const logout = { action: "logout" };
  assert.equal((await send(logout)).code, 401);
  assert.equal((await send(logout, { cookie, origin: "https://other.invalid" })).code, 403);
  const globalLogout = await send(logout, { cookie });
  assert.equal(globalLogout.code, 200);
  assert.deepEqual(globalLogout.body, { ok: true });
  assert.match(globalLogout.headers["Set-Cookie"], /Max-Age=0/);
  assert.match(globalLogout.headers["Cache-Control"], /private, no-store/);
  assert.equal((await send({ ...logout, rivieraId }, { cookie })).code, 200);
  assert.equal((await send(coaching)).code, 401);
  delete process.env.RIVIERA_BLACK_COACHING;
  assert.equal((await send(coaching, { cookie })).code, 503);
  process.env.RIVIERA_BLACK_COACHING = "true";
  assert.deepEqual((await send(coaching, { cookie })).body, { records: [] });
  delete process.env.RIVIERA_BLACK_COACHING;
  const web = await send({ action: "view", rivieraId }, { cookie });
  assert.equal(web.code, 200);
  assert.equal(web.body.card.qr, undefined);
  const refresh = { action: "refreshQr", rivieraId };
  assert.equal((await send(refresh)).code, 401);
  const another = { ...refresh, rivieraId: "RIV-99999999" };
  assert.equal((await send(another, { cookie })).code, 403);
  process.env.WALLET_PILOT_IDS = [rivieraId, another.rivieraId].join(",");
  assert.equal((await send(another, { cookie })).code, 401);
  process.env.WALLET_PILOT_IDS = rivieraId;
  qrAllowed = false;
  const throttled = await send(refresh, { cookie });
  assert.equal(throttled.code, 429);
  assert.equal(throttled.body.qr, undefined);
  qrAllowed = true;
  assert.match((await send({action:"refreshQr",rivieraId},{cookie})).body.qr,/^RO2\./);
  assert.equal(web.body.available, undefined);
  assert.equal(
    (await send({ action: "order", rivieraId }, { cookie })).code,
    400,
  );
  const appleDisabled = await send(
    { action: "issue", rivieraId, provider: "apple" },
    { cookie },
  );
  assert.equal(appleDisabled.code, 503);
  assert.deepEqual(appleDisabled.body, { error: "not_configured" });
  const unconfigured = await send(
    { action: "issue", rivieraId, provider: "google" },
    { cookie },
  );
  assert.equal(unconfigured.code, 503);
  assert.deepEqual(unconfigured.body, { error: "not_configured" });
  assert.equal(
    (await send({ action: "issue", rivieraId, provider: "google" }, {})).code,
    401,
  );
  assert.equal(
    (
      await send(
        { action: "issue", rivieraId, provider: "google" },
        { cookie: "__Host-riviera-wallet=sesion-vencida" },
      )
    ).code,
    401,
  );
  assert.equal((await send({ action: "worker" })).code, 404);
  assert.equal((await send({}, headers, route, "GET")).code, 404);
  assert.equal((await send({}, headers, rewritten, "GET")).code, 404);
  assert.equal(
    (
      await send(
        { action: "memberships", admin: true, operation: "gift" },
        { cookie },
      )
    ).code,
    401,
  );
  allowed = false;
  assert.equal(
    (await send({ action: "view", rivieraId }, { cookie })).code,
    429,
  );
});
