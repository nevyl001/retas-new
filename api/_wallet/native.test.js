const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { compact, available } = require("./native");
const { readToken } = require("./membership");
test("El identificador estático no autoriza una visita ni divulga identidad", async () => {
  Object.assign(process.env, {
    WALLET_SECRET_BASE64: randomBytes(32).toString("base64"),
    WALLET_ORIGIN: "https://example.org",
    RIVIERA_MEMBERSHIPS: "true",
    WALLET_MODE: "on",
    WALLET_SYNC_READY: "false",
  });
  assert.deepEqual(available(), { google: false, apple: false });
  const id = randomUUID(),
    rid = "RIV-00000011";
  let plan = "ID";
  const db = {
    rpc: async () => ({
      data: {
        card: {
          name: "Prueba",
          rid,
          registration: { name: "Club", position: 4 },
          rank: 7,
        },
        state: { plan, selected: true, remaining: 9 },
      },
    }),
  };
  const before = await compact(db, id, "google");
  assert.equal(before.ranking, "#4");
  assert(!before.qr.includes(id) && !before.qr.includes(rid));
  await assert.rejects(readToken(db, before.qr), /invalid_qr/);
  plan = "BLACK";
  const after = await compact(db, id, "google");
  assert.equal(after.ranking, "#7");
  assert.equal(before.qr, after.qr);
  assert.notEqual(after.qr, (await compact(db, id, "apple")).qr);
  assert.equal(
    await compact({ rpc: async () => ({ data: null }) }, id, "apple"),
    null,
  );
});
