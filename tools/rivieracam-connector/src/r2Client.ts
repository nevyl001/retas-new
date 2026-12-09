import fs from "fs";
import path from "path";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  PutBucketCorsCommand,
} from "@aws-sdk/client-s3";
import type { R2ListedObject } from "./r2Retention";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Readable } from "stream";

export type R2Config = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

let cached: { key: string; client: S3Client; cfg: R2Config } | null = null;

/** Endpoint canónico sin trailing slash ni bucket en path/subdominio. */
export function normalizeS3Endpoint(raw: string, bucket: string): string {
  let e = String(raw || "").trim();
  if (!e) return "";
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
      u.pathname = "/";
    }
    if (b && u.hostname.startsWith(`${b}.`)) {
      u.hostname = u.hostname.slice(b.length + 1);
    }
    e = `${u.protocol}//${u.host}`;
  } catch {
    e = e.replace(/\/+$/, "");
  }
  return e;
}

export function readR2Config(): R2Config | null {
  const bucket = String(process.env.RIVIERACAM_S3_BUCKET || "").trim();
  const endpoint = normalizeS3Endpoint(
    String(process.env.RIVIERACAM_S3_ENDPOINT || ""),
    bucket
  );
  const accessKeyId = String(process.env.RIVIERACAM_S3_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(
    process.env.RIVIERACAM_S3_SECRET_ACCESS_KEY || ""
  ).trim();
  const region =
    String(process.env.RIVIERACAM_S3_REGION || "auto").trim() || "auto";
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, region, accessKeyId, secretAccessKey };
}

export function isR2Configured(): boolean {
  return Boolean(readR2Config());
}

function getClient(): { client: S3Client; cfg: R2Config } | null {
  const cfg = readR2Config();
  if (!cfg) return null;
  const key = `${cfg.endpoint}|${cfg.bucket}|${cfg.accessKeyId}|${cfg.region}`;
  if (cached && cached.key === key) {
    return { client: cached.client, cfg: cached.cfg };
  }
  const client = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  cached = { key, client, cfg };
  return { client, cfg };
}

export function normalizeClubSlug(raw: string | null | undefined): string {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "padelito";
}

export function clubSlug(): string {
  return normalizeClubSlug(process.env.RIVIERACAM_CLUB_SLUG || "padelito");
}

