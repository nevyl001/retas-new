import fs from "fs";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";

export type R2Config = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

let cached: { key: string; client: S3Client; cfg: R2Config } | null = null;

export function readR2Config(): R2Config | null {
  const endpoint = String(process.env.RIVIERACAM_S3_ENDPOINT || "").trim();
  const bucket = String(process.env.RIVIERACAM_S3_BUCKET || "").trim();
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
  });
  cached = { key, client, cfg };
  return { client, cfg };
}

export function clubSlug(): string {
  const raw = String(process.env.RIVIERACAM_CLUB_SLUG || "padelito")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return raw || "padelito";
}

export function buildWarmObjectKey(
  channel: number,
  date: string,
  startMin: number
): string {
  const h = Math.floor(startMin / 60);
  const m = startMin % 60;
  const slot = `${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
  return `${clubSlug()}/ch${Number(channel) || 0}/${date}/${slot}.mp4`;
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
      })
    );
    return { ok: true, byteSize: body.length };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
