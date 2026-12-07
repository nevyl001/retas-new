/**
 * Cliente S3-compatible (Cloudflare R2) para pre-warm y playback firmado.
 * Si faltan variables, todas las funciones fallan en silencio → fallback NVR.
 */
const { S3Client, HeadObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const SIGNED_GET_TTL_SEC = 15 * 60;

let cachedClient = null;
let cachedKey = "";

function readConfig() {
  const endpoint = String(process.env.RIVIERACAM_S3_ENDPOINT || "").trim();
  const bucket = String(process.env.RIVIERACAM_S3_BUCKET || "").trim();
  const accessKeyId = String(process.env.RIVIERACAM_S3_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(
    process.env.RIVIERACAM_S3_SECRET_ACCESS_KEY || ""
  ).trim();
  const region = String(process.env.RIVIERACAM_S3_REGION || "auto").trim() || "auto";
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey, region };
}

function isR2Configured() {
  return Boolean(readConfig());
}

function getClient() {
  const cfg = readConfig();
  if (!cfg) return null;
  const key = `${cfg.endpoint}|${cfg.bucket}|${cfg.accessKeyId}|${cfg.region}`;
  if (cachedClient && cachedKey === key) return { client: cachedClient, cfg };
  cachedClient = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    forcePathStyle: true,
  });
  cachedKey = key;
  return { client: cachedClient, cfg };
}

/** HH-MM de slot de 15 min (minuto civil). */
function slotLabelFromStartMin(startMin) {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  return `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
}

/**
 * Object key: <club_slug>/<canal>/<YYYY-MM-DD>/<HH-MM>.mp4
 * canal = ch0, ch1…
 */
function buildR2ObjectKey({ clubSlug, channel, date, startMin }) {
  const slug = String(clubSlug || "club")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "club";
  const ch = `ch${Number(channel) || 0}`;
  const day = String(date || "").trim();
  const slot = slotLabelFromStartMin(Number(startMin) || 0);
  return `${slug}/${ch}/${day}/${slot}.mp4`;
}

function snapStartMin(minute) {
  const m = Math.max(0, Math.floor(Number(minute) || 0));
  return Math.floor(m / 15) * 15;
}

async function headR2Object(objectKey) {
  const ctx = getClient();
  if (!ctx || !objectKey) return false;
  try {
    await ctx.client.send(
      new HeadObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey })
    );
    return true;
  } catch {
    return false;
  }
}

async function getR2SignedGetUrl(objectKey, expiresInSec = SIGNED_GET_TTL_SEC) {
  const ctx = getClient();
  if (!ctx || !objectKey) return null;
  try {
    const url = await getSignedUrl(
      ctx.client,
      new GetObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey }),
      { expiresIn: Math.max(60, Math.min(3600, expiresInSec || SIGNED_GET_TTL_SEC)) }
    );
    return url || null;
  } catch {
    return null;
  }
}

/**
 * Resuelve slug de club: meta del conector → env map → id corto.
 * RIVIERACAM_CLUB_SLUG_MAP=uuid:padelito,uuid2:otro
 */
function resolveClubSlug(clubId, connectorMeta) {
  const fromMeta =
    connectorMeta && typeof connectorMeta === "object"
      ? String(connectorMeta.clubSlug || connectorMeta.club_slug || "").trim()
      : "";
  if (fromMeta) return fromMeta;
  const envSlug = String(process.env.RIVIERACAM_CLUB_SLUG || "").trim();
  if (envSlug) return envSlug;
  const mapRaw = String(process.env.RIVIERACAM_CLUB_SLUG_MAP || "").trim();
  if (mapRaw && clubId) {
    for (const part of mapRaw.split(",")) {
      const [id, slug] = part.split(":").map((s) => String(s || "").trim());
      if (id && slug && id === String(clubId)) return slug;
    }
  }
  return String(clubId || "club").slice(0, 8);
}

/**
 * Slots en nube desde meta.r2WarmByDate[date].slots (startMin[] o "HH:MM").
 */
function cloudSlotsFromMeta(meta, date, channel) {
  if (!meta || typeof meta !== "object") return [];
  const byDate =
    meta.r2WarmByDate && typeof meta.r2WarmByDate === "object"
      ? meta.r2WarmByDate
      : null;
  if (!byDate || !byDate[date] || typeof byDate[date] !== "object") return [];
  const day = byDate[date];
  if (
    day.channel != null &&
    Number.isFinite(Number(channel)) &&
    Number(day.channel) !== Number(channel)
  ) {
    return [];
  }
  const raw = Array.isArray(day.slots) ? day.slots : [];
  const out = [];
  for (const item of raw) {
    if (typeof item === "number" && Number.isFinite(item)) {
      out.push(snapStartMin(item));
      continue;
    }
    const s = String(item || "").trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(s) || /^(\d{1,2})-(\d{2})$/.exec(s);
    if (m) {
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (Number.isFinite(hh) && Number.isFinite(mm)) {
        out.push(snapStartMin(hh * 60 + mm));
      }
    }
  }
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

/** Fusiona slots de 15 min contiguos en segmentos kind=cloud. */
function cloudSegmentsFromSlots(slots) {
  if (!slots.length) return [];
  const sorted = [...slots].sort((a, b) => a - b);
  const segs = [];
  let start = sorted[0];
  let end = sorted[0] + 15;
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i];
    if (s <= end) {
      end = Math.max(end, s + 15);
    } else {
      segs.push({ startMin: start, endMin: end, kind: "cloud" });
      start = s;
      end = s + 15;
    }
  }
  segs.push({ startMin: start, endMin: end, kind: "cloud" });
  return segs;
}

module.exports = {
  SIGNED_GET_TTL_SEC,
  isR2Configured,
  buildR2ObjectKey,
  slotLabelFromStartMin,
  snapStartMin,
  headR2Object,
  getR2SignedGetUrl,
  resolveClubSlug,
  cloudSlotsFromMeta,
  cloudSegmentsFromSlots,
};
