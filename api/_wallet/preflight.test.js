const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, generateKeyPairSync } = require("node:crypto");
const { preflight } = require("../../scripts/wallet-preflight.cjs");
const ref = "t".repeat(20);
const origin = "https://piloto.example.org";
const fake = () => randomBytes(32).toString("base64");
function fixture() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = {
    type: "service_account",
    client_email: "test@pilot.iam.gserviceaccount.com",
    private_key_id: "test",
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
  };
  return {
    REACT_APP_SUPABASE_URL: "https://" + ref + ".supabase.co",
    SUPABASE_URL: "https://" + ref + ".supabase.co",
    REACT_APP_SUPABASE_ANON_KEY: "sb_publishable_" + fake(),
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_" + fake(),
    WALLET_ORIGIN: origin,
    WALLET_SECRET_BASE64: fake(),
    WALLET_WORKER_SECRET: fake(),
    GOOGLE_WALLET_ISSUER_ID: "12345",
    GOOGLE_WALLET_ACCOUNT_BASE64: Buffer.from(JSON.stringify(account)).toString(
      "base64",
    ),
  };
}
test("preflight de piloto sin conexiones, referencias cruzadas ni secretos en diagnósticos", (t) => {
  const network = t.mock.method(global, "fetch", () => {
    throw Error("red inesperada");
  });
  const env = fixture();
  const run = (patch) => preflight({ ...env, ...patch }, "google", origin, ref);
  assert.deepEqual(run({}), []);
  for (const patch of [
    { VERCEL_ENV: "production" },
    { WALLET_MODE: "on" },
    { REACT_APP_RIVIERA_WALLET: "true" },
    { SUPABASE_URL: "https://other.supabase.co" },
    { WALLET_ORIGIN: "https://otro.example.org" },
    { REACT_APP_TEST: env.WALLET_SECRET_BASE64 },
    { REACT_APP_SUPABASE_ANON_KEY: env.SUPABASE_SERVICE_ROLE_KEY },
    { WALLET_WORKER_SECRET: env.WALLET_SECRET_BASE64 },
    { WALLET_WORKER_BATCHES: "51" },
    { GOOGLE_WALLET_ACCOUNT_BASE64: fake() },
    { WALLET_SECRET_BASE64: fake().slice(2) },
  ]) {
    const errors = run(patch);
    assert.ok(errors.length > 0);
    for (const secret of Object.values(patch))
      if (secret.length > 20) assert.ok(!errors.join("").includes(secret));
  }
  assert.ok(
    preflight(env, "apple", origin, ref).some((e) => e.includes("WWDR")),
  );
  assert.equal(network.mock.callCount(), 0);
});
test("rechaza el proyecto público conocido incluso si la configuración coincide", () => {
  const production = "giswxhmjgjepoobdoljb";
  const url = "https://" + production + ".supabase.co";
  const env = { ...fixture(), SUPABASE_URL: url, REACT_APP_SUPABASE_URL: url };
  assert.ok(
    preflight(env, "google", origin, production).some((e) =>
      e.includes("producción"),
    ),
  );
});

test("preflight de Apple distingue equipo, UID y clave con una cadena sintética en memoria", () => {
  const forge = require("node-forge");
  const issuer = forge.pki.rsa.generateKeyPair(2048);
  const signer = forge.pki.rsa.generateKeyPair(2048);
  const team = "TESTTEAM01";
  const passType = "pass.org.example.pilot";
  function certificate(keys, fields, parent) {
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = parent ? "02" : "01";
    cert.validity.notBefore = new Date(Date.now() - 3600000);
    cert.validity.notAfter = new Date(Date.now() + 3600000);
    cert.setSubject(fields);
    cert.setIssuer((parent || cert).subject.attributes);
    cert.setExtensions([{ name: "basicConstraints", cA: !parent }]);
    cert.sign(issuer.privateKey, forge.md.sha256.create());
    return cert;
  }
  const ca = certificate(issuer, [
    { name: "commonName", value: "Autoridad de laboratorio" },
  ]);
  const leaf = certificate(
    signer,
    [
      { name: "commonName", value: "Firmante de prueba" },
      { name: "organizationalUnitName", value: team },
      { type: "0.9.2342.19200300.100.1.1", value: passType },
    ],
    ca,
  );
  const encode = (text) => Buffer.from(text).toString("base64");
  const env = {
    ...fixture(),
    APPLE_WALLET_PASS_TYPE: passType,
    APPLE_WALLET_TEAM_ID: team,
    APPLE_WALLET_CERT_BASE64: encode(forge.pki.certificateToPem(leaf)),
    APPLE_WALLET_WWDR_BASE64: encode(forge.pki.certificateToPem(ca)),
    APPLE_WALLET_KEY_BASE64: encode(
      forge.pki.privateKeyToPem(signer.privateKey),
    ),
  };
  const rejected = (patch) =>
    preflight({ ...env, ...patch }, "apple", origin, ref).some((e) =>
      e.includes("WWDR"),
    );
  assert.equal(rejected({}), false);
  assert.equal(rejected({ APPLE_WALLET_TEAM_ID: "OTROEQUIPO" }), true);
  assert.equal(rejected({ APPLE_WALLET_PASS_TYPE: passType + ".otro" }), true);
  assert.equal(
    rejected({
      APPLE_WALLET_KEY_BASE64: encode(
        forge.pki.privateKeyToPem(issuer.privateKey),
      ),
    }),
    true,
  );
});

test("piloto restringido a la base prevista y a códigos individuales válidos", () => {
  const env = {
    ...fixture(),
    WALLET_PILOT_PROJECT_REF: ref,
    WALLET_PILOT_IDS: "RIV-12345678",
  };
  assert.deepEqual(preflight(env, "google", origin, ref), []);
  for (const ids of ["", "*", "RIV-12345678,*"])
    assert.ok(
      preflight({ ...env, WALLET_PILOT_IDS: ids }, "google", origin, ref)
        .length,
    );
});
