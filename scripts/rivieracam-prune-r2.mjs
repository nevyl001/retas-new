#!/usr/bin/env node
/**
 * Purga manual del bucket R2 rivieracam-replay a la ventana circular de 40 h.
 *
 * Uso:
 *   node scripts/rivieracam-prune-r2.mjs --dry-run
 *   node scripts/rivieracam-prune-r2.mjs --confirm
 *
 * Credenciales (env o tools/rivieracam-connector/.secrets/padelito.env):
 *   RIVIERACAM_S3_ENDPOINT
 *   RIVIERACAM_S3_BUCKET
 *   RIVIERACAM_S3_ACCESS_KEY_ID
 *   RIVIERACAM_S3_SECRET_ACCESS_KEY
 *   RIVIERACAM_CLUB_SLUG (default padelito)
 *   RIVIERACAM_R2_RETENTION_HOURS (default 40)
 *   RIVIERACAM_R2_MAX_BYTES (default 9000000000)
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DRY = process.argv.includes("--dry-run") || !process.argv.includes("--confirm");
const CONFIRM = process.argv.includes("--confirm");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i <= 0) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && (process.env[key] == null || process.env[key] === "")) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(
  path.join(ROOT, "tools/rivieracam-connector/.secrets/padelito.env")
);
loadEnvFile(
  path.join(
    process.env.HOME || "",
    ".rivieracam-connector/secrets/padelito.env"
  )
);

function normalizeEndpoint(raw, bucket) {
  let e = String(raw || "").trim().replace(/\/+$/, "");
  if (!e) return "";
  try {
    const u = new URL(e);
    const parts = u.pathname.split("/").filter(Boolean);
    const b = String(bucket || "").trim();
    if (b && parts.length && (parts[0] === b || parts.at(-1) === b)) {
      u.pathname = "/";
    }
    if (b && u.hostname.startsWith(`${b}.`)) {
      u.hostname = u.hostname.slice(b.length + 1);
    }
    e = `${u.protocol}//${u.host}`;
  } catch {
    /* keep */
  }
  return e;
}

const bucket = String(process.env.RIVIERACAM_S3_BUCKET || "").trim();
const endpoint = normalizeEndpoint(
  process.env.RIVIERACAM_S3_ENDPOINT || "",
  bucket
);
const accessKeyId = String(process.env.RIVIERACAM_S3_ACCESS_KEY_ID || "").trim();
const secretAccessKey = String(
  process.env.RIVIERACAM_S3_SECRET_ACCESS_KEY || ""
).trim();
const region = String(process.env.RIVIERACAM_S3_REGION || "auto").trim() || "auto";
const club = String(process.env.RIVIERACAM_CLUB_SLUG || "padelito")
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9_-]+/g, "-") || "padelito";
const channel = Number(process.env.RIVIERACAM_R2_CHANNEL || 0) || 0;
const retentionHours = Math.max(
  1,
  Math.min(168, Number(process.env.RIVIERACAM_R2_RETENTION_HOURS || 40) || 40)
);
const maxBytes = Math.max(
  100_000_000,
  Number(process.env.RIVIERACAM_R2_MAX_BYTES || 9_000_000_000) || 9_000_000_000
);
const maxObjects = Math.floor((retentionHours * 60) / 15);

if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
  console.error(
    "Faltan RIVIERACAM_S3_ENDPOINT / BUCKET / ACCESS_KEY_ID / SECRET_ACCESS_KEY"
  );
  process.exit(2);
}

if (!CONFIRM && !process.argv.includes("--dry-run")) {
  console.log("Modo dry-run por defecto. Pasa --confirm para borrar.");
}

