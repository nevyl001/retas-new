const test = require("node:test"),
  assert = require("node:assert/strict");
const { point } = require("./maps");
test("El servidor utiliza el mismo cálculo que el perfil deportivo", () => {
  assert.equal(
    require("node:fs").readFileSync("api/_wallet/stats.cjs", "utf8"),
    require("./compile-stats.cjs"),
  );
  assert.equal(
    require("./stats.cjs").computePublicProfileStats([
      { tipo_evento: "reta", metadata: {} },
    ]).eventosJugados,
    1,
  );
});
test("Google Maps prioriza el marcador y rechaza dominios externos y puntos inválidos", async () => {
  assert.deepEqual(
    await point(
      "https://www.google.com/maps/place/X/@18,-98,14z/data=!3d19!4d-99",
    ),
    { lat: 19, lng: -99, center: false },
  );
  for (const link of [
    "https://example.org/maps?q=19,-99",
    "https://maps.google.com/?q=0,0",
    "https://maps.google.com/?q=100,-90",
  ])
    await assert.rejects(point(link));
});
const redirect = (location) => async () => ({
  status: 302,
  headers: new Map([["location", location]]),
  body: null,
});
test("enlace con @lat,lng indica el centro del mapa", async () => {
  assert.deepEqual(
    await point("https://www.google.com/maps/place/Hack/@19.4912,-99.1535,17z"),
    { lat: 19.4912, lng: -99.1535, center: true },
  );
});
test("enlace opaco (?mstk=) sin coordenadas ni nombre falla con motivo claro", async () => {
  await assert.rejects(
    point("https://www.google.com/maps?mstk=AUtExfBT0ASs9RmPhUolkNOBhdzSqqH7"),
    { message: "map_link_no_coordinates" },
  );
});
test("enlace con nombre pero sin coordenadas devuelve el texto para buscar", async () => {
  assert.deepEqual(
    await point("https://www.google.com/maps/place/Hack+P%C3%A1del/data=x"),
    { query: "Hack Pádel" },
  );
  assert.deepEqual(
    await point("https://www.google.com/maps/search/?api=1&query=Hack+Padel"),
    { query: "Hack Padel" },
  );
});
test("coordenadas fuera de rango en el enlace no se tratan como texto", async () => {
  await assert.rejects(point("https://maps.google.com/?q=100,-90"), {
    message: "map_link_invalid",
  });
});
test("enlaces cortos se resuelven solo hacia Google Maps", async () => {
  assert.deepEqual(
    await point(
      "https://maps.app.goo.gl/abc123",
      redirect("https://www.google.com/maps/place/X/@19.5,-99.1,15z"),
    ),
    { lat: 19.5, lng: -99.1, center: true },
  );
  await assert.rejects(
    point("https://maps.app.goo.gl/abc123", redirect("https://evil.example/maps")),
    { message: "map_link_unsupported" },
  );
  await assert.rejects(
    point(
      "https://maps.app.goo.gl/abc123",
      redirect("https://maps.app.goo.gl/loop"),
    ),
    { message: "map_link_unresolved" },
  );
  await assert.rejects(
    point("https://maps.app.goo.gl/abc123", async () => ({
      status: 200,
      headers: new Map(),
      body: null,
    })),
    { message: "map_link_unresolved" },
  );
});
test("rechaza http, puertos, credenciales y basura", async () => {
  for (const link of [
    "http://www.google.com/maps?q=19,-99",
    "https://www.google.com:8443/maps?q=19,-99",
    "https://u:p@www.google.com/maps?q=19,-99",
    "no es un enlace",
    "",
    5,
  ])
    await assert.rejects(point(link));
});
