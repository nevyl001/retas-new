#!/usr/bin/env node
/**
 * Prueba real: ListObjectsV2 + signed GET para padelito/ch0/2026-12-06.
 * Uso: node tools/rivieracam-connector/scripts/verify-r2-cloud-playback.js
 * Carga .env.local / connector secrets.
 */
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const root = path.resolve(__dirname, "../../..");
loadEnvFile(path.join(root, ".env.local"));
loadEnvFile(
  path.join(root, "tools/rivieracam-connector/.secrets/padelito.env")
);

const {
  listCloudBlocksFromR2,
  getR2SignedGetUrl,
  headR2Object,
  isR2Configured,
} = require(path.join(root, "api/rivieracam/_lib/r2"));

/** R2 firmado suele rechazar HEAD; Safari usa Range GET. */
function rangeProbe(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        headers: { Range: "bytes=0-1" },
      },
      (res) => {
        res.resume();
        resolve({
          status: res.statusCode,
          contentType: res.headers["content-type"] || "",
          contentRange: res.headers["content-range"] || "",
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

(async () => {
  const date = process.argv[2] || "2026-12-06";
  const club = "padelito";
  const channel = 0;

  if (!isR2Configured()) {
    console.error("FAIL: R2 no configurado (env)");
    process.exit(1);
  }

  const blocks = await listCloudBlocksFromR2(club, channel, date);
  console.log(`coverage blocks (${date}): ${blocks.length}`);
  if (!blocks.length) {
    console.error("FAIL: sin bloques R2");
    process.exit(1);
  }

  const newest = blocks[0];
  console.log("newest cloud:", {
    label: newest.label,
    startMin: newest.startMin,
    r2Key: newest.r2Key,
    size: newest.size,
  });
  console.log(
    "top5:",
    blocks.slice(0, 5).map((b) => b.label).join(", ")
  );

  if (newest.startMin < 21 * 60) {
    console.error(`FAIL: expected newest >= 21:00, got ${newest.label}`);
    process.exit(1);
  }
  const has2100 = blocks.some((b) => b.startMin === 21 * 60);
  if (!has2100) {
    console.error("FAIL: falta slot 21:00 en coverage");
    process.exit(1);
  }
  console.log("coverage includes 21:00:", has2100);

  const key21 = `${club}/ch${channel}/${date}/21-00.mp4`;
  const exists21 = await headR2Object(key21);
  console.log("HeadObject 21-00.mp4:", exists21 ? "ok" : "MISSING");
  if (!exists21) {
    console.error("FAIL: falta 21-00.mp4");
    process.exit(1);
  }

  const signed = await getR2SignedGetUrl(key21, 15 * 60);
  if (!signed) {
    console.error("FAIL: no se pudo firmar URL");
    process.exit(1);
  }
  console.log("signedUrl prefix:", signed.slice(0, 72) + "…");

  const probe = await rangeProbe(signed);
  console.log("Range GET bytes=0-1:", probe);
  if (probe.status !== 206 && probe.status !== 200) {
    console.error(`FAIL: HTTP ${probe.status}`);
    process.exit(1);
  }
  if (!String(probe.contentType).includes("video/mp4")) {
    console.error(`FAIL: Content-Type ${probe.contentType}`);
    process.exit(1);
  }

  console.log("PASS: coverage newest + playback signedUrl OK");
})().catch((e) => {
  console.error("FAIL:", e);
  process.exit(1);
});
