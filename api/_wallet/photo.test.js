const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const crypto = require("node:crypto");
const { portrait, photoBytes } = require("./photo");
const { processPass } = require("./service");
const google = require("./google");

const id = crypto.randomUUID();
process.env.WALLET_SECRET_BASE64 = crypto.randomBytes(32).toString("base64");
process.env.WALLET_ORIGIN = "https://test.example.org";
process.env.SUPABASE_URL = "https://wallet.supabase.co";
const url =
  process.env.SUPABASE_URL +
  "/storage/v1/object/public/jugadores-avatars/" +
  crypto.randomUUID() +
  "/" +
  id +
  ".jpg?v=1";
const jpeg = (tone = 75, width = 720, height = width) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: tone, g: tone, b: tone },
    },
  })
    .withExif({ IFD0: { Artist: "test" } })
    .jpeg()
    .toBuffer();
const serve = (bytes, headers = {}) =>
  new Response(bytes, {
    headers: { "Content-Type": "image/jpeg", ...headers },
  });

test("solo descarga el avatar de Storage con el origen y formato permitidos", async () => {
  let calls = 0;
  const unexpected = async () => {
    calls++;
  };
  for (const raw of [
    null,
    "file:///tmp/image.jpg",
    url.replace("wallet", "other"),
    url.replace("wallet.supabase.co", "wallet.supabase.co@127.0.0.1"),
    url.replace("public", "sign"),
    url.replace(id, "../" + id),
    url + "&token=secret",
    url + "#other",
    url.replace(".jpg", ".svg"),
  ]) {
    assert.equal(await portrait(raw, unexpected), null);
  }
  assert.equal(calls, 0);
  const photo = await portrait(url, async (target, opts) => {
    assert.equal(target, url);
    assert.equal(opts.redirect, "error");
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers, undefined);
    return serve(await jpeg());
  });
  const meta = await sharp(photoBytes({ photo })).metadata();
  assert.deepEqual(
    [meta.format, meta.width, meta.height, meta.exif],
    ["jpeg", 512, 512, undefined],
  );
});
test("descarta imágenes corruptas, excesivas y suplantadas sin conservar el original", async () => {
  const bytes = await jpeg();
  for (const response of [
    serve(bytes, { "Content-Type": "image/png" }),
    serve(bytes, { "Content-Length": "9999999" }),
    serve(Buffer.alloc(524289)),
    serve("<svg/>"),
    serve(bytes.subarray(0, bytes.length / 2)),
    serve(await jpeg(90, 720, 360)),
    serve(await jpeg(90, 2050)),
    new Response(null, {
      status: 302,
      headers: { location: "https://example.org" },
    }),
    new Response(null, { status: 404 }),
  ])
    assert.equal(await portrait(url, async () => response), null);
});
test("controla los reintentos y recupera la foto tras una incidencia", async () => {
  let count = 0;
  assert.equal(
    await portrait(url, async () => {
      count++;
      throw new Error("timeout");
    }),
    null,
  );
  assert.equal(count, 2);
  const photo = await portrait(url, async () =>
    ++count === 3 ? new Response(null, { status: 503 }) : serve(await jpeg()),
  );
  assert.ok(photo);
  assert.equal(count, 4);
});
test("sincroniza por contenido, sin duplicados ni cambios de identidad, y retira el retrato eliminado", async (t) => {
  const row = {
    name: "Prueba",
    rid: "RIV-00000000",
    category: "open",
    photo: url,
  };
  let fingerprint;
  let bytes = await jpeg();
  const versions = [];
  const db = {
    rpc: async (name, args) => {
      if (name === "wallet_claim")
        return {
          data: {
            lease: "test",
            installed: true,
            credential: id,
            provider: "google",
            fingerprint,
          },
        };
      if (name === "wallet_network_profile") return { data: row };
      assert.equal(name, "wallet_finish");
      assert.equal(args.p_error, null);
      assert.ok(!args.p_hash.includes("base64"));
      fingerprint = args.p_hash;
      return { data: true };
    },
  };
  t.mock.method(global, "fetch", async () => serve(bytes));
  t.mock.method(google, "sync", async (job, card) => {
    assert.equal(job.credential, id);
    assert.ok(!JSON.stringify(card).includes("supabase"));
    versions.push([job.changed, job.photoChanged, !!card.photo]);
    return {};
  });
  await processPass(db);
  row.photo = url + "2";
  await processPass(db);
  row.category = "2da_fuerza";
  await processPass(db);
  bytes = await jpeg(195);
  await processPass(db);
  row.photo = null;
  await processPass(db);
  await processPass(db);
  row.rank = 7;
  row.clubs = [{ name: "Club A", position: 2, points: 50 }];
  await processPass(db);
  row.clubs[0].position = 3;
  await processPass(db);
  assert.deepEqual(versions, [
    [true, true, true],

    [true, false, true],
    [true, true, true],
    [true, true, false],
    [true, false, false],
    [true, false, false],
  ]);
});

test("piloto Google no descarga el retrato sin habilitación y rechaza un perfil excluido", async (t) => {
  const { profile } = require("./core");
  const { portraitAllowed } = require("./pilot");
  const original = process.env;
  process.env = {
    ...original,
    WALLET_MODE: "pilot",
    WALLET_PILOT_IDS: "RIV-00000000",
    WALLET_PILOT_GOOGLE_PHOTOS: "false",
  };
  t.after(() => {
    process.env = original;
  });
  const network = t.mock.method(global, "fetch", async () =>
    serve(await jpeg()),
  );
  const db = {
    rpc: async () => ({
      data: {
        name: "Prueba",
        rid: "RIV-00000000",
        category: "open",
        level: "avanzado",
        photo: url,
      },
    }),
  };
  const read = () => profile(db, id, portraitAllowed("google"), true);
  const first = await read();
  assert.equal(first.photo, null);
  assert.equal(first.level, "Avanzado");
  assert.equal(network.mock.callCount(), 0);
  process.env.WALLET_PILOT_GOOGLE_PHOTOS = "true";
  assert.ok((await read()).photo);
  process.env.WALLET_PILOT_IDS = "";
  assert.equal(await read(), null);
  assert.equal(network.mock.callCount(), 1);
});
