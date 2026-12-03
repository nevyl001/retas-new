/**
 * Sirve HLS local (playlist + segmentos). Solo LAN/túnel; la auth real
 * la hace la API de Riviera Cam al hacer proxy con sesión.
 */
import http from "http";
import fs from "fs";
import path from "path";
import { connectorHome } from "./paths";

export function hlsDir(): string {
  return path.join(connectorHome(), "hls");
}

export function ensureHlsDir(): string {
  const d = hlsDir();
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function contentType(file: string): string {
  if (file.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (file.endsWith(".ts")) return "video/mp2t";
  if (file.endsWith(".m4s")) return "video/iso.segment";
  if (file.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}

export function startHlsServer(port: number): http.Server {
  const root = ensureHlsDir();
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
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
    let rel = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (!rel || rel === "") rel = "index.m3u8";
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
  server.listen(port, "127.0.0.1");
  return server;
}
