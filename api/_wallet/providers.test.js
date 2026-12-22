const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const sharp = require("sharp");
const forge = require("node-forge");
const {
  equal,
  encrypt,
  decrypt,
  verifyQr,
  profile,
  origin,
} = require("./core");
const apple = require("./apple");
const google = require("./google");
const { authorizeAdmin } = require("./service");
const { browser } = require("./http");

process.env.WALLET_SECRET_BASE64 = crypto.randomBytes(32).toString("base64");
process.env.WALLET_ORIGIN = "https://pruebas.example.org";
const id = crypto.randomUUID();
const job = { credential: id, changed: true };
const row = {
  rid: "RIV-10000000",
  name: "Nombre de prueba",
  category: "open",
  gender: "F",
  rank: 5,
};
const read = () => profile({ rpc: async () => ({ data: row }) }, id);

test("HMAC por finalidad, QR opaco y cifrado íntegro", async () => {
  const card = await read();
  assert.equal(verifyQr(card.qr), id);
  assert.ok(!card.qr.includes(row.rid));
  assert.ok(!card.qr.includes(row.name));
  assert.throws(() => verifyQr(card.qr + "0"), /invalid_qr/);
  assert.ok(!equal(apple.authToken(id), card.qr.split(".")[2]));
  const enc = encrypt("token");
  assert.equal(decrypt(enc), "token");
  assert.throws(() => decrypt(enc.slice(0, -8)));
});
test("rechaza origen externo, falta de sesión y cuenta sin rol maestro", async () => {
  assert.throws(
    () =>
      browser({
        method: "POST",
        headers: { origin: "https://externo.example" },
      }),
    /origin/,
  );
  await assert.rejects(authorizeAdmin({}, { headers: {} }), /unauthorized/);
  const db = {
    auth: { getUser: async () => ({ data: { user: { id } } }) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  };
  await assert.rejects(
    authorizeAdmin(db, { headers: { authorization: "Bearer test" } }),
    /forbidden/,
  );
});
test("Google Generic en doble de API: clase, alta, firma JWT, recuperación, actualización y baja", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  process.env.GOOGLE_WALLET_ISSUER_ID = "1234567";
  process.env.GOOGLE_WALLET_ACCOUNT_BASE64 = Buffer.from(
    JSON.stringify({
      client_email: "test@example.org",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
    }),
  ).toString("base64");
  const objects = new Map();
  const calls = [];
  let uploads = 0;
  const fetcher = async (url, options) => {
    assert.ok(
      url.startsWith("https://walletobjects.googleapis.com/") ||
        url.startsWith("https://oauth2.googleapis.com/"),
    );
    if (url.endsWith("/token")) return Response.json({ access_token: "test" });
    if (url.endsWith("/uploadPrivateImage")) {
      assert.equal(
        url,
        "https://walletobjects.googleapis.com/upload/walletobjects/v1/privateContent/1234567/uploadPrivateImage",
      );
      assert.equal(options.headers["Content-Type"], "image/jpeg");
      assert.equal((await sharp(options.body).metadata()).format, "jpeg");
      return Response.json({ privateImageId: "private-" + ++uploads });
    }
    calls.push(options.method);
    if (options.method === "GET")
      return objects.has(url)
        ? Response.json(objects.get(url))
        : new Response(null, { status: 404 });
    const body = JSON.parse(options.body);
    const key = options.method === "POST" ? url + "/" + body.id : url;
    objects.set(key, { ...objects.get(key), ...body });
    return Response.json(objects.get(key));
  };
  const card = await read();
  const { link } = await google.sync(job, card, true, fetcher);
  const [head, claims, sig] = link.split("/").pop().split(".");
  assert.ok(
    crypto.verify(
      "RSA-SHA256",
      Buffer.from(head + "." + claims),
      publicKey,
      Buffer.from(sig, "base64url"),
    ),
  );
  const payload = JSON.parse(Buffer.from(claims, "base64url"));
  assert.equal(payload.typ, "savetowallet");
  assert.equal(payload.payload.genericObjects[0].id, "1234567.ro_" + id);
  assert.equal(objects.size, 2);
  objects.get(Array.from(objects.keys())[1]).state = "active";
  await google.sync({ ...job, changed: false }, card, true, fetcher);
  assert.equal(calls.filter((v) => v === "POST").length, 2);
  assert.ok(!calls.includes("PATCH"));
  await google.sync(job, { ...card, name: "Actualizado" }, false, fetcher);
  const key = Array.from(objects.keys())[1];
  assert.equal(objects.get(key).header.defaultValue.value, "Actualizado");
  const cls = Array.from(objects.values())[0];
  assert.ok(
    JSON.stringify(cls).includes("object.imageModulesData['portrait']"),
  );
  const main = () => objects.get(key).imageModulesData[0].mainImage;
  assert.equal(
    main().sourceUri.uri,
    origin() + "/riviera-open-isotipo-white.png",
  );
  const withPhoto = { ...card, photo: await sample(90) };
  await google.sync({ ...job, photoChanged: true }, withPhoto, false, fetcher);
  assert.equal(main().privateImageId, "private-1");
  assert.equal(main().sourceUri, undefined);
  assert.ok(!JSON.stringify(cls).includes("private-1"));
  assert.ok(!JSON.stringify(objects.get(key)).includes("base64"));
  await google.sync({ ...job, changed: false }, withPhoto, true, fetcher);
  await google.sync(
    { ...job, photoChanged: false },
    { ...withPhoto, ranking: "#2" },
    false,
    fetcher,
  );
  assert.equal(uploads, 1);
  await google.sync(
    { ...job, photoChanged: true },
    { ...card, photo: await sample(150) },
    false,
    fetcher,
  );
  assert.equal(main().privateImageId, "private-2");
  assert.equal(objects.get(key).id, "1234567.ro_" + id);
  await google.sync(job, card, false, fetcher);
  assert.ok(main().sourceUri);
  assert.equal(main().privateImageId, undefined);
  await assert.rejects(
    google.sync(job, withPhoto, false, (url, options) =>
      url.endsWith("/uploadPrivateImage")
        ? new Response(null, { status: 503 })
        : fetcher(url, options),
    ),
    /google_image_503/,
  );
  assert.ok(main().sourceUri);
  await google.sync(job, withPhoto, false, fetcher);
  await google.sync(job, null, false, fetcher);
  assert.equal(main().privateImageId, undefined);
  assert.equal(objects.get(key).state, "INACTIVE");
  objects.get(key).state = "inactive";
  const before = calls.length;
  await google.sync({ ...job, changed: false }, null, false, fetcher);
  assert.deepEqual(calls.slice(before), ["GET"]);
  assert.equal(objects.get(key).textModulesData[0].body, "Inactiva");
  await assert.rejects(
    google.sync(
      job,
      card,
      true,
      async () => new Response(null, { status: 401 }),
    ),
    /google_auth/,
  );
});
async function sample(tone) {
  const bytes = await sharp({
    create: {
      width: 300,
      height: 300,
      channels: 3,
      background: { r: tone, g: tone, b: tone },
    },
  })
    .jpeg()
    .toBuffer();
  return "data:image/jpeg;base64," + bytes.toString("base64");
}

