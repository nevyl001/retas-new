// Only the public key is used here. Never resolve a caller-supplied table or URL.
const { home, buildPublicOg } = require("../src/lib/retaAbierta/publicOg");
const { modePath } = require("../src/lib/retaAbierta/ogMode.cjs");
const ORIGIN = "https://appriviera.rivieraopen.com";

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function publicRoute(path) {
  const explicit = modePath(path);
  if (explicit) return { ...explicit, table: explicit.mode === "duelo_2v2" ? "duelos_2v2" : "tournaments" };
  const match = /^\/(public\/liga|public|torneo-express|eventos)\/([\w-]+)(.*)$/.exec(path);
  if (!match) return null;
  const [, prefix, id, tail] = match;
  if (prefix === "public/liga") {
    const round = /^\/jornada\/(\d+)$/.exec(tail);
    return tail && !round ? null : { table: "ligas", id, round: round?.[1], mode: "liga" };
  }
  if (prefix === "torneo-express" && /^(?:\/[\w-]+)*$/.test(tail)) {
    return { table: "torneo_express", id, mode: "torneo_express" };
  }
  if (tail) return null;
  if (prefix === "eventos") return { table: "torneo_express_evento", id, mode: "torneo_express" };
  return { table: "tournaments", id };
}

async function readPublic(path, signal, payload) {
  const url = process.env.REACT_APP_SUPABASE_URL || process.env.SUPABASE_URL;
  const apikey = process.env.REACT_APP_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !apikey) return null;
  const response = await fetch(url.replace(/\/$/, "") + "/rest/v1/" + path, {
    method: payload ? "POST" : "GET",
    headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal,
  });
  return response.ok ? response.json() : null;
}

function buildConvocatoriaOgMeta(dto) {
  if (!dto?.ok || dto.enabled === false || ["draft", "closed", "cancelled"].includes(dto.status)) return home;
  return buildPublicOg(dto, true);
}

async function tournamentConfig(id, signal) {
  const configs = await readPublic("tournament_public_config?tournament_id=eq." +
    encodeURIComponent(id) + "&select=format,championship_config&limit=1", signal);
  return configs?.[0];
}

async function invitationMeta(slug, signal) {
  const dto = await readPublic("rpc/get_tournament_open_registration_public", signal, { p_slug: slug });
  // Earlier RPC versions return the entity ID but not its tournament format.
  if (dto?.ok && dto.mode_type === "reta" && dto.entity_id &&
      (!dto.tournament_format || dto.championship_enabled == null)) {
    const config = await tournamentConfig(dto.entity_id, signal);
    dto.tournament_format ||= config?.format;
    dto.championship_enabled ??= config?.championship_config?.championshipEnabled === true;
  }
  return buildConvocatoriaOgMeta(dto);
}

async function eventMeta(route, signal) {
  const { table, id, mode, round } = route;
  const filter = table === "torneo_express_evento" ? "slug" : "id";
  const rows = await readPublic(table + "?" + filter + "=eq." + id + "&limit=1", signal);
  const row = rows?.[0];
  if (!row || row.enabled === false || ["draft", "cancelled"].includes(row.status || row.estado)) return home;
  const event = { ...row, mode_type: row.modalidad === "flex_league" ? "flex_league" : mode || row.mode_type };
  if (table === "tournaments") {
    const config = await tournamentConfig(id, signal);
    event.format = config?.format || row.format;
    event.tournament_format = config?.format || row.tournament_format;
    event.championship_enabled = config?.championship_config?.championshipEnabled === true;
  }
  if (!round) return buildPublicOg({ ...event, leagueOverview: table === "ligas" });

  const rounds = await readPublic("liga_jornadas?liga_id=eq." + id + "&numero=eq." + round + "&limit=1", signal);
  const day = rounds?.[0];
  if (!day) return home;
  event.fecha = day.fecha;
  event.fecha_inicio = null;
  if (event.mode_type !== "flex_league") return buildPublicOg(event);

  const byDay = "?jornada_id=eq." + encodeURIComponent(day.id);
  const [games, settings, config, players] = await Promise.all([
    readPublic("liga_partidos" + byDay + "&select=id&limit=1", signal),
    readPublic("liga_jornada_flex" + byDay + "&select=hora_inicio,cupo_max,canchas", signal),
    readPublic("liga_flex_config?liga_id=eq." + id + "&select=jugadores_max,categoria", signal),
    readPublic("liga_jornada_participantes" + byDay + "&select=jornada_id", signal),
  ]);
  const flex = settings?.[0];
  event.categoria = config?.[0]?.categoria;
  event.hora_inicio = flex?.hora_inicio;
  if (Array.isArray(players)) {
    event.confirmed_count = players.length;
    event.capacity = flex?.cupo_max || config?.[0]?.jugadores_max ||
      Math.max(12, Math.min(16, (flex?.canchas ?? row.canchas_disponibles ?? 3) * 4));
  }
  return buildPublicOg(event, games?.length === 0 && day.estado !== "completed");
}

async function shareOg(req, res) {
  const dest = String(req.query.dest || "").replace(/\/$/, "");
  const alias = /^\/(?:jugar|reta-abierta)\/([\w.-]+)$/.exec(dest);
  const slug = alias?.[1] || (!dest && String(req.query.slug || "").trim());
  const route = publicRoute(dest);
  if (!route && (!slug || !/^[\w.-]+$/.test(slug) || /^\.{1,2}$/.test(slug))) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }
  const origin = (process.env.PUBLIC_APP_ORIGIN || ORIGIN).replace(/\/$/, "");
  const playUrl = origin + (dest || "/jugar/" + slug);
  const revision = String(req.query.n || "");
  const canonical = dest ? playUrl : origin + "/s/" + slug + (/^\d{1,6}$/.test(revision) ? "?n=" + revision : "");
  let meta = home;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    meta = route ? await eventMeta(route, controller.signal)
      : await invitationMeta(slug, controller.signal);
  } catch {
    // Keep the public link usable during a transient outage.
  } finally {
    clearTimeout(timer);
  }
  const { title, description } = meta;
  const image = meta.image.startsWith("/") ? origin + meta.image : meta.image;
  res.setHeader("Cache-Control", "no-store");
  if (req.headers.accept === "application/json") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ title, description, image }));
    return;
  }
  const dimensions = meta.image.startsWith("/")
    ? '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" />'
    : "";
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Riviera Open" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:image" content="${escapeHtml(image)}" />
  ${dimensions}
  <meta name="twitter:image" content="${escapeHtml(image)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />

</head>
<body>
  <p><a href="${escapeHtml(playUrl)}">Abrir enlace</a></p>
  ${dest ? "" : "<script>location.replace(document.querySelector('a').href)</script>"}
</body>
</html>`;

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

shareOg.buildConvocatoriaOgMeta = buildConvocatoriaOgMeta;
module.exports = shareOg;
