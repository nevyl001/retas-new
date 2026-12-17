import type { TorneoExpressBannerFit } from "./types";

export const TORNEO_BANNER_MAX_BYTES = 5 * 1024 * 1024;
export const TORNEO_BANNER_MAX_SIDE = 1920;
export const TORNEO_BANNER_DEFAULT_POSITION_Y = 50;

const ALLOWED_BANNER_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export function clampBannerPositionY(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TORNEO_BANNER_DEFAULT_POSITION_Y;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function normalizeBannerFit(
  value: string | null | undefined
): TorneoExpressBannerFit {
  return value === "contain" ? "contain" : "cover";
}

/**
 * Panorámico / horizontal ancho usa "cover"; flyers cuadrados o verticales
 * usan "contain" por defecto para no recortar patrocinadores ni texto.
 */
export function detectBannerFitFromSize(
  width: number,
  height: number
): TorneoExpressBannerFit {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "cover";
  }
  return width / height >= 1.45 ? "cover" : "contain";
}

export function validateTorneoBannerFile(file: File): void {
  const mime = (file.type || "").toLowerCase();
  const hasAllowedExt = /\.(jpe?g|png|webp)$/i.test(file.name || "");
  if (!ALLOWED_BANNER_TYPES.has(mime) && !hasAllowedExt) {
    throw new Error("Formato no válido. Usa una imagen JPG, PNG o WEBP.");
  }
  if (file.size > TORNEO_BANNER_MAX_BYTES) {
    throw new Error("La imagen supera 5 MB. Elige un archivo más ligero.");
  }
}

export function bannerPositionYLabel(posY: number): string {
  const clamped = clampBannerPositionY(posY);
  if (clamped <= 20) return "Arriba";
  if (clamped >= 80) return "Abajo";
  if (clamped === 50) return "Centro";
  return `${clamped}%`;
}
