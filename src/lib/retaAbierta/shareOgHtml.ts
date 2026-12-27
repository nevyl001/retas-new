/**
 * Pure OG HTML builder (testable). Edge Function share-reta-og must stay aligned.
 *
 * URL compartida (WhatsApp / Copiar convocatoria):
 *   ${REACT_APP_SHARE_OG_BASE_URL}?slug=<public_slug>
 *   ej. https://<project>.supabase.co/functions/v1/share-reta-og?slug=ra-xxxx
 *
 * Destino humano: ${PUBLIC_APP_ORIGIN}/jugar/<slug>
 * No redirect inmediato: meta refresh ≥8s + enlace visible.
 */

import { cleanPreviewText, home } from "./publicOg";

export const RIVIERA_OG_IMAGE = "https://appriviera.rivieraopen.com" + home.image;
export const RIVIERA_OG_TITLE = home.title;
export const RIVIERA_OG_DESCRIPTION = home.description;

export type ShareOgBrand = {
  premiumBrandingEnabled: boolean;
  brandingKey: string | null;
  clubTitle?: string | null;
};

export type ShareOgPayload = {
  slug: string;
  title: string;
  description: string;
  playUrl: string;
  canonicalUrl: string;
  brand: ShareOgBrand;
  appOrigin: string;
  /** Si premium sin imagen válida → Riviera */
  clubImageAbsoluteUrl?: string | null;
};

export function resolveShareOgImage(input: {
  brand: ShareOgBrand;
  appOrigin: string;
  clubImageAbsoluteUrl?: string | null;
}): string {
  if (
    input.brand.premiumBrandingEnabled &&
    input.brand.brandingKey &&
    input.clubImageAbsoluteUrl
  ) {
    return input.clubImageAbsoluteUrl;
  }
  if (input.brand.premiumBrandingEnabled && input.brand.brandingKey) {
    const key = encodeURIComponent(input.brand.brandingKey);
    return `${input.appOrigin.replace(/\/$/, "")}/branding/${key}/og.png`;
  }
  return RIVIERA_OG_IMAGE;
}

export function resolveShareOgTitle(input: {
  eventTitle: string;
  brand: ShareOgBrand;
}): string {
  if (input.brand.premiumBrandingEnabled && input.brand.clubTitle) {
    return `${input.eventTitle} · ${input.brand.clubTitle}`;
  }
  if (input.brand.premiumBrandingEnabled && input.brand.brandingKey) {
    return input.eventTitle;
  }
  return input.eventTitle || RIVIERA_OG_TITLE;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildShareRetaOgHtml(payload: ShareOgPayload): string {
  const image = resolveShareOgImage(payload);
  const title = cleanPreviewText(resolveShareOgTitle({
    eventTitle: payload.title,
    brand: payload.brand,
  })) || RIVIERA_OG_TITLE;
  const description = cleanPreviewText(payload.description) || RIVIERA_OG_DESCRIPTION;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Riviera Open" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(payload.canonicalUrl)}" />
  <meta property="og:image" content="${escapeHtml(image)}" />
  <meta name="twitter:image" content="${escapeHtml(image)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(payload.canonicalUrl)}" />
  <meta http-equiv="refresh" content="8;url=${escapeHtml(payload.playUrl)}" />
</head>
<body>
  <p><a href="${escapeHtml(payload.playUrl)}">Abrir convocatoria</a></p>
  <script>setTimeout(function(){ location.replace(${JSON.stringify(
    payload.playUrl
  ).replace(/</g, "\\u003c")}); }, 8500);</script>
</body>
</html>`;
}

/** Políticas de exposición: false → 404 (no HTML con datos). */
export function shouldExposeShareOg(input: {
  enabled: boolean | null | undefined;
  status: string | null | undefined;
}): boolean {
  if (input.enabled === false) return false;
  const s = String(input.status || "").toLowerCase();
  if (s === "draft" || s === "cancelled" || s === "closed") return false;
  return true;
}
