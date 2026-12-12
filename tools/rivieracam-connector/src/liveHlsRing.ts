/**
 * Buffer circular HLS de 30s y servidor HTTP en 127.0.0.1:1984.
 * Cloudflare Tunnel sigue apuntando a 1984; go2rtc escucha en 1985.
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import http from "http";
import net from "net";
import path from "path";

export const HLS_RING_PORT = 1984;
export const GO2RTC_HTTP_PORT = 1985;
export const HLS_RING_ROOT = "/tmp/rivieracam-hls";

export function hlsRingDir(streamName: string): string {
  const safe = streamName.replace(/[^a-zA-Z0-9_-]/g, "") || "padelito_ch0";
  return path.join(HLS_RING_ROOT, safe);
}

export function hlsRingPlaylistPath(streamName: string): string {
  return path.join(hlsRingDir(streamName), "index.m3u8");
}

function cors(res: http.ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Accept, Range, Origin, Content-Type"
  );
}

function sendFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  file: string,
  contentType: string,
  cacheControl: string
): void {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile() || st.size <= 0) {
      cors(res);
      res.statusCode = 404;
      res.setHeader("Cache-Control", "no-store");
      res.end();
      return;
    }
    cors(res);
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", cacheControl);
    res.setHeader("Content-Length", String(st.size));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on("error", () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
    stream.pipe(res);
  });
}

function segmentName(pathname: string): string | null {
  const base = path.basename(pathname);
  if (!/^seg_\d+\.ts$/.test(base)) return null;
  if (pathname.endsWith(`/${base}`) || pathname === base) return base;
  return null;
}

function isPlaylistPath(pathname: string): boolean {
  return (
    pathname === "/api/stream.m3u8" ||
    pathname === "/api/hls/index.m3u8" ||
    pathname === "/api/hls/playlist.m3u8" ||
    pathname === "/index.m3u8"
  );
}

function proxyToGo2rtc(
  req: http.IncomingMessage,
  res: http.ServerResponse
): void {
  const headers = { ...req.headers, host: `127.0.0.1:${GO2RTC_HTTP_PORT}` };
  const upstream = http.request(
    {
      hostname: "127.0.0.1",
      port: GO2RTC_HTTP_PORT,
      path: req.url || "/",
      method: req.method,
      headers,
    },
    (up) => {
      cors(res);
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on("error", () => {
    if (!res.headersSent) {
      cors(res);
      res.statusCode = 502;
      res.end();
    } else {
      res.end();
    }
  });
  req.pipe(upstream);
}

export function startHlsRingServer(streamName: string): http.Server {
  const dir = hlsRingDir(streamName);
  fs.mkdirSync(dir, { recursive: true });
  const server = http.createServer((req, res) => {
    cors(res);
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      proxyToGo2rtc(req, res);
      return;
    }
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      pathname = "/";
    }
    if (isPlaylistPath(pathname)) {
      sendFile(
        req,
        res,
        hlsRingPlaylistPath(streamName),
        "application/vnd.apple.mpegurl",
        "no-store, no-cache"
      );
      return;
    }
    const seg = segmentName(pathname);
    if (seg) {
      sendFile(
        req,
        res,
        path.join(dir, seg),
        "video/mp2t",
        "public, max-age=30"
      );
      return;
    }
    proxyToGo2rtc(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const upstream = net.connect(GO2RTC_HTTP_PORT, "127.0.0.1", () => {
      const lines = [`${req.method || "GET"} ${req.url || "/"} HTTP/1.1`];
      for (const [key, value] of Object.entries(req.headers)) {
        if (value == null) continue;
        const rendered = Array.isArray(value) ? value.join(", ") : value;
        lines.push(`${key}: ${key.toLowerCase() === "host" ? `127.0.0.1:${GO2RTC_HTTP_PORT}` : rendered}`);
      }
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head && head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  server.listen(HLS_RING_PORT, "127.0.0.1");
  return server;
}

export function startHlsRingFfmpeg(
  ffmpegBin: string,
  streamName: string,
  logFile: string
): ChildProcess {
  const dir = hlsRingDir(streamName);
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.unlinkSync(hlsRingPlaylistPath(streamName));
  } catch {
    /* primera ejecución */
  }
  const safe = streamName.replace(/[^a-zA-Z0-9_-]/g, "") || "padelito_ch0";
  const child = spawn(
    ffmpegBin,
    [
      "-loglevel",
      "warning",
      "-fflags",
      "+genpts+discardcorrupt",
      "-rtsp_transport",
      "tcp",
      "-i",
      `rtsp://127.0.0.1:8554/${safe}`,
      "-c:v",
      "copy",
      "-bsf:v",
      "dump_extra,setts=pts=PTS-STARTPTS:dts=DTS-STARTPTS",
      "-c:a",
      "aac",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-af",
      "asetpts=PTS-STARTPTS",
      "-avoid_negative_ts",
      "make_zero",
      "-f",
      "hls",
      "-hls_time",
      "2",
      "-hls_list_size",
      "15",
      "-hls_flags",
      "delete_segments+independent_segments+omit_endlist",
      "-hls_segment_filename",
      path.join(dir, "seg_%05d.ts"),
      path.join(dir, "index.m3u8"),
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  const append = (chunk: Buffer) => {
    try {
      fs.appendFileSync(logFile, chunk);
    } catch {
      /* ignore */
    }
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  return child;
}
