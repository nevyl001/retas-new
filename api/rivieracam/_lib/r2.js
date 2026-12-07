/**
 * Cliente S3-compatible (Cloudflare R2) para pre-warm y playback firmado.
 * Si faltan variables, todas las funciones fallan en silencio → fallback NVR.
 */
const {
  S3Client,
  HeadObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  GetBucketCorsCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const {
  DAY_START_MIN,
  DAY_END_MIN,
  isAuthorizedSlotStartMin,
} = require("./scheduleWindow");
const { REPLAY_RETENTION_HOURS } = require("./civilDate");

const SIGNED_GET_TTL_SEC = 15 * 60;
/** Ignorar stubs/parciales: un bloque warm real suele superar ~100 KB. */
const MIN_CLOUD_OBJECT_BYTES = 100_000;
const REPLAY_RETENTION_MS = REPLAY_RETENTION_HOURS * 60 * 60 * 1000;

let cachedClient = null;
let cachedKey = "";

/** Endpoint canónico: https://<account>.r2.cloudflarestorage.com (sin slash ni bucket). */
function normalizeS3Endpoint(raw, bucket) {
  let e = String(raw || "").trim();
  if (!e) return "";
  // Vercel a veces guarda el host sin esquema → new URL / AWS SDK: Invalid URL.
  if (!/^https?:\/\//i.test(e)) {
    e = `https://${e.replace(/^\/+/, "")}`;
  }
  e = e.replace(/\/+$/, "");
  try {
    const u = new URL(e);
    const parts = u.pathname.split("/").filter(Boolean);
    const b = String(bucket || "").trim();
    if (b && parts.length) {
      if (parts[0] === b || parts[parts.length - 1] === b) {
        u.pathname = "/";
      }
    } else if (parts.length) {
      // Quitar path sobrante genérico
      u.pathname = "/";
    }
    if (b && u.hostname.startsWith(`${b}.`)) {
      u.hostname = u.hostname.slice(b.length + 1);
    }
    if (!u.hostname) return "";
    e = `https://${u.host}`;
  } catch {
    return "";
  }
  return e;
}

/** Fingerprint seguro del endpoint (sin secrets) para r2Probe. */
function endpointFingerprint(cfg) {
  if (!cfg || !cfg.endpoint) {
    return { endpointHost: null, endpointOk: false };
  }
  try {
    const u = new URL(cfg.endpoint);
    return {
      endpointHost: u.hostname || null,
      endpointOk: Boolean(u.protocol === "https:" && u.hostname),
    };
  } catch {
    return { endpointHost: null, endpointOk: false };
  }
}

function scrubEnv(raw) {
  let v = String(raw || "").trim();
  // Secretos pegados en Vercel a veces traen comillas o \\n literales.
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1).trim();
  }
  v = v.replace(/\\n/g, "").replace(/\r/g, "").trim();
  return v;
}

function readConfig() {
  const bucket = scrubEnv(process.env.RIVIERACAM_S3_BUCKET);
  const endpoint = normalizeS3Endpoint(
    scrubEnv(process.env.RIVIERACAM_S3_ENDPOINT),
    bucket
  );
  const accessKeyId = scrubEnv(process.env.RIVIERACAM_S3_ACCESS_KEY_ID);
  const secretAccessKey = scrubEnv(process.env.RIVIERACAM_S3_SECRET_ACCESS_KEY);
  const region = scrubEnv(process.env.RIVIERACAM_S3_REGION) || "auto";
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey, region };
}

function isR2Configured() {
  return Boolean(readConfig());
}

function getR2EndpointFingerprint() {
  return endpointFingerprint(readConfig());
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
    // AWS SDK ≥3.729 manda checksums que rompen R2 Head/Get/Put.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  cachedKey = key;
  return { client: cachedClient, cfg };
}

