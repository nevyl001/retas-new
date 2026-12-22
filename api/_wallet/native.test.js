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
    rpc: async (name) =>
      name === "wallet_network_profile"
        ? {
            data: {
              rid,
              name: "Prueba",
              rank: 7,
              category: "open",
              level: "avanzado",
              points: 920,
              wins: 14,
              losses: 6,
              draws: 1,
              clubs: [{ name: "Club", position: 3, clubId: "private" }],
            },
          }
        : {
            data: {
              card: {
                name: "Prueba",
                rid,
                registration: { name: "Club", position: 4 },
                rank: 7,
              },
              state: { plan, selected: true, remaining: 9, used: plan === "BLACK" ? 21 : 1, quota: plan === "BLACK" ? 30 : 10 },
            },
          },
  };
  const before = await compact(db, id, "google");
  assert.equal(before.ranking, "#4");
  assert(!before.qr.includes(id) && !before.qr.includes(rid));
  await assert.rejects(readToken(db, before.qr), /invalid_qr/);
  const essential = require("./google").buildObject("test", "class", before);
  assert.equal(essential.hexBackgroundColor, "#FFFFFF");
  assert.deepEqual(essential.imageModulesData, []);
  assert.equal(essential.subheader.defaultValue.value, rid + " · Check-ins: 1 / 10 · Restan 9");
  plan = "BLACK";
  const after = await compact(db, id, "google");
  assert.equal(after.ranking, "#7");
  const pass = require("./google").buildObject("test", "class", after);
  assert.notEqual(pass.hexBackgroundColor, essential.hexBackgroundColor);
  assert.deepEqual(pass.imageModulesData, []);
  assert.match(pass.logo.sourceUri.uri, /icon-512x512.png$/);
  assert.equal(
    pass.textModulesData.find((x) => x.id === "count").body,
    "21 / 30 · Restan 9",
  );
  assert.equal(
    pass.textModulesData.find((x) => x.id === "clubs").body,
    "Club · #3",
  );
  assert(!JSON.stringify(pass).includes("private"));
  assert(!before.sports);
  assert.equal(before.qr, after.qr);
  assert.notEqual(after.qr, (await compact(db, id, "apple")).qr);
  assert.equal(
    await compact({ rpc: async () => ({ data: null }) }, id, "apple"),
    null,
  );
});

test("Sincronización firmada, caducidad y rechazo de duplicados", async () => {
  const { authorizeWorker } = require("./worker");
  const secret = (process.env.WALLET_WORKER_SECRET =
    randomBytes(32).toString("hex"));
  const now = Date.now(),
    ts = Math.floor(now / 1000);
  const header =
    "Wallet " +
    ts +
    "." +
    require("node:crypto")
      .createHmac("sha256", secret)
      .update("riviera:worker:v1:" + ts)
      .digest("hex");
  const buckets = new Set();
  const db = {
    rpc: async (_, args) => {
      const allowed = !buckets.has(args.p_bucket_key);
      buckets.add(args.p_bucket_key);
      return { data: { allowed } };
    },
  };
  await assert.rejects(
    authorizeWorker(db, header, now + 46000),
    /unauthorized/,
  );
  await assert.rejects(authorizeWorker(db, header + "x", now), /unauthorized/);
  await authorizeWorker(db, header, now);
  await assert.rejects(authorizeWorker(db, header, now), /rate_limit/);
});
