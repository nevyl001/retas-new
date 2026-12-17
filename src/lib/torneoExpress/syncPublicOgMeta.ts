import { useEffect } from "react";

export const RIVIERA_FALLBACK_OG_IMAGE_PATH = "/logo-riviera.png";

export interface TorneoExpressOgInput {
  torneoNombre: string;
  categoria?: string | null;
  gruposCount?: number;
  parejasCount?: number;
  bannerUrl?: string | null;
}

export interface TorneoExpressOgMeta {
  title: string;
  description: string;
  image: string;
  twitterCard: "summary_large_image" | "summary";
  url: string;
}

function resolveFallbackOgImage(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${RIVIERA_FALLBACK_OG_IMAGE_PATH}`;
  }
  return RIVIERA_FALLBACK_OG_IMAGE_PATH;
}

export function buildTorneoExpressOgMeta(
  input: TorneoExpressOgInput
): TorneoExpressOgMeta {
  const nombre = input.torneoNombre.trim() || "Torneo Express";
  const categoria = (input.categoria ?? "").trim();
  const title = categoria
    ? `${nombre} · ${categoria} | Riviera Open`
    : `${nombre} | Riviera Open`;

  const gruposCount =
    typeof input.gruposCount === "number" && input.gruposCount > 0
      ? input.gruposCount
      : 0;
  const parejasCount =
    typeof input.parejasCount === "number" && input.parejasCount > 0
      ? input.parejasCount
      : 0;

  const description =
    gruposCount > 0 && parejasCount > 0
      ? `Consulta ${parejasCount} ${parejasCount === 1 ? "pareja" : "parejas"}, ${gruposCount} ${gruposCount === 1 ? "grupo" : "grupos"}, horarios y resultados en vivo en Riviera Open.`
      : "Consulta parejas, grupos, horarios y resultados en vivo en Riviera Open.";

  const cleanBanner = (input.bannerUrl ?? "").trim();
  const hasBanner = Boolean(cleanBanner);
  const image = hasBanner ? cleanBanner : resolveFallbackOgImage();
  const twitterCard = hasBanner ? "summary_large_image" : "summary";
  const url =
    typeof window !== "undefined" && window.location?.href
      ? window.location.href
      : "";

  return {
    title,
    description,
    image,
    twitterCard,
    url,
  };
}

function upsertMetaTag(
  attr: "property" | "name",
  key: string,
  content: string
): () => void {
  if (typeof document === "undefined" || !document.head) return () => {};
  const selector = `meta[${attr}="${key}"]`;
  const existing = document.head.querySelector(selector);
  if (existing) {
    const prev = existing.getAttribute("content");
    existing.setAttribute("content", content);
    return () => {
      if (prev === null) existing.removeAttribute("content");
      else existing.setAttribute("content", prev);
    };
  }
  const el = document.createElement("meta");
  el.setAttribute(attr, key);
  el.setAttribute("content", content);
  document.head.appendChild(el);
  return () => {
    el.remove();
  };
}

export function useTorneoExpressOgMeta(
  input: TorneoExpressOgInput & { enabled?: boolean }
): void {
  const {
    torneoNombre,
    categoria = null,
    gruposCount = 0,
    parejasCount = 0,
    bannerUrl = null,
    enabled = true,
  } = input;

  useEffect(() => {
    if (!enabled || !torneoNombre.trim() || typeof document === "undefined") {
      return;
    }

    const meta = buildTorneoExpressOgMeta({
      torneoNombre,
      categoria,
      gruposCount,
      parejasCount,
      bannerUrl,
    });

    const prevTitle = document.title;
    document.title = meta.title;

    const cleanups: Array<() => void> = [
      upsertMetaTag("property", "og:title", meta.title),
      upsertMetaTag("property", "og:description", meta.description),
      upsertMetaTag("property", "og:image", meta.image),
      upsertMetaTag("name", "twitter:card", meta.twitterCard),
      upsertMetaTag("name", "twitter:title", meta.title),
      upsertMetaTag("name", "twitter:description", meta.description),
      upsertMetaTag("name", "twitter:image", meta.image),
      upsertMetaTag("name", "description", meta.description),
    ];

    if (meta.url) {
      cleanups.push(upsertMetaTag("property", "og:url", meta.url));
      cleanups.push(upsertMetaTag("name", "twitter:url", meta.url));
    }

    return () => {
      document.title = prevTitle;
      for (const restore of cleanups) {
        restore();
      }
    };
  }, [bannerUrl, categoria, enabled, gruposCount, parejasCount, torneoNombre]);
}
