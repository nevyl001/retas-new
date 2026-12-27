import { buildPublicOg } from "../retaAbierta/publicOg";
import { useEffect } from "react";

export const RIVIERA_FALLBACK_OG_IMAGE_PATH = "/og-reta.png?v=2";

export interface TorneoExpressOgInput {
  torneoNombre: string;
  modalidad?: string | null;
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

function resolveFallbackOgImage(path: string): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${path}`;
  }
  return path;
}

export function buildTorneoExpressOgMeta(
  input: TorneoExpressOgInput
): TorneoExpressOgMeta {
  const { title, description, image: path } = buildPublicOg({
    mode_type: input.modalidad || "torneo_express",
    nombre: input.torneoNombre,
    categoria: input.categoria,
    banner_url: input.bannerUrl,
  });
  const image = path.startsWith("/") ? resolveFallbackOgImage(path) : path;
  const twitterCard = "summary_large_image";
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
    modalidad,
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
      modalidad,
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
  }, [bannerUrl, categoria, enabled, gruposCount, parejasCount, torneoNombre, modalidad]);
}