export function buildWarmObjectKey(
  channel: number,
  date: string,
  startMin: number,
  slug?: string
): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  const slot = `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
  const prefix = slug != null ? normalizeClubSlug(slug) : clubSlug();
  return `${prefix}/ch${Number(channel) || 0}/${date}/${slot}.mp4`;
}

export async function r2ObjectExists(objectKey: string): Promise<boolean> {
  const ctx = getClient();
  if (!ctx) return false;
  try {
    await ctx.client.send(
      new HeadObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey })
    );
    return true;
  } catch {
    return false;
  }
}

export async function listR2Keys(prefix: string, maxKeys = 100): Promise<string[]> {
  const listed = await listR2Objects(prefix, { maxKeys });
  return listed.map((o) => o.key);
}

/** Lista paginada con tamaño (y LastModified) para poda circular. */
export async function listR2Objects(
  prefix: string,
  opts?: { maxKeys?: number }
): Promise<R2ListedObject[]> {
  const ctx = getClient();
  if (!ctx) return [];
  const hardCap = Math.max(1, Math.min(5000, opts?.maxKeys ?? 2000));
  const out: R2ListedObject[] = [];
  let token: string | undefined;
  try {
    do {
      const res = await ctx.client.send(
        new ListObjectsV2Command({
          Bucket: ctx.cfg.bucket,
          Prefix: prefix,
          MaxKeys: Math.min(1000, hardCap - out.length),
          ContinuationToken: token,
        })
      );
      for (const o of res.Contents || []) {
        if (!o.Key || !(o.Size || 0)) continue;
        out.push({
          key: String(o.Key),
          size: Number(o.Size) || 0,
          lastModifiedMs: o.LastModified
            ? o.LastModified.getTime()
            : null,
        });
        if (out.length >= hardCap) return out;
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  } catch {
    return out;
  }
}

export async function deleteR2Object(
  objectKey: string
): Promise<{ ok: boolean; error?: string }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "r2_not_configured" };
  try {
    await ctx.client.send(
      new DeleteObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey })
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** DeleteObjects en lotes de 1000. */
export async function deleteR2Objects(
  keys: string[]
): Promise<{ ok: boolean; deleted: number; errors: string[] }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, deleted: 0, errors: ["r2_not_configured"] };
  const unique = Array.from(
    new Set(keys.map((k) => String(k || "").trim()).filter(Boolean))
  );
  if (!unique.length) return { ok: true, deleted: 0, errors: [] };
  let deleted = 0;
  const errors: string[] = [];
  for (let i = 0; i < unique.length; i += 1000) {
    const chunk = unique.slice(i, i + 1000);
    try {
      const res = await ctx.client.send(
        new DeleteObjectsCommand({
          Bucket: ctx.cfg.bucket,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        })
      );
      deleted += (res.Deleted || []).length || chunk.length;
      for (const err of res.Errors || []) {
        errors.push(`${err.Key || "?"}:${err.Code || err.Message || "error"}`);
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { ok: errors.length === 0, deleted, errors };
}

async function streamToFile(body: Readable, filePath: string): Promise<number> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.part`;
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    body.on("error", reject);
    out.on("error", reject);
    out.on("finish", () => resolve());
    body.pipe(out);
  });
  const st = await fs.promises.stat(tmp);
  if (st.size < 1000) {
    try {
      await fs.promises.rm(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw new Error("r2_download_too_small");
  }
  await fs.promises.rename(tmp, filePath);
  return st.size;
}

/** URL firmada GET (HTTP Range / -ss antes de -i en ffmpeg). */
export async function presignR2GetUrl(
  objectKey: string,
  expiresSec = 300
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "r2_not_configured" };
  try {
    const url = await getSignedUrl(
      ctx.client,
      new GetObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey }),
      { expiresIn: Math.max(60, Math.min(3600, expiresSec)) }
    );
    return { ok: true, url };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Descarga un objeto R2 a disco (reusa el cliente S3 en proceso). */
export async function downloadFileFromR2(
  objectKey: string,
  filePath: string
): Promise<{ ok: true; byteSize: number } | { ok: false; error: string }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "r2_not_configured" };
  try {
    const res = await ctx.client.send(
      new GetObjectCommand({ Bucket: ctx.cfg.bucket, Key: objectKey })
    );
    if (!res.Body) return { ok: false, error: "r2_empty_body" };
    const byteSize = await streamToFile(res.Body as Readable, filePath);
    return { ok: true, byteSize };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function uploadFileToR2(
  objectKey: string,
  filePath: string
): Promise<{ ok: true; byteSize: number } | { ok: false; error: string }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "r2_not_configured" };
  try {
    const body = fs.readFileSync(filePath);
    await ctx.client.send(
      new PutObjectCommand({
        Bucket: ctx.cfg.bucket,
        Key: objectKey,
        Body: body,
        ContentType: "video/mp4",
        CacheControl: "public, max-age=86400, immutable",
      })
    );
    // Confirmar visibilidad con Head (evita falsos positivos).
    const exists = await r2ObjectExists(objectKey);
    if (!exists) {
      return { ok: false, error: "upload_not_visible_after_put" };
    }
    return { ok: true, byteSize: body.length };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function ensurePlayerCors(): Promise<{ ok: boolean; error?: string }> {
  const ctx = getClient();
  if (!ctx) return { ok: false, error: "not_configured" };
  try {
    await ctx.client.send(
      new PutBucketCorsCommand({
        Bucket: ctx.cfg.bucket,
        CORSConfiguration: {
          CORSRules: [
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
          ],
        },
      })
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
