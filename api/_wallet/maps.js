const { check } = require("./core");
async function point(link) {
  check(typeof link === "string" && link.length <= 4096);
  let url;
  try {
    url = new URL(link);
  } catch {
    check(false);
  }
  check(
    url.protocol === "https:" && !url.port && !url.username && !url.password,
  );
  if (
    (url.hostname === "maps.app.goo.gl" &&
      /^\/[\w-]+\/?$/.test(url.pathname)) ||
    (url.hostname === "goo.gl" && /^\/maps\/[\w-]+\/?$/.test(url.pathname))
  ) {
    const r = await fetch("https://" + url.hostname + url.pathname, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await r.body?.cancel();
    check(r.status >= 300 && r.status < 400 && r.headers.has("location"));
    url = new URL(r.headers.get("location"));
  }
  check(
    url.protocol === "https:" &&
      /^(?:www\.|maps\.)?google\.com(?:\.mx)?$/.test(url.hostname) &&
      (url.hostname.startsWith("maps.") ||
        /^\/maps(?:\/|$)/.test(url.pathname)),
  );
  const path = decodeURIComponent(url.pathname);
  const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;
  const match =
    path.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) ||
    ["query", "q", "destination"]
      .map((k) => url.searchParams.get(k)?.match(pair))
      .find(Boolean) ||
    path.match(/\/place\/(-?[\d.]+),\s*(-?[\d.]+)(?:\/|$)/) ||
    path.match(/@(-?[\d.]+),(-?[\d.]+),/);
  check(match);
  const lat = Number(match[1]),
    lng = Number(match[2]);
  check(
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0),
  );
  return { lat, lng, center: match[0].startsWith("@") };
}
module.exports = { point };
