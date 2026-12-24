const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const googleEnv = {
  WALLET_SECRET_BASE64: crypto.randomBytes(32).toString("base64"),
  WALLET_ORIGIN: "https://preview.example.org",
  RIVIERA_MEMBERSHIPS: "true",
  WALLET_MODE: "on",
  WALLET_SYNC_READY: "true",
  WALLET_WORKER_SECRET: crypto.randomBytes(32).toString("hex"),
  GOOGLE_WALLET_ISSUER_ID: "3388000000000000000",
  GOOGLE_WALLET_ACCOUNT_BASE64: Buffer.from(
    JSON.stringify({
      client_email: "wallet@preview.example.org",
      private_key_id: "preview",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
    }),
  ).toString("base64"),
  GOOGLE_WALLET_PUBLISHED: "true",
};
Object.assign(process.env, googleEnv);
delete process.env.WALLET_APPLE_ENABLED;

const native = require("./native");
const { processPass } = require("./service");

const credentialId = crypto.randomUUID();
const rid = "RIV-00000011";
const activeCredential = {
  id: credentialId,
  riviera_id: rid,
  activated_at: "2026-12-01T00:00:00Z",
  selected_at: "2026-12-01T00:00:00Z",
  revoked_at: null,
};
const state = (plan, extra = {}) => ({
  selected: true,
  plan,
  remaining: 9,
  gift: false,
  giftEnd: null,
  paidEnd: null,
  ...extra,
});

function fakeDb(member) {
  const finished = [];
  return {
    finished,
    rpc: async (name, args) => {
      if (name === "wallet_claim")
        return {
          data: [
            {
              lease: crypto.randomUUID(),
              credential: credentialId,
              provider: "google",
              changed_at: "v" + finished.length,
              fingerprint: member.fingerprint ?? null,
              installed: null,
            },
          ],
        };
      if (name === "wallet_compact")
        return {
          data: member.revoked
            ? null
            : {
                state: member.state,
                card: {
                  name: "Jugador de prueba",
                  rid,
                  registration: { name: "Club", position: 4 },
                  rank: 7,
                },
              },
        };
      if (name === "wallet_network_profile")
        return {
          data: {
            rid,
            name: "Jugador de prueba",
            rank: 7,
            category: "open",
            level: "avanzado",
            points: 920,
            wins: 14,
            losses: 6,
            draws: 1,
            clubs: [{ name: "Club", position: 3 }],
          },
        };
      if (name === "wallet_finish") {
        finished.push(args);
        member.fingerprint = args.p_hash;
        return { data: true };
      }
      throw new Error("rpc inesperada " + name);
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { revoked_at: member.revoked ? "2026-12-21T00:00:00Z" : null },
          }),
        }),
      }),
    }),
  };
}

function fakeGoogle() {
  const objects = new Map();
  const calls = [];
  global.fetch = async (url, options = {}) => {
    if (url.endsWith("/token")) return Response.json({ access_token: "preview" });
    calls.push((options.method || "GET") + " " + url.split("/v1/")[1]);
    if (!options.method || options.method === "GET")
      return objects.has(url)
        ? Response.json(objects.get(url))
        : new Response(null, { status: 404 });
    const body = JSON.parse(options.body);
    const key = options.method === "POST" ? url + "/" + body.id : url;
    objects.set(key, { ...objects.get(key), ...body });
    return Response.json(objects.get(key));
  };
  const object = () =>
    objects.get(
      "https://walletobjects.googleapis.com/walletobjects/v1/genericObject/" +
        googleEnv.GOOGLE_WALLET_ISSUER_ID +
        ".ro_" +
        credentialId,
    );
  return { calls, object };
}

