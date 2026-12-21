const test = require("node:test"),
  assert = require("node:assert/strict");
const { geocode, variants } = require("./geocode");

const reply =
  (rows, ok = true) =>
  async () => ({ ok, json: async () => rows });
const row = (lat, lon, extra = {}) => ({
  lat: String(lat),
  lon: String(lon),
  display_name: "Calle Clave 322, Vallejo, Ciudad de México",
  addresstype: "building",
  ...extra,
});
const noWait = async () => {};

test("la dirección mexicana se simplifica en variantes sin colonia, alcaldía ni C.P.", () => {
  const v = variants(
    "Hack Pádel",
    "Calle Clave 322, Colonia Vallejo, Alcaldía Gustavo A. Madero, C.P. 07870",
  );
  assert.equal(v[0].startsWith("Calle Clave 322, Colonia Vallejo"), true);
  assert.ok(v.some((x) => !/Colonia|Alcaldía|C\.P\./.test(x)));
  assert.ok(v.length <= 3);
});
test("devuelve solo coordenadas reales y válidas del proveedor", async () => {
  const out = await geocode(
    { name: "Hack Pádel", address: "Calle Clave 322, Vallejo" },
    reply([row(19.4912, -99.1535), row(0, 0), row("x", "y"), row(95, 10)]),
    noWait,
  );
  assert.deepEqual(
    out.map((x) => [x.lat, x.lng, x.approximate]),
    [[19.4912, -99.1535, false]],
  );
});
test("marca como aproximados los resultados de zona", async () => {
  const [r] = await geocode(
    { address: "Vallejo, Ciudad de México" },
    reply([
      row(19.49, -99.15, { addresstype: "suburb", type: "administrative" }),
    ]),
    noWait,
  );
  assert.equal(r.approximate, true);
});
test("sin resultados no inventa coordenadas", async () => {
  await assert.rejects(
    geocode({ address: "Calle Inexistente 99999" }, reply([]), noWait),
    { message: "geocode_no_results" },
  );
});
test("distingue proveedor caído de dirección sin resultados", async () => {
  await assert.rejects(
    geocode({ address: "Calle Clave 322" }, reply([], false), noWait),
    { message: "geocode_unavailable" },
  );
  await assert.rejects(
    geocode(
      { address: "Calle Clave 322" },
      async () => {
        throw new Error("network");
      },
      noWait,
    ),
    { message: "geocode_unavailable" },
  );
});
test("rechaza entradas vacías o demasiado largas y envía identificación", async () => {
  await assert.rejects(geocode({ address: "ab" }, reply([]), noWait), {
    message: "geocode_invalid",
  });
  await assert.rejects(
    geocode({ address: "x".repeat(241) }, reply([]), noWait),
    { message: "geocode_invalid" },
  );
  let seen;
  await geocode(
    { address: "Calle Clave 322" },
    async (url, init) => {
      seen = { url: String(url), headers: init.headers };
      return { ok: true, json: async () => [row(19.49, -99.15)] };
    },
    noWait,
  );
  assert.match(seen.url, /^https:\/\/nominatim\.openstreetmap\.org\/search\?/);
  assert.match(seen.url, /countrycodes=mx/);
  assert.ok(seen.headers["User-Agent"]);
});

test("una vía residencial sin número confirmado es aproximada", async () => {
  const [a] = await geocode(
    { address: "Calle Clave 322" },
    reply([
      row(19.4654978, -99.1297408, {
        display_name: "Calle Clave, Vallejo",
        type: "residential",
        addresstype: "road",
      }),
    ]),
  );
  assert.equal(a.approximate, true);
});
