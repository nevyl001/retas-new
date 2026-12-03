import { supabase } from "../supabaseClient";

export const RIVIERACAM_LOGO_BUCKET = "rivieracam-logos";
export const RIVIERACAM_LOGO_MAX_BYTES = 5 * 1024 * 1024;

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export function validateRivieraCamLogoFile(file: File): void {
  const type = (file.type || "").toLowerCase();
  if (!ALLOWED_TYPES.has(type)) {
    throw new Error("Formato no válido. Usa PNG, WebP o JPG.");
  }
  if (file.size > RIVIERACAM_LOGO_MAX_BYTES) {
    throw new Error("La imagen supera 5 MB. Elige un archivo más ligero.");
  }
}

function extensionForType(type: string): string {
  const t = (type || "").toLowerCase();
  if (t.includes("png")) return "png";
  if (t.includes("webp")) return "webp";
  return "jpg";
}

export function rivieracamLogoStoragePath(clubId: string, ext: string): string {
  return `${clubId.trim()}/logo.${ext}`;
}

/**
 * Sube el logo tal cual (sin re-encode) para conservar transparencia.
 * Path: `{clubId}/logo.{ext}` en bucket `rivieracam-logos`.
 */
export async function uploadRivieraCamClubLogo(
  clubId: string,
  file: File
): Promise<string> {
  const id = clubId.trim();
  if (!id) throw new Error("Falta el club");
  validateRivieraCamLogoFile(file);

  const ext = extensionForType(file.type);
  const path = rivieracamLogoStoragePath(id, ext);
  const contentType = file.type || `image/${ext}`;

  // Limpia extensiones alternativas antes de upsert.
  const stale = ["png", "jpg", "jpeg", "webp"]
    .filter((e) => e !== ext && !(ext === "jpg" && e === "jpeg"))
    .map((e) => rivieracamLogoStoragePath(id, e === "jpeg" ? "jpg" : e));
  if (stale.length) {
    try {
      await supabase.storage.from(RIVIERACAM_LOGO_BUCKET).remove(stale);
    } catch {
      /* best-effort */
    }
  }

  const { error } = await supabase.storage
    .from(RIVIERACAM_LOGO_BUCKET)
    .upload(path, file, {
      upsert: true,
      contentType,
      cacheControl: "60",
    });

  if (error) {
    throw new Error(
      error.message?.trim()
        ? `No se pudo subir el logo: ${error.message}`
        : "No se pudo subir el logo"
    );
  }

  const { data } = supabase.storage
    .from(RIVIERACAM_LOGO_BUCKET)
    .getPublicUrl(path);
  return `${data.publicUrl}?v=${Date.now()}`;
}

export async function removeRivieraCamClubLogoFiles(
  clubId: string
): Promise<void> {
  const id = clubId.trim();
  if (!id) return;
  const paths = ["png", "jpg", "webp"].map((ext) =>
    rivieracamLogoStoragePath(id, ext)
  );
  try {
    await supabase.storage.from(RIVIERACAM_LOGO_BUCKET).remove(paths);
  } catch {
    /* ignore */
  }
}
