const { test } = require("node:test");
const assert = require("node:assert/strict");
const { liveReady, admitted, context } = require("./pilot");
const { payments } = require("./membership");
test("El entorno de producción solo permite el piloto cerrado y sin cobros", async () => {
  const config = {
    VERCEL_ENV: "production",
    WALLET_MODE: "pilot",
    REACT_APP_RIVIERA_WALLET_PILOT: "true",
    RIVIERA_MEMBERSHIPS: "true",
    WALLET_ORIGIN: "https://appriviera.rivieraopen.com",
    REACT_APP_SUPABASE_URL: "https://giswxhmjgjepoobdoljb.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "unused",
  };
  assert.ok(liveReady(config));
  for (const unsafe of [
    { WALLET_MODE: "on" },
    { RIVIERA_PAYMENTS: "true" },
    { WALLET_LEGACY_PROVIDERS: "true" },
    { REACT_APP_RIVIERA_WALLET: "true" },
    { SUPABASE_URL: "https://other.invalid" },
    { WALLET_PILOT_IDS: "*" },
  ])
    assert.ok(!liveReady({ ...config, ...unsafe }));
  Object.assign(process.env, {
    RIVIERA_PRODUCTION_PILOT: "true",
    RIVIERA_PAYMENTS: "true",
    RIVIERA_CLIP_VERIFIED: "true",
  });
  assert.equal(payments(), false);
  const id = "RIV-00000011";
  assert.equal(admitted(id), false);
  await Promise.all(
    [[], [id]].map((ids) =>
      context.run({ ids }, async () => {
        await Promise.resolve();
        assert.equal(admitted(id), ids.includes(id));
      }),
    ),
  );
  assert.equal(admitted(id), false);
});
test("La ficha nacional solo puede leer el estado público, sin sesión ni otros parámetros", () => {
  const { browser } = require("./http");
  process.env.WALLET_ORIGIN = "https://appriviera.rivieraopen.com";
  process.env.RIVIERA_PRODUCTION_PILOT = "true";
  const headers = {
    "content-type": "application/json",
    origin: "https://www.rivieraopen.com",
  };
  const body = { action: "status", rivieraId: "RIV-12345678" };
  const req = { method: "POST", headers, body };
  assert.doesNotThrow(() => browser(req));
  for (const extra of [
    { cookie: "session" },
    { authorization: "Bearer test" },
    { origin: "https://otro.invalid" },
  ])
    assert.throws(() => browser({ ...req, headers: { ...headers, ...extra } }));
  for (const change of [
    { admin: true },
    { checkTransport: true },
    { action: "sendOtp" },
    { action: "view" },
    { action: "network" },
    { action: "memberships" },
    { rivieraId: "*" },
  ])
    assert.throws(() => browser({ ...req, body: { ...body, ...change } }));
});
