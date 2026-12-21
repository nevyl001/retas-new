const { check } = require("./core");

// Búsqueda por dirección con Nominatim (OpenStreetMap): servicio público y
// gratuito, consultado solo desde el servidor, con identificación y límite de
// ritmo conforme a su política de uso. Nunca se inventan coordenadas: si no hay
// resultados se devuelve un error.
const ENDPOINT = "https://nominatim.openstreetmap.org/search";
const PRECISE = new Set([
  "building",
  "house",
  "residential",
  "yes",
  "commercial",
  "retail",
  "sport",
  "pitch",
  "sports_centre",
  "leisure",
  "amenity",
  "shop",
]);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clean = (s) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

// Las direcciones mexicanas suelen traer "Colonia", "Alcaldía" y C.P., que
// Nominatim no indexa; se prueban variantes cada vez más simples.
function variants(name, address) {
  const list = [];
  const add = (s) => {
    s = clean(s);
    if (s.length >= 4 && !list.includes(s)) list.push(s);
  };
  add(address);
  const simple = clean(
    address
      .replace(/\bC\.?\s?P\.?\s*\d{0,5}\S*/gi, "")
      .replace(/\b(colonia|col\.|alcald[ií]a|municipio|delegaci[oó]n)\s+/gi, "")
      .replace(/\s*,\s*,/g, ","),
  ).replace(/[,\s]+$/, "");
  add(simple);
  if (name && simple) add(name + ", " + simple);
  if (name && !address) add(name);
  return list.slice(0, 3);
}
function candidate(row) {
  const lat = Number(row?.lat),
    lng = Number(row?.lon);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    (lat === 0 && lng === 0)
  )
    return null;
  return {
    lat,
    lng,
    label: clean(row.display_name).slice(0, 180),
    approximate: !(PRECISE.has(row.addresstype) || PRECISE.has(row.type)),
  };
}
async function geocode(input, fetcher = fetch, wait = pause) {
  const name = clean(input?.name),
    address = clean(input?.address);
  check(
    name.length <= 100 && address.length <= 240 && (name || address).length >= 4,
    422,
    "geocode_invalid",
  );
  let failed = 0,
    asked = 0;
  const found = [];
  for (const q of variants(name, address)) {
    if (asked++) await wait(1100);
    const params = new URLSearchParams({
      q,
      format: "jsonv2",
      limit: "5",
      countrycodes: "mx",
      "accept-language": "es",
    });
    try {
      const r = await fetcher(ENDPOINT + "?" + params, {
        headers: {
          "User-Agent":
            process.env.GEOCODER_USER_AGENT ||
            "RivieraOpenNetwork/2.8 (https://appriviera.rivieraopen.com)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(6000),
      });
      check(r.ok, 502, "geocode_unavailable");
      const rows = await r.json();
      for (const row of Array.isArray(rows) ? rows : []) {
        const c = candidate(row);
        if (c && !found.some((f) => f.lat === c.lat && f.lng === c.lng))
          found.push(c);
      }
    } catch {
      failed++;
    }
    if (found.length) break;
  }
  check(found.length || failed < asked, 503, "geocode_unavailable");
  check(found.length, 404, "geocode_no_results");
  return found.slice(0, 5);
}
module.exports = { geocode, variants };
