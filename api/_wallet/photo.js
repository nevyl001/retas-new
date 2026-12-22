// sharp es nativo: cargarlo al importar haría fallar todas las acciones de /api/wallet en un cold start.
const sharp = (...args) => require("sharp")(...args);
const { getSupabaseUrl } = require("../rivieracam/_lib/env");

const maxBytes = 512 * 1024;
const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const avatar = new RegExp(
  "^" + uuid + "/" + uuid + "[.]jpg(?:[?]v=[0-9]{1,16})?$",
);

async function sanitize(response) {
  if (
    !response.body ||
    response.headers.get("content-type")?.split(";")[0].toLowerCase() !==
      "image/jpeg" ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maxBytes) return null;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return null;
  try {
    const image = sharp(bytes, {
      limitInputPixels: 4096 * 1024,
      failOn: "warning",
    });
    const { format, width, height } = await image.metadata();
    if (format !== "jpeg" || width !== height || !width) return null;
    // El avatar oficial ya es cuadrado. Recodificar elimina EXIF y datos adjuntos.
    const jpeg = await image
      .rotate()
      .resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return "data:image/jpeg;base64," + jpeg.toString("base64");
  } catch {
    return null;
  }
}

function avatarUrl(raw) {
  if(!raw)return null;
  const origin = getSupabaseUrl();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin)) return null;
  const base = origin + "/storage/v1/object/public/jugadores-avatars/";
  if (
    typeof raw !== "string" ||
    !raw.startsWith(base) ||
    !avatar.test(raw.slice(base.length))
  )
    return null;
  return raw;
}
async function portrait(raw, fetcher = fetch) {
  if (!avatarUrl(raw)) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(raw, {
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 200) return await sanitize(response);
      await response.body?.cancel();
      if (response.status < 500 && response.status !== 429) return null;
    } catch {
      // Un único reintento por fallo transitorio. El sondeo normal vuelve a comprobar la foto.
    }
    if (!attempt) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

function photoBytes(card) {
  return Buffer.from(card.photo.split(",")[1], "base64");
}

module.exports = { portrait, photoBytes, avatarUrl };
