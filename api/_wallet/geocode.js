const { createHash, randomUUID } = require("node:crypto");
const { publicHttps } = require("./publicHttps");
const { check, data } = require("./core");

// Búsqueda por dirección con Nominatim (OpenStreetMap): servicio público y
// gratuito, consultado solo desde el servidor, con identificación y límite de
// ritmo conforme a su política de uso. Nunca se inventan coordenadas: si no hay
// resultados se devuelve un error.
const ENDPOINT =
  process.env.WALLET_GEOCODER_URL ||
  "https://nominatim.openstreetmap.org/search";
const PRECISE = new Set([
  "building",
  "house",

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
const clean = (s) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";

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
function candidate(row, q) {
  if (!clean(row?.lat) || !clean(row?.lon)) return null;
  const number = q.match(/\b[0-9]+\b/)?.[0];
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
    approximate:
      !!(number && !clean(row.display_name).split(/\D+/).includes(number)) ||
      !(PRECISE.has(row.addresstype) || PRECISE.has(row.type)),
  };
}
async function geocode(input, fetcher, wait = pause) {
  const name = clean(input?.name),
    address = clean(input?.address);
  check(
    name.length <= 100 &&
      address.length <= 240 &&
      (name || address).length >= 4,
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
            "RivieraOpenNetwork/2.8.2 (https://appriviera.rivieraopen.com)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(6000),
      });
      check(r.ok, 502, "geocode_unavailable");
      const rows = await r.json();
      for (const row of Array.isArray(rows) ? rows : []) {
        const c = candidate(row, q);
        if (c && !found.some((f) => f.lat === c.lat && f.lng === c.lng))
          found.push(c);
      }
    } catch (error) {
      if (error.message === "geocode_busy") throw error;
      failed++;
      break;
    }
    if (found.length) break;
  }
  check(found.length || failed < asked, 503, "geocode_unavailable");
  check(found.length, 404, "geocode_no_results");
  return found.slice(0, 5);
}
function sharedSearch(db, transport = publicHttps) {
  return async (url, options) => {
    const target = new URL(url);
    check(
      target.protocol === "https:" &&
        !target.port &&
        !target.username &&
        !target.password &&
        /^[a-z0-9.-]+[a-z]$/i.test(target.hostname),
      503,
      "geocode_unavailable",
    );
    const p_key = createHash("sha256").update(url.toLowerCase()).digest("hex");
    const p_lease = randomUUID();
    const slot = (p_result) =>
      data(db.rpc("wallet_geocode_slot", { p_key, p_lease, p_result }));
    const claim = await slot(null);
    if (claim.rows) return { ok: true, json: () => claim.rows };
    check(claim.allowed, 429, "geocode_busy");
    const response = await transport(url, options);
    check(response.ok, 503, "geocode_unavailable");
    const rows = await response.json();
    check(Array.isArray(rows), 503, "geocode_unavailable");
    await slot(rows);
    return { ok: true, json: () => rows };
  };
}
module.exports = { geocode, variants, sharedSearch };
