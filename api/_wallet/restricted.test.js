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
