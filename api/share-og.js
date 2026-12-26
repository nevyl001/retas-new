/**
 * Preview compacta para WhatsApp/Facebook (sin imagen grande).
 * URL pública: /s/:slug → rewrite a /api/share-og?slug=
 * Redirige al humano a /jugar/:slug.
 *
 * Sirve metadatos OG en el HTML inicial con el nombre real del evento,
 * sede, inscritos y lugares disponibles consultados en vivo desde Supabase.
 */

const FALLBACK_TITLE = "Riviera Open — Tu Riviera ID";
const FALLBACK_DESCRIPTION =
  "Elevando el nivel del pádel. Tu identidad deportiva, ranking, check-ins y privilegios en un solo lugar.";

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveOrigin(req) {
  const envOrigin = (process.env.PUBLIC_APP_ORIGIN || "").replace(/\/$/, "");
  if (envOrigin) return envOrigin;
  const proto = String(req.headers["x-forwarded-proto"] || "https")
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();
  if (host) return `${proto}://${host}`;
  return "https://appriviera.rivieraopen.com";
}

function isPairsConvocatoria(dto) {
  const fmt = String((dto && dto.tournament_format) || "").toLowerCase();
  return fmt === "parejas" || fmt === "parejas_fijas";
}

function buildConvocatoriaOgMeta(dto) {
  if (!dto || dto.ok !== true) {
    return { title: FALLBACK_TITLE, description: FALLBACK_DESCRIPTION };
  }

  const rawName = String(dto.name || "").trim();
  const title = rawName || FALLBACK_TITLE;

  const venue = String(dto.location_label || "").trim();
  const capacity = Math.max(0, Math.floor(Number(dto.capacity) || 0));
  const confirmedFromEntries = Array.isArray(dto.entries)
    ? dto.entries.filter((e) => String(e && e.status).toLowerCase() === "confirmed").length
    : 0;
  const confirmed = Math.max(
    confirmedFromEntries,
    Math.floor(Number(dto.confirmed_count) || 0)
  );
  // Cupo abierto = capacity − confirmados (no confiar en spots_left stale).
  const spotsLeft =
    capacity > 0
      ? Math.max(capacity - confirmed, 0)
      : dto.spots_left != null
        ? Math.max(0, Math.floor(Number(dto.spots_left) || 0))
        : 0;
  const waitlistFromEntries = Array.isArray(dto.entries)
    ? dto.entries.filter(
        (e) => String(e && e.status).toLowerCase() === "waitlist"
      ).length
    : 0;
  const waitlistCount = Math.max(
    waitlistFromEntries,
    Math.floor(Number(dto.waitlist_count) || 0)
  );

  const isPairs = isPairsConvocatoria(dto);
  const unitPlural = isPairs ? "parejas" : "jugadores";
  const inscribedWord = isPairs ? "inscritas" : "inscritos";

  const parts = [];
  if (venue) parts.push(venue);

  if (capacity > 0) {
    parts.push(`${confirmed}/${capacity} ${unitPlural} ${inscribedWord}`);
  } else if (confirmed > 0) {
    parts.push(`${confirmed} ${unitPlural} ${inscribedWord}`);
  }

  if (capacity > 0 && spotsLeft <= 0) {
    parts.push(
      waitlistCount > 0
        ? `Cupo completo · ${waitlistCount} en espera`
        : "Cupo completo"
    );
  } else if (spotsLeft === 1) {
    parts.push(isPairs ? "1 pareja disponible" : "1 lugar disponible");
  } else if (spotsLeft > 1) {
    parts.push(
      isPairs
        ? `${spotsLeft} parejas disponibles`
        : `${spotsLeft} lugares disponibles`
    );
  }

  const description = parts.length > 0 ? parts.join(" · ") : FALLBACK_DESCRIPTION;
  return { title, description };
}

async function fetchPublicConvocatoriaForOg(slug) {
  const supabaseUrl = (
    process.env.REACT_APP_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ""
  ).replace(/\/$/, "");
  const supabaseKey = (
    process.env.REACT_APP_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();

  if (!supabaseUrl || !supabaseKey || typeof fetch !== "function") {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch(
      `${supabaseUrl}/rest/v1/rpc/get_tournament_open_registration_public`,
      {
        method: "POST",
        headers: {
          apikey: supabaseKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_slug: slug }),
        signal: controller.signal,
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || data.ok !== true) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function shareOg(req, res) {
  const slug = String(req.query.slug || "").trim();
  if (!slug || !/^[a-zA-Z0-9._-]+$/.test(slug)) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Not found");
    return;
  }

  const origin = resolveOrigin(req);
  const playUrl = `${origin}/jugar/${encodeURIComponent(slug)}`;
  // `n` = revisión de cupo (cache-bust WhatsApp). No afecta el redirect humano.
  const revisionRaw = String(req.query?.n || "").trim();
  const revision = /^\d{1,6}$/.test(revisionRaw) ? revisionRaw : "";
  const canonical = revision
    ? `${origin}/s/${encodeURIComponent(slug)}?n=${revision}`
    : `${origin}/s/${encodeURIComponent(slug)}`;

  const dto = await fetchPublicConvocatoriaForOg(slug);
  const { title, description } = buildConvocatoriaOgMeta(dto);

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
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta http-equiv="refresh" content="0;url=${escapeHtml(playUrl)}" />
</head>
<body>
  <p><a href="${escapeHtml(playUrl)}">Abrir convocatoria</a></p>
  <script>location.replace(${JSON.stringify(playUrl)});</script>
</body>
</html>`;

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // CDN corto; WhatsApp igual cachea por URL — por eso el query `n` en el share.
  res.setHeader(
    "Cache-Control",
    "public, max-age=0, s-maxage=15, must-revalidate"
  );
  res.setHeader("CDN-Cache-Control", "max-age=15");
  res.end(html);
}

shareOg.buildConvocatoriaOgMeta = buildConvocatoriaOgMeta;
shareOg.FALLBACK_TITLE = FALLBACK_TITLE;
shareOg.FALLBACK_DESCRIPTION = FALLBACK_DESCRIPTION;
module.exports = shareOg;