test("not_configured explícito con nombres de variables y sin valores", () => {
  const saved = { ...process.env };
  try {
    delete process.env.GOOGLE_WALLET_ACCOUNT_BASE64;
    delete process.env.WALLET_SYNC_READY;
    const google = native.configuration("google");
    assert.equal(google.status, "not_configured");
    assert.deepEqual(google.missing, [
      "WALLET_SYNC_READY",
      "GOOGLE_WALLET_ACCOUNT_BASE64",
    ]);
    assert.ok(!JSON.stringify(google).includes(saved.GOOGLE_WALLET_ISSUER_ID));
    assert.equal(native.configuration("apple").status, "not_configured");
    assert.ok(native.configuration("apple").missing.includes("WALLET_APPLE_ENABLED"));
    assert.deepEqual(native.available(), { apple: false, google: false });
  } finally {
    Object.assign(process.env, saved);
  }
  assert.equal(native.configuration("google").status, "ready");
  assert.equal(native.available().apple, false);
});

test("canIssueNativeWallet: ambos planes, credencial activa y sesión del mismo Riviera ID", () => {
  const ok = (s, c = activeCredential, r = rid) =>
    native.canIssueNativeWallet({ state: s, credential: c, rid: r });
  assert.deepEqual(ok(state("BLACK")), { ok: true, reason: null });
  assert.equal(ok(state("ID")).ok, true);
  assert.equal(ok(state("unknown")).ok, false);
  assert.equal(
    ok(state("BLACK", { paidEnd: "2020-01-01T00:00:00Z" })).reason,
    "inactive",
  );
  assert.equal(ok(state("BLACK", { paidEnd: "2099-01-01T00:00:00Z" })).ok, true);
  assert.equal(ok(state("BLACK", { gift: true, giftEnd: null })).ok, true);
  assert.equal(ok(state("BLACK", { selected: false })).reason, "inactive");
  assert.equal(
    ok(state("BLACK"), { ...activeCredential, revoked_at: "2026-12-20T00:00:00Z" }).reason,
    "inactive",
  );
  assert.equal(ok(state("BLACK"), { ...activeCredential, activated_at: null }).reason, "inactive");
  assert.equal(ok(state("BLACK"), activeCredential, "RIV-99999999").reason, "inactive");
  assert.equal(ok(state("BLACK"), null).reason, "inactive");
});

test("walletAccess: estado único del CTA tras confirmar datos y titularidad", () => {
  const access = (s, c = activeCredential, r = rid) =>
    native.walletAccess({ state: s, credential: c, rid: r });
  const none = { apple: false, google: false };
  assert.deepEqual(access(state("BLACK"), null), { status: "inactive", providers: none });
  assert.equal(access(state("BLACK"), { ...activeCredential, activated_at: null }).status, "inactive");
  assert.equal(access(state("BLACK"), { ...activeCredential, revoked_at: "2026-12-20T00:00:00Z" }).status, "inactive");
  assert.equal(access(state("BLACK"), activeCredential, "RIV-99999999").status, "inactive");
  assert.deepEqual(access(state("BLACK"), { ...activeCredential, selected_at: null }), {
    status: "pending_confirmation",
    providers: none,
  });
  assert.equal(access(state("BLACK", { selected: false })).status, "pending_confirmation");
  assert.deepEqual(access(state("ID")), { status: "ready", providers: { apple: false, google: true } });
  assert.deepEqual(access(state("BLACK")), {
    status: "ready",
    providers: { apple: false, google: true },
  });
  const saved = process.env.GOOGLE_WALLET_PUBLISHED;
  try {
    delete process.env.GOOGLE_WALLET_PUBLISHED;
    assert.deepEqual(access(state("BLACK")), { status: "not_configured", providers: none });
    assert.equal(access(state("ID")).status, "not_configured");
    assert.equal(access(state("BLACK"), { ...activeCredential, selected_at: null }).status, "pending_confirmation");
  } finally {
    process.env.GOOGLE_WALLET_PUBLISHED = saved;
  }
});

const objectId = (link) =>
    JSON.parse(Buffer.from(link.split("/").pop().split(".")[1], "base64url")).payload
      .genericObjects[0].id;