function slotLabelFromStartMin(startMin) {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  return `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
}

function buildR2ObjectKey({ clubSlug, channel, date, startMin }) {
  const slug =
    String(clubSlug || "club")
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

function parseSlotKey(key, clubSlug, channel) {
  const prefix = `${clubSlug}/ch${Number(channel) || 0}/`;
  if (!key || !key.startsWith(prefix) || !key.endsWith(".mp4")) return null;
  const rest = key.slice(prefix.length, -4); // YYYY-MM-DD/HH-MM
  const m = /^(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})$/.exec(rest);
  if (!m) return null;
  return {
    date: m[1],
    startMin: Number(m[2]) * 60 + Number(m[3]),
    objectKey: key,
  };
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

async function listR2Objects(prefix, maxKeys = 100) {
  const ctx = getClient();
  if (!ctx) return { objects: [], error: "not_configured" };
  try {
    const out = [];
    let token;
    do {
      const res = await ctx.client.send(
        new ListObjectsV2Command({
          Bucket: ctx.cfg.bucket,
          Prefix: prefix || "",
          MaxKeys: Math.min(1000, maxKeys),
          ContinuationToken: token,
        })
      );
      for (const o of res.Contents || []) {
        if (o.Key && (o.Size || 0) > 0) out.push({ key: o.Key, size: o.Size || 0 });
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
      if (out.length >= maxKeys) break;
    } while (token);
    return { objects: out.slice(0, maxKeys), error: null };
  } catch (e) {
    return {
      objects: [],
      error: e && e.name ? `${e.name}: ${e.message || ""}`.slice(0, 180) : "list_failed",
    };
  }
}

/**
 * ¿El bloque (inicio civil) sigue dentro de la ventana móvil de replay?
 * Usa el inicio de grabación del tramo en TZ del club.
 */
function isCloudBlockWithinRetention(date, startMin, timeZone, now = new Date()) {
  if (!isAuthorizedSlotStartMin(startMin)) return false;
  const startMs = civilLocalToUtcMs(date, startMin, timeZone);
  if (startMs == null || !Number.isFinite(startMs)) return false;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs)) return false;
  return startMs >= nowMs - REPLAY_RETENTION_MS && startMs <= nowMs + 60_000;
}

/**
 * Bloques cloud de un día vía ListObjectsV2.
 * Solo [07:00, 23:00) y dentro de las 48 h corridas (TZ del club).
 * date/HH-MM en la clave son literales civiles — sin Date/UTC para el nombre.
 * Orden: más reciente → más antiguo.
 */
async function listCloudBlocksFromR2(clubSlug, channel, date, opts = {}) {
  const slug =
    String(clubSlug || "club")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "club";
  const day = String(date || "").trim();
  const timeZone = opts.timeZone || "America/Mexico_City";
  const now = opts.now || new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return {
      blocks: [],
      probe: {
        configured: isR2Configured(),
        prefix: "",
        listed: 0,
        kept: 0,
        error: "invalid_date",
      },
    };
  }
  const prefix = `${slug}/ch${Number(channel) || 0}/${day}/`;
  const listed = await listR2Objects(prefix, 500);
  const objs = listed.objects || [];
  const blocks = [];
  for (const o of objs) {
    if ((o.size || 0) < MIN_CLOUD_OBJECT_BYTES) continue;
    const parsed = parseSlotKey(o.key, slug, channel);
    if (!parsed || parsed.date !== day) continue;
    if (parsed.startMin < DAY_START_MIN || parsed.startMin >= DAY_END_MIN) {
      continue;
    }
    if (!isAuthorizedSlotStartMin(parsed.startMin)) continue;
    if (!isCloudBlockWithinRetention(parsed.date, parsed.startMin, timeZone, now)) {
      continue;
    }
    blocks.push({
      date: parsed.date,
      startMin: parsed.startMin,
      label: slotLabelFromStartMin(parsed.startMin).replace("-", ":"),
      r2Key: parsed.objectKey,
      size: o.size || 0,
    });
  }
  blocks.sort((a, b) => b.startMin - a.startMin);
  return {
    blocks,
    probe: {
      configured: isR2Configured(),
      prefix,
      listed: objs.length,
      kept: blocks.length,
      error: listed.error || null,
    },
  };
}

/** Slots cloud de un día vía ListObjectsV2 (fuente de verdad). */
async function listCloudSlotsFromR2(clubSlug, channel, date, opts = {}) {
  const { blocks } = await listCloudBlocksFromR2(clubSlug, channel, date, opts);
  return blocks.map((b) => b.startMin).sort((a, b) => a - b);
}

/**
 * Lista bloques cloud probando el canal de la cámara y, si vacío, el canal
 * de warm del conector (suele ser ch0). Evita timeout NVR cuando el MP4 ya
 * está en R2 bajo otro ch* del mismo club.
 */
async function listCloudBlocksWithChannelFallback(
  clubSlug,
  channel,
  date,
  fallbackChannels = [0],
  opts = {}
) {
  const tried = new Set();
  const probes = [];
  const order = [Number(channel) || 0, ...fallbackChannels.map((n) => Number(n) || 0)];
  for (const ch of order) {
    if (tried.has(ch)) continue;
    tried.add(ch);
    const { blocks, probe } = await listCloudBlocksFromR2(
      clubSlug,
      ch,
      date,
      opts
    );
    probes.push({ channel: ch, ...probe });
    if (blocks.length) return { channel: ch, blocks, probes };
  }
  return { channel: Number(channel) || 0, blocks: [], probes };
}

/**
 * Resuelve la clave R2 de un slot civil (date + startMin literales).
 * Prueba canal pedido y fallbacks; no usa Date/toISOString para el nombre.
 */
async function resolveR2KeyForSlot({
  clubSlug,
  channel,
  date,
  startMin,
  r2Key,
  fallbackChannels = [0],
  timeZone = "America/Mexico_City",
  now = new Date(),
}) {
  const day = String(date || "").trim();
  const slot = snapStartMin(startMin);
  if (!isAuthorizedSlotStartMin(slot)) return null;
  if (!isCloudBlockWithinRetention(day, slot, timeZone, now)) return null;
  if (r2Key && (await headR2Object(r2Key))) {
    const parsed = parseSlotKey(
      r2Key,
      String(clubSlug || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "club",
      channel
    );
    if (parsed) {
      if (
        !isAuthorizedSlotStartMin(parsed.startMin) ||
        !isCloudBlockWithinRetention(parsed.date, parsed.startMin, timeZone, now)
      ) {
        return null;
      }
      return {
        objectKey: r2Key,
        startMin: parsed.startMin,
        date: parsed.date,
        channel: Number(channel) || 0,
      };
    }
    // r2Key canónico de otro canal: aún así servir si Head OK y en ventana.
    const m = /\/ch(\d+)\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i.exec(r2Key);
    if (m) {
      const otherStart = Number(m[3]) * 60 + Number(m[4]);
      const otherDate = m[2];
      if (
        !isAuthorizedSlotStartMin(otherStart) ||
        !isCloudBlockWithinRetention(otherDate, otherStart, timeZone, now)
      ) {
        return null;
      }
      return {
        objectKey: r2Key,
        startMin: otherStart,
        date: otherDate,
        channel: Number(m[1]) || 0,
      };
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const tried = new Set();
  const order = [Number(channel) || 0, ...fallbackChannels.map((n) => Number(n) || 0)];
  for (const ch of order) {
    if (tried.has(ch)) continue;
    tried.add(ch);
    const objectKey = buildR2ObjectKey({
      clubSlug,
      channel: ch,
      date: day,
      startMin: slot,
    });
    if (await headR2Object(objectKey)) {
      return { objectKey, startMin: slot, date: day, channel: ch };
    }
  }
  return null;
}

/** Valida que r2Key pertenece al club/canal y tiene forma canónica. */
function isCanonicalR2Key(r2Key, clubSlug, channel) {
  const parsed = parseSlotKey(
    String(r2Key || "").trim(),
    String(clubSlug || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "club",
    channel
  );
  return Boolean(parsed && parsed.objectKey === String(r2Key || "").trim());
}

/**
 * Convierte fecha civil + minuto local → epoch ms (solo para windowStart/End).
 * No usar para construir claves R2.
 */
function civilLocalToUtcMs(date, startMin, timeZone) {
  const day = String(date || "").trim();
  const minute = Math.max(0, Math.floor(Number(startMin) || 0));
  const hh = Math.floor(minute / 60);
  const mm = minute % 60;
  const tz = timeZone || "America/Mexico_City";
  const local = `${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
  let guess = Date.parse(`${local}Z`);
  if (!Number.isFinite(guess)) return null;
  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date(guess))
        .map((p) => [p.type, p.value])
    );
    const got = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    const wantMs = Date.parse(local.replace("T", " ") + " GMT");
    const gotMs = Date.parse(got.replace("T", " ") + " GMT");
    if (!Number.isFinite(wantMs) || !Number.isFinite(gotMs)) break;
    const delta = wantMs - gotMs;
    guess += delta;
    if (Math.abs(delta) < 500) break;
  }
  return guess;
}

