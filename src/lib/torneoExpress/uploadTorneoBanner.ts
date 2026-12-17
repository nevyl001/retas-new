import { supabase } from "../supabaseClient";
import { EVENTO_FLYER_BUCKET } from "./constants";
import {
  detectBannerFitFromSize,
  TORNEO_BANNER_MAX_SIDE,
  validateTorneoBannerFile,
} from "./bannerConfig";
import type { TorneoExpressBannerFit } from "./types";

type DrawableSource = HTMLImageElement | ImageBitmap;

async function loadDrawableBanner(file: File): Promise<{
  source: DrawableSource;
  width: number;
  height: number;
  release: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
        resizeQuality: "high",
      } as unknown as ImageBitmapOptions);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      /* fallback */
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("No se pudo leer la imagen."));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      release: () => {},
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function inspectTorneoBannerFile(file: File): Promise<{
  width: number;
  height: number;
  recommendedFit: TorneoExpressBannerFit;
}> {
  validateTorneoBannerFile(file);
  try {
    const { width, height, release } = await loadDrawableBanner(file);
    try {
      return {
        width,
        height,
        recommendedFit: detectBannerFitFromSize(width, height),
      };
    } finally {
      release();
    }
  } catch {
    return { width: 0, height: 0, recommendedFit: "cover" };
  }
}

async function resizeTorneoBannerFile(file: File): Promise<{
  blob: Blob;
  contentType: string;
  ext: string;
  recommendedFit: TorneoExpressBannerFit;
}> {
  const { source, width, height, release } = await loadDrawableBanner(file);
  const recommendedFit = detectBannerFitFromSize(width, height);
  try {
    const maxSide = Math.max(width, height);
    const scale =
      maxSide > TORNEO_BANNER_MAX_SIDE ? TORNEO_BANNER_MAX_SIDE / maxSide : 1;
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas no disponible");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, outW, outH);

    const mime = (file.type || "").toLowerCase();
    const targetMime =
      mime.includes("png") || mime.includes("webp") ? "image/webp" : "image/jpeg";

    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), type, 0.9);
      });

    let blob = await encode(targetMime);
    let contentType = targetMime;
    if (!blob && targetMime !== "image/jpeg") {
      blob = await encode("image/jpeg");
      contentType = "image/jpeg";
    }
    if (!blob) {
      throw new Error("No se pudo procesar la imagen.");
    }

    const ext = contentType === "image/webp" ? "webp" : "jpg";
    return { blob, contentType, ext, recommendedFit };
  } finally {
    release();
  }
}

export function extractBannerStoragePath(
  bannerUrl: string | null | undefined
): string | null {
  const raw = (bannerUrl ?? "").trim();
  if (!raw) return null;
  const marker = `/storage/v1/object/public/${EVENTO_FLYER_BUCKET}/`;
  const idx = raw.indexOf(marker);
  if (idx === -1) return null;
  const afterMarker = raw.slice(idx + marker.length).split("?")[0]?.split("#")[0];
  if (!afterMarker) return null;
  try {
    return decodeURIComponent(afterMarker);
  } catch {
    return afterMarker;
  }
}

export async function removeTorneoBannerStorageObject(
  bannerUrl: string | null | undefined
): Promise<void> {
  const objectPath = extractBannerStoragePath(bannerUrl);
  if (!objectPath) return;
  try {
    await supabase.storage.from(EVENTO_FLYER_BUCKET).remove([objectPath]);
  } catch {
    /* limpieza best-effort */
  }
}

/**
 * Sube el banner horizontal del Torneo Express al bucket `evento-flyers`
 * respetando la política RLS `(storage.foldername(name))[1] = auth.uid()`.
 */
export async function uploadTorneoExpressBanner(
  torneoId: string,
  file: File
): Promise<{
  url: string;
  recommendedFit: TorneoExpressBannerFit;
}> {
  const tid = torneoId.trim();
  if (!tid) throw new Error("Falta el identificador del torneo.");
  validateTorneoBannerFile(file);

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user?.id) {
    throw new Error("Inicia sesión para subir el banner del evento.");
  }

  let blob: Blob;
  let contentType: string;
  let ext: string;
  let recommendedFit: TorneoExpressBannerFit = "cover";
  try {
    const resized = await resizeTorneoBannerFile(file);
    blob = resized.blob;
    contentType = resized.contentType;
    ext = resized.ext;
    recommendedFit = resized.recommendedFit;
  } catch {
    blob = file;
    contentType = file.type || "image/jpeg";
    ext = contentType.includes("png")
      ? "png"
      : contentType.includes("webp")
        ? "webp"
        : "jpg";
  }

  const objectPath = `${user.id}/torneo-express/${tid}/banner-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(EVENTO_FLYER_BUCKET)
    .upload(objectPath, blob, {
      upsert: true,
      contentType,
      cacheControl: "3600",
    });

  if (error) {
    throw new Error(
      error.message?.trim()
        ? `No se pudo subir el banner: ${error.message}`
        : "No se pudo subir el banner."
    );
  }

  const { data } = supabase.storage
    .from(EVENTO_FLYER_BUCKET)
    .getPublicUrl(objectPath);

  return {
    url: data.publicUrl,
    recommendedFit,
  };
}
