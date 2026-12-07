/**
 * URL de preview OG / WhatsApp para cualquier destino público.
 *
 * Con REACT_APP_SHARE_OG_BASE_URL (Edge share-reta-og):
 *   ${BASE}?slug=<public_slug>
 *   ${BASE}?dest=<pathname>
 *
 * SIN esa variable:
 *   convocatoria → /s/:slug (API Vercel sin og:image; evita el banner
 *   negro del icono 512 que WhatsApp inventa al scrapear /jugar).
 *   otros destinos → URL SPA real.
 *
 * NUNCA usar /share/public ni /share/reta como fallback: la SPA no
 * sirve meta OG y rompe el destino al abrir el enlace.
 */

export type SharePublicOgTarget =
  | { kind: "slug"; slug: string }
  | { kind: "dest"; pathname: string };

/** Bustea la caché de preview de WhatsApp cuando cambia el cupo. */
export type ShareOgUrlOptions = {
  /**
   * Revisión del roster (p. ej. confirmed_count).
   * Misma URL sin `n` → WhatsApp reusa el preview viejo (2/8 vs 3/8).
   */
  revision?: number | string | null;
};

function configuredShareOgBase(): string {
  return (process.env.REACT_APP_SHARE_OG_BASE_URL || "").replace(/\/$/, "");
}

/** Solo dígitos / corto: no filtrar PII; solo versionar el scrape. */
function normalizeShareRevision(
  revision: number | string | null | undefined
): string | null {
  if (revision == null || revision === "") return null;
  const n = String(revision).trim();
  if (!/^\d{1,6}$/.test(n)) return null;
  return n;
}

function appendShareRevision(
  url: string,
  revision?: number | string | null
): string {
  const n = normalizeShareRevision(revision);
  if (!url || !n) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}n=${n}`;
}

function appOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "";
}

/** Pathname canónico que empieza con `/`. */
export function normalizePublicDestPath(urlOrPath: string): string {
  const raw = (urlOrPath || "").trim();
  if (!raw) return "";
  try {
    if (/^https?:\/\//i.test(raw)) {
      const u = new URL(raw);
      return `${u.pathname}${u.search}` || "/";
    }
  } catch {
    /* fall through */
  }
  const path = raw.startsWith("/") ? raw : `/${raw}`;
  return path.split("#")[0] || "/";
}

/** Preview compacta en Vercel (sin imagen) para convocatorias. */
export function buildCompactConvocatoriaSharePath(slug: string): string {
  const s = slug.trim();
  if (!s) return "";
  return `/s/${encodeURIComponent(s)}`;
}

export function buildSharePublicOgUrl(target: SharePublicOgTarget): string {
  const envBase = configuredShareOgBase();

  if (target.kind === "slug") {
    const s = target.slug.trim();
    if (!s) return "";
    if (envBase) {
      return `${envBase}?slug=${encodeURIComponent(s)}`;
    }
    const o = appOrigin();
    const path = buildCompactConvocatoriaSharePath(s);
    return o ? `${o}${path}` : path;
  }

  const dest = normalizePublicDestPath(target.pathname);
  if (!dest || dest === "/") return "";
  if (envBase) {
    return `${envBase}?dest=${encodeURIComponent(dest)}`;
  }
  const o = appOrigin();
  return o ? `${o}${dest}` : dest;
}

/** Compat convocatoria: slug → OG compacto (Edge o /s/:slug). */
export function buildShareRetaOgUrl(
  slug: string,
  opts?: ShareOgUrlOptions
): string {
  return appendShareRevision(
    buildSharePublicOgUrl({ kind: "slug", slug }),
    opts?.revision
  );
}

/**
 * A partir de la URL SPA, genera la URL a copiar para WhatsApp.
 * Con Edge configurada → share-reta-og; si no → /s/:slug (compacto).
 */
export function buildSharePublicOgUrlFromPlayUrl(
  playUrl: string,
  opts?: ShareOgUrlOptions
): string {
  const dest = normalizePublicDestPath(playUrl);
  if (!dest) return "";
  const jugar = dest.match(/^\/(?:jugar|reta-abierta|s)\/([^/?#]+)/i);
  if (jugar?.[1]) {
    return appendShareRevision(
      buildSharePublicOgUrl({
        kind: "slug",
        slug: decodeURIComponent(jugar[1]),
      }),
      opts?.revision
    );
  }
  return appendShareRevision(
    buildSharePublicOgUrl({ kind: "dest", pathname: dest }),
    opts?.revision
  );
}

export function buildShareRetaOgUrlForTests(
  slug: string,
  baseUrl: string
): string {
  return `${baseUrl.replace(/\/$/, "")}?slug=${encodeURIComponent(slug.trim())}`;
}

export function buildShareDestOgUrlForTests(
  destPath: string,
  baseUrl: string
): string {
  const dest = normalizePublicDestPath(destPath);
  return `${baseUrl.replace(/\/$/, "")}?dest=${encodeURIComponent(dest)}`;
}

/** true solo cuando el FE apunta a la Edge Function real. */
export function isShareOgEdgeConfigured(): boolean {
  return Boolean(configuredShareOgBase());
}