/** Último bloque .mp4 en R2 para club/canal (newest-first por key). */
async function findLatestR2Block(clubSlug, channel) {
  const slug =
    String(clubSlug || "club")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "club";
  const prefix = `${slug}/ch${Number(channel) || 0}/`;
  const listed = await listR2Objects(prefix, 500);
  const objs = listed.objects || [];
  const parsed = [];
  for (const o of objs) {
    const p = parseSlotKey(o.key, slug, channel);
    if (p) parsed.push({ ...p, size: o.size });
  }
  if (!parsed.length) return null;
  parsed.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return b.startMin - a.startMin;
  });
  return parsed[0];
}

function resolveClubSlug(clubId, connectorMeta) {
  const fromMeta =
    connectorMeta && typeof connectorMeta === "object"
      ? String(connectorMeta.clubSlug || connectorMeta.club_slug || "").trim()
      : "";
  if (fromMeta) {
    return fromMeta
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || fromMeta;
  }
  const envSlug = String(process.env.RIVIERACAM_CLUB_SLUG || "").trim();
  if (envSlug) return envSlug;
  const mapRaw = String(process.env.RIVIERACAM_CLUB_SLUG_MAP || "").trim();
  if (mapRaw && clubId) {
    for (const part of mapRaw.split(",")) {
      const [id, slug] = part.split(":").map((s) => String(s || "").trim());
      if (id && slug && id === String(clubId)) return slug;
    }
  }
  // Nunca usar un prefijo de UUID: los objetos viven bajo slugs estables (p. ej. padelito/).
  return "padelito";
}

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

