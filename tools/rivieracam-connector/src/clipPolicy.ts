import fs from "fs";
import path from "path";

/**
 * Constantes canónicas sincronizadas con API y UI (verificadas por test).
 */
export const MIN_CLIP_SEC = 2;
export const MAX_CLIP_SEC = 300;
/** scrub_play: ventana de slot 15 min (seek local en el MP4). */
export const MAX_SCRUB_WINDOW_SEC = 15 * 60;
export const PIPELINE_VERSION = "pv2";
/** wm2: logo centrado + tagline (sin bloque negro opaco). */
export const WATERMARK_VERSION = "wm2";
export const MAX_INFLIGHT_CLIPS_PER_PLAYER = 3;
export const STALE_CLAIM_MINUTES = 10;
export const CLIP_RETENTION_DAYS = 2;

/**
 * Ancho del sello compuesto (logo + frase). ~48% del video para tipografía legible.
 * ffmpeg Homebrew no trae drawtext → la frase va baked en el PNG wm2.
 */
export const WATERMARK_WIDTH_RATIO = 0.48;
export const WATERMARK_MARGIN_RATIO = 0.02;
export const WATERMARK_OPACITY = 0.82;
export const WATERMARK_TAGLINE =
  "Vive los mejores puntos en Riviera Open";

export function isWatermarkedOrigin(origin: string | null | undefined): boolean {
  return String(origin || "").trim() !== "scrub_play";
}

export type WatermarkLayout = {
  logoWidth: number;
  marginX: number;
  marginY: number;
  opacity: number;
  tagline: string;
};

/**
 * Layout centrado: sello PNG (logo + tagline) al centro del frame.
 */
export function computeWatermarkLayout(
  videoWidth: number,
  videoHeight: number
): WatermarkLayout {
  if (!Number.isFinite(videoWidth) || videoWidth < 64) {
    throw new Error(`invalid_video_width:${videoWidth}`);
  }
  if (!Number.isFinite(videoHeight) || videoHeight < 64) {
    throw new Error(`invalid_video_height:${videoHeight}`);
  }
  const rawW = videoWidth * WATERMARK_WIDTH_RATIO;
  const evenW = Math.max(96, Math.round(rawW / 2) * 2);
  const marginX = Math.max(4, Math.round(videoWidth * WATERMARK_MARGIN_RATIO));
  const marginY = Math.max(4, Math.round(videoHeight * WATERMARK_MARGIN_RATIO));
  return {
    logoWidth: evenW,
    marginX,
    marginY,
    opacity: WATERMARK_OPACITY,
    tagline: WATERMARK_TAGLINE,
  };
}

export function resolveWatermarkLogoPath(): string {
  const override = String(process.env.RIVIERACAM_WATERMARK_LOGO_PATH || "").trim();
  if (override) return path.resolve(override);
  const wm2 = path.resolve(
    __dirname,
    "..",
    "assets",
    "riviera-open-watermark-wm2.png"
  );
  if (fs.existsSync(wm2)) return wm2;
  const connectorAsset = path.resolve(__dirname, "..", "assets", "riviera-open-logo.png");
  if (fs.existsSync(connectorAsset)) return connectorAsset;
  const publicLogo = path.resolve(__dirname, "..", "..", "..", "public", "logo-riviera.png");
  if (fs.existsSync(publicLogo)) return publicLogo;
  return wm2;
}

export function assertWatermarkLogoAvailable(logoPath?: string): {
  ok: true;
  logoPath: string;
} | {
  ok: false;
  errorCode: "watermark_logo_missing";
  errorMessage: string;
} {
  const resolved = logoPath ? path.resolve(logoPath) : resolveWatermarkLogoPath();
  try {
    if (!fs.existsSync(resolved)) {
      return {
        ok: false,
        errorCode: "watermark_logo_missing",
        errorMessage: "Falta el logo oficial para aplicar la marca de agua",
      };
    }
    const st = fs.statSync(resolved);
    if (!st.isFile() || st.size < 128) {
      return {
        ok: false,
        errorCode: "watermark_logo_missing",
        errorMessage: "El archivo del logo oficial está vacío o dañado",
      };
    }
    return { ok: true, logoPath: resolved };
  } catch {
    return {
      ok: false,
      errorCode: "watermark_logo_missing",
      errorMessage: "No se pudo leer el logo oficial de marca de agua",
    };
  }
}

export function maxDurationSecForOrigin(origin?: string | null): number {
  return String(origin || "").trim() === "scrub_play"
    ? MAX_SCRUB_WINDOW_SEC
    : MAX_CLIP_SEC;
}

export function validateConnectorDuration(
  startMs: number,
  endMs: number,
  maxSec = MAX_CLIP_SEC
): { ok: true; durationSec: number } | { ok: false; errorCode: string; errorMessage: string } {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return {
      ok: false,
      errorCode: "invalid_range",
      errorMessage: "Rango de inicio y fin inválido",
    };
  }
  const durSec = (endMs - startMs) / 1000;
  if (durSec < MIN_CLIP_SEC) {
    return {
      ok: false,
      errorCode: "clip_too_short",
      errorMessage: `La jugada debe durar al menos ${MIN_CLIP_SEC} s`,
    };
  }
  const hardCap = Math.max(MAX_CLIP_SEC, MAX_SCRUB_WINDOW_SEC);
  const ceiling = Math.max(MIN_CLIP_SEC, Math.min(hardCap, maxSec));
  if (durSec > ceiling + 0.5) {
    return {
      ok: false,
      errorCode: "clip_too_long",
      errorMessage: `La jugada no puede superar ${ceiling} s`,
    };
  }
  return { ok: true, durationSec: durSec };
}
