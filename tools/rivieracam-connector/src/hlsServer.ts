/**
 * Sirve HLS local (playlist + segmentos) solo tras un path-secret.
 * El túnel público sin el secreto no entrega video. La API de Riviera Cam
 * hace proxy con sesión de jugador y conoce el origen completo
 * (https://host/<secret>) vía live_playback_id de la cámara piloto.
 */
import http from "http";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { connectorHome } from "./paths";

export function hlsDir(): string {
  return path.join(connectorHome(), "hls");
}

export function ensureHlsDir(): string {
  const d = hlsDir();
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function originKeyPath(): string {
  return path.join(connectorHome(), "hls.origin.key");
}

/** Secreto estable por máquina; regenerable borrando hls.origin.key. */
export function getOrCreateHlsOriginKey(): string {
  const fromEnv = String(process.env.RIVIERACAM_HLS_ORIGIN_KEY || "").trim();
  if (/^[a-zA-Z0-9_-]{16,128}$/.test(fromEnv)) return fromEnv;
  const p = originKeyPath();
  try {
    if (fs.existsSync(p)) {
      const existing = fs.readFileSync(p, "utf8").trim();
      if (/^[a-zA-Z0-9_-]{16,128}$/.test(existing)) return existing;
    }
  } catch {
    /* ignore */
  }
  const key = crypto.randomBytes(24).toString("base64url");
  fs.mkdirSync(connectorHome(), { recursive: true });
  fs.writeFileSync(p, `${key}\n`, { mode: 0o600 });
  return key;
}

/** Une base pública del túnel + secreto → origen que guarda la API. */
export function buildHlsPublicOrigin(tunnelBase: string, key?: string): string {
  const base = String(tunnelBase || "")
    .trim()
    .replace(/\/$/, "");
  const secret = key || getOrCreateHlsOriginKey();
  if (!base) return "";
  // Si ya incluye el secreto (reinicio), no duplicar.
  if (base.endsWith(`/${secret}`)) return base;
  return `${base}/${secret}`;
}

function contentType(file: string): string {
  if (file.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (file.endsWith(".ts")) return "video/mp2t";
  if (file.endsWith(".m4s")) return "video/iso.segment";
  if (file.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}

export async function startHlsServer(
  port: number,
  originKey?: string
): Promise<http.Server> {
  const root = ensureHlsDir();
  const key = originKey || getOrCreateHlsOriginKey();
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Accept");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== "GET") {
      res.statusCode = 405;
      res.end("method");
      return;
    }
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const parts = url.pathname
      .replace(/^\/+/, "")
      .split("/")
      .filter(Boolean)
      .map((p) => decodeURIComponent(p));
    if (parts.length < 2 || parts[0] !== key) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("forbidden");
      return;
    }
    let rel = parts.slice(1).join("/");
    if (!rel) rel = "index.m3u8";
    if (rel.includes("..") || path.isAbsolute(rel)) {
      res.statusCode = 400;
      res.end("bad_path");
      return;
    }
    const full = path.join(root, rel);
    if (!full.startsWith(root) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.statusCode = 404;
      res.end("not_found");
      return;
    }
    res.setHeader("Content-Type", contentType(rel));
    res.setHeader("Cache-Control", "no-store");
    fs.createReadStream(full).pipe(res);
  });
  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      try {
        server.close();
      } catch {
        /* ignore */
      }
      reject(err);
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", onError);
      resolve();
    });
  });
  return server;
}
