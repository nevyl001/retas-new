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