function entries(zip) {
  const files = new Map();
  for (let pos = 0; zip.readUInt32LE(pos) === 0x04034b50;) {
    const length = zip.readUInt32LE(pos + 18);
    const nameEnd = pos + 30 + zip.readUInt16LE(pos + 26);
    const name = zip.toString("utf8", pos + 30, nameEnd);
    const data = nameEnd + zip.readUInt16LE(pos + 28);
    files.set(name, zip.subarray(data, data + length));
    pos = data + length;
  }
  return files;
}

test("Apple: empaquetado y firma de laboratorio en memoria, sin certificado de Apple", async () => {
  const pair = forge.pki.rsa.generateKeyPair(2048);
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = pair.publicKey;
  certificate.validity.notBefore = new Date("2025-01-01");
  certificate.validity.notAfter = new Date("2099-01-01");
  certificate.setSubject([{ name: "commonName", value: "Test" }]);
  certificate.setIssuer(certificate.subject.attributes);
  certificate.sign(pair.privateKey, forge.md.sha256.create());
  const cert = forge.pki.certificateToPem(certificate);
  const key = forge.pki.privateKeyToPem(pair.privateKey);
  for (const [name, value] of Object.entries({
    CERT: cert,
    KEY: key,
    WWDR: cert,
  }))
    process.env["APPLE_WALLET_" + name + "_BASE64"] =
      Buffer.from(value).toString("base64");
  process.env.APPLE_WALLET_TEAM_ID = "TEAMTEST01";
  process.env.APPLE_WALLET_PASS_TYPE = "pass.org.example.test";
  const card = await read();
  assert.equal(apple.signerReady(),false);
  const pass = await apple.pass(id, card);
  const filesSigned=entries(pass)
  const baseManifest=JSON.parse(filesSigned.get("manifest.json"))
  for(const [file,digest] of Object.entries(baseManifest))
    assert.equal(crypto.createHash("sha1").update(filesSigned.get(file)).digest("hex"),digest)
  for(const plan of ["ESSENTIAL","BLACK","ESSENTIAL"]){
    const v=JSON.parse(entries(await apple.pass(id,{...card,plan,quota:plan==="BLACK"?30:10,visits:plan==="BLACK"?30:10,qr:"RON1.test"})).get("pass.json"))
    assert.equal(v.serialNumber,id)
    assert.equal(v.generic.headerFields[0].value,plan==="BLACK"?"30 / 30":"10 / 10")
    assert.equal(v.backgroundColor==="rgb(255, 255, 255)",plan==="ESSENTIAL")
    assert.equal(v.logoText,"RIVIERA "+plan)
    assert.equal(v.barcodes[0].message,"RON1.test")
  }
  assert.equal(pass.subarray(0, 2).toString(), "PK");
  for (const value of [
    "manifest.json",
    "signature",
    "pass.json",
    card.qr,
    origin() + "/api/wallet-pass",
    card.name,
  ])
    assert.ok(pass.includes(Buffer.from(value)));
  const files = entries(
    await apple.pass(id, {
      ...card,
      photo: await sample(90),
      level: "Avanzado",
    }),
  );
  const payload = JSON.parse(files.get("pass.json"));
  assert.equal(payload.serialNumber, id);
  assert.equal(
    payload.generic.auxiliaryFields.find((f) => f.key === "level").value,
    "Avanzado",
  );
  const manifest = JSON.parse(files.get("manifest.json"));
  for (const scale of [1, 2, 3]) {
    const file = "thumbnail" + (scale === 1 ? "" : "@" + scale + "x") + ".png";
    const bytes = files.get(file);
    assert.notDeepEqual(bytes, entries(pass).get(file));
    assert.equal(
      crypto.createHash("sha1").update(bytes).digest("hex"),
      manifest[file],
    );
    const meta = await sharp(bytes).metadata();
    assert.deepEqual(
      [meta.format, meta.width, meta.height],
      ["png", 90 * scale, 90 * scale],
    );
  }
  const revoked = await apple.pass(id, null);
  assert.ok(!revoked.includes(Buffer.from(card.qr)));
  assert.equal(entries(revoked).has("thumbnail.png"), false);
  assert.ok(revoked.includes(Buffer.from('"voided":true')));
});