const client = new S3Client({
  region,
  endpoint,
  credentials: { accessKeyId, secretAccessKey },
  forcePathStyle: true,
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

const WARM_RE = /\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i;

async function listAll(prefix) {
  const out = [];
  let token;
  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        MaxKeys: 1000,
        ContinuationToken: token,
      })
    );
    for (const o of res.Contents || []) {
      if (!o.Key || !(o.Size || 0)) continue;
      out.push({
        key: o.Key,
        size: Number(o.Size) || 0,
        lastModifiedMs: o.LastModified ? o.LastModified.getTime() : null,
      });
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return out;
}

function parseWarm(key) {
  const m = WARM_RE.exec(key);
  if (!m) return null;
  const date = m[1];
  const startMin = Number(m[2]) * 60 + Number(m[3]);
  const [y, mo, d] = date.split("-").map(Number);
  const slotMs = Date.UTC(
    y,
    mo - 1,
    d,
    Math.floor(startMin / 60) + 6,
    startMin % 60,
    0
  );
  return { key, date, startMin, slotMs };
}

function planWarmDeletes(objects, nowMs = Date.now()) {
  const blocks = [];
  let totalBytesBefore = 0;
  for (const o of objects) {
    const p = parseWarm(o.key);
    if (!p) continue;
    totalBytesBefore += o.size;
    blocks.push({ ...p, size: o.size });
  }
  blocks.sort((a, b) => b.slotMs - a.slotMs);
  if (!blocks.length) {
    return { deleteKeys: [], keep: 0, totalBytesBefore, totalBytesAfter: 0 };
  }
  const newest = blocks[0].slotMs;
  const cutoff = Math.min(
    newest - retentionHours * 3600_000,
    nowMs - retentionHours * 3600_000
  );
  const deleteKeys = [];
  let keptBytes = 0;
  let keep = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const tooOld = b.slotMs < cutoff;
    const overCount = i >= maxObjects;
    const overBytes = keptBytes + b.size > maxBytes && keep > 0;
    if (tooOld || overCount || overBytes) {
      deleteKeys.push(b.key);
      continue;
    }
    keep += 1;
    keptBytes += b.size;
  }
  return { deleteKeys, keep, totalBytesBefore, totalBytesAfter: keptBytes };
}

async function deleteKeys(keys) {
  let deleted = 0;
  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    const res = await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
      })
    );
    deleted += (res.Deleted || []).length || chunk.length;
  }
  return deleted;
}

const warmPrefix = `${club}/ch${channel}/`;
const clipPrefix = `${club}/clips/`;
const warmObjects = await listAll(warmPrefix);
const plan = planWarmDeletes(warmObjects);
const clipObjects = [
  ...(await listAll(clipPrefix)),
  ...(await listAll("clips/")),
];
const now = Date.now();
const clipDeletes = clipObjects
  .filter((o) => {
    if (!/clips\//i.test(o.key)) return false;
    if (o.lastModifiedMs == null) return true;
    return now - o.lastModifiedMs > 24 * 3600_000;
  })
  .map((o) => o.key);

const mb = (n) => (n / (1024 * 1024)).toFixed(1);

console.log(
  JSON.stringify(
    {
      mode: CONFIRM ? "confirm" : "dry-run",
      bucket,
      club,
      channel,
      retentionHours,
      maxObjects,
      maxBytes,
      warmListed: warmObjects.length,
      warmKeep: plan.keep,
      warmDelete: plan.deleteKeys.length,
      bytesBeforeMB: mb(plan.totalBytesBefore),
      bytesAfterMB: mb(plan.totalBytesAfter),
      clipDelete: clipDeletes.length,
      sampleWarmDeletes: plan.deleteKeys.slice(0, 12),
      sampleClipDeletes: clipDeletes.slice(0, 8),
    },
    null,
    2
  )
);

if (!CONFIRM) {
  console.log("Dry-run OK. Ejecuta con --confirm para borrar.");
  process.exit(0);
}

const deletedWarm = await deleteKeys(plan.deleteKeys);
const deletedClips = await deleteKeys(clipDeletes);
console.log(
  JSON.stringify({
    ok: true,
    deletedWarm,
    deletedClips,
  })
);