async function ensurePlayerCors() {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "not_configured" };
  const desired = [
    {
      AllowedOrigins: [
        "https://appriviera.rivieraopen.com",
        "http://localhost:3000",
      ],
      AllowedMethods: ["GET", "HEAD"],
      AllowedHeaders: ["*"],
      ExposeHeaders: ["ETag", "Content-Length", "Content-Type"],
      MaxAgeSeconds: 86400,
    },
  ];
  try {
    await ctx.client.send(
      new PutBucketCorsCommand({
        Bucket: ctx.cfg.bucket,
        CORSConfiguration: { CORSRules: desired },
      })
    );
    return { ok: true };
  } catch (e) {
    try {
      const cur = await ctx.client.send(
        new GetBucketCorsCommand({ Bucket: ctx.cfg.bucket })
      );
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        existing: cur.CORSRules || [],
      };
    } catch {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }
}

module.exports = {
  SIGNED_GET_TTL_SEC,
  MIN_CLOUD_OBJECT_BYTES,
  normalizeS3Endpoint,
  isR2Configured,
  getR2EndpointFingerprint,
  buildR2ObjectKey,
  slotLabelFromStartMin,
  snapStartMin,
  parseSlotKey,
  headR2Object,
  getR2SignedGetUrl,
  listR2Objects,
  listCloudBlocksFromR2,
  listCloudSlotsFromR2,
  listCloudBlocksWithChannelFallback,
  resolveR2KeyForSlot,
  isCanonicalR2Key,
  isCloudBlockWithinRetention,
  civilLocalToUtcMs,
  findLatestR2Block,
  resolveClubSlug,
  cloudSlotsFromMeta,
  cloudSegmentsFromSlots,
  ensurePlayerCors,
};
