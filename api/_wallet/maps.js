const { check } = require("./core");

const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.com(?:\.mx)?$/;
const PAIR = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;
const MAX_HOPS = 3;

function isShort(url) {
  return (
    (url.hostname === "maps.app.goo.gl" && /^\/[\w-]+\/?$/.test(url.pathname)) ||
    (url.hostname === "goo.gl" && /^\/maps\/[\w-]+\/?$/.test(url.pathname))
  );
}
function isGoogleMaps(url) {
  return (
    url.protocol === "https:" &&
    GOOGLE_HOST.test(url.hostname) &&
    (url.hostname.startsWith("maps.") || /^\/maps(?:\/|$)/.test(url.pathname))
  );
}
function safeUrl(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    check(false, 422, "map_link_invalid");
  }
  check(
    url.protocol === "https:" && !url.port && !url.username && !url.password,
    422,
    "map_link_invalid",
  );
  return url;
}
function valid(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    (lat !== 0 || lng !== 0)
  );
}
// Nombre del lugar contenido en el enlace (solo texto, nunca coordenadas).
function placeText(url, path) {
  const raw =
    url.searchParams.get("query") ||
    url.searchParams.get("q") ||
    path.match(/^\/maps\/(?:place|search)\/([^/@]+)/)?.[1];
  if (!raw) return null;
  const text = raw.replace(/\+/g, " ").replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex
  if (text.length < 3 || text.length > 160 || /[\u0000-\u001f]/.test(text))
    return null;
  return PAIR.test(text) ? null : text;
}
// Función pura: extrae coordenadas o texto de una URL de Google Maps ya resuelta.
function parse(url) {
  check(isGoogleMaps(url), 422, "map_link_unsupported");
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    check(false, 422, "map_link_invalid");
  }
  const match =
    path.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) ||
    ["query", "q", "destination", "ll", "sll"]
      .map((k) => url.searchParams.get(k)?.match(PAIR))
      .find(Boolean) ||
    path.match(/\/(?:place|search)\/(-?[\d.]+),\s*(-?[\d.]+)(?:\/|$)/) ||
    path.match(/@(-?[\d.]+),(-?[\d.]+)[,z/]/);
  if (match) {
    const lat = Number(match[1]),
      lng = Number(match[2]);
    check(valid(lat, lng), 422, "map_link_invalid");
    return { lat, lng, center: match[0].startsWith("@") };
  }
  const query = placeText(url, path);
  check(query, 422, "map_link_no_coordinates");
  return { query };
}
async function point(link, fetcher = require("./publicHttps").publicHttps) {
  check(typeof link === "string" && link.length <= 4096, 422, "map_link_invalid");
  let url = safeUrl(link.trim());
  for (let hop = 0; isShort(url); hop++) {
    check(hop < MAX_HOPS, 422, "map_link_unresolved");
    let r;
    try {
      r = await fetcher("https://" + url.hostname + url.pathname, {
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      await r.body?.cancel();
    } catch {
      check(false, 502, "map_link_unresolved");
    }
    check(
      r.status >= 300 && r.status < 400 && r.headers.get("location"),
      422,
      "map_link_unresolved",
    );
    let next;
    try {
      next = new URL(r.headers.get("location"), url);
    } catch {
      check(false, 422, "map_link_unresolved");
    }
    url = safeUrl(next.href);
    check(isShort(url) || isGoogleMaps(url), 422, "map_link_unsupported");
  }
  return parse(url);
}
module.exports = { point, parse };