test("emisión idempotente: mismo objeto, una sola alta y 409 si otra emisión tiene el turno", async () => {
  const google = fakeGoogle();
  const member = { state: state("BLACK") };
  const db = fakeDb(member);
  const first = await processPass(db, credentialId, "google", "sesion");
  const second = await processPass(db, credentialId, "google", "sesion");
  assert.equal(objectId(first.link), googleEnv.GOOGLE_WALLET_ISSUER_ID + ".ro_" + credentialId);
  assert.equal(objectId(first.link), objectId(second.link));
  assert.equal(google.calls.filter((c) => c.startsWith("POST genericObject")).length, 1);
  const checkIn = google.object().linksModuleData.uris.find((u) => u.id === "profile");
  assert.match(checkIn.uri, /\/mi-riviera-card\/RIV-00000011#check-in$/);
  assert.equal(checkIn.description, "Realizar check-in");
  const busy = { ...db, rpc: async (name, args) => (name === "wallet_claim" ? { data: [] } : db.rpc(name, args)) };
  await assert.rejects(processPass(busy, credentialId, "google", "sesion"), (e) => e.status === 409);
});

test("humo Google: ESSENTIAL y BLACK conservan el mismo pase firmado hasta su revocación", async () => {
  const google = fakeGoogle();
  const member = { state: state("ID") };
  const db = fakeDb(member);

  const essential = await processPass(db, credentialId, "google", "sesion");
  assert.equal(google.object().state, "ACTIVE");
  assert.equal(google.object().hexBackgroundColor, "#FFFFFF");

  // 2. Promovido a BLACK desde el admin: objeto ACTIVE y enlace Add to Google Wallet.
  member.state = state("BLACK", { paidEnd: "2099-01-01T00:00:00Z" });
  const issued = await processPass(db, credentialId, "google", "sesion");
  assert.equal(objectId(essential.link), objectId(issued.link));
  assert.match(issued.link, /^https:\/\/pay\.google\.com\/gp\/v\/save\/[\w.-]+$/);
  const [head, claims, sig] = issued.link.split("/").pop().split(".");
  assert.ok(
    crypto.verify("RSA-SHA256", Buffer.from(head + "." + claims), publicKey, Buffer.from(sig, "base64url")),
  );
  const payload = JSON.parse(Buffer.from(claims, "base64url"));
  assert.equal(payload.typ, "savetowallet");
  assert.deepEqual(payload.origins, ["preview.example.org"]);
  assert.equal(google.object().state, "ACTIVE");
  assert.ok(google.object().subheader.defaultValue.value.startsWith(rid + " · "));
  assert.equal(google.object().cardTitle.defaultValue.value, "RIVIERA BLACK");
  assert.ok(!google.object().barcode.value.includes(rid));

  // 3. Downgrade: la misma credencial conserva su acceso gratuito.
  member.state = state("ID");
  assert.deepEqual(await processPass(db), { installed: null });
  assert.equal(google.object().state, "ACTIVE");
  assert.equal(google.object().cardTitle.defaultValue.value, "RIVIERA ESSENTIAL");
  const last = db.finished.at(-1);
  assert.equal(last.p_error, null);
  assert.equal(last.p_terminal, false);
  const web = await native.compact(db, credentialId);
  assert.equal(web.card.rid, rid);
  assert.equal(web.state.plan, "ID");

  // Idempotente: una segunda pasada no vuelve a escribir en Google.
  const writes = google.calls.filter((c) => !c.startsWith("GET")).length;
  await processPass(db);
  assert.equal(google.calls.filter((c) => !c.startsWith("GET")).length, writes);
  assert.equal(db.finished.at(-1).p_error, null);

  // Revocación de la credencial: inactivo y terminal.
  member.revoked = true;
  member.fingerprint = null;
  await processPass(db);
  assert.equal(google.object().state, "INACTIVE");
  assert.equal(db.finished.at(-1).p_terminal, true);
  assert.equal(db.finished.at(-1).p_error, null);
});
