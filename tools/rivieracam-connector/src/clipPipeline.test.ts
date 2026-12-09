import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, it } from "node:test";
import {
  assertWatermarkLogoAvailable,
  computeWatermarkLayout,
  validateConnectorDuration,
} from "./clipPolicy";
import {
  inferDeviceOffsetSec,
  inspectReolinkContainer,
  unwrappedPtsDeltaUs,
} from "./reolinkContainer";
import {
  isValidCachedBlock,
  pruneBlockCache,
} from "./blockCache";
import { pickOverlappingFiles } from "./reolinkExtract";
import {
  applyWatermarkToMp4,
  makeBrowserMp4FromElementary,
  probeFile,
} from "./ffmpeg";
import { runCmd } from "./runCmd";

describe("watermark layout y validación de logo", () => {
  it("calcula sello centrado ~48% + tagline Riviera Open", () => {
    const l640 = computeWatermarkLayout(640, 360);
    assert.equal(l640.logoWidth, 308);
    assert.equal(l640.logoWidth % 2, 0);
    assert.equal(l640.marginX, 13);
    assert.equal(l640.marginY, 7);
    assert.equal(l640.opacity, 0.82);
    assert.match(l640.tagline, /Riviera Open/i);

    const l1920 = computeWatermarkLayout(1920, 1080);
    assert.equal(l1920.logoWidth, 922);
    assert.equal(l1920.marginX, 38);
    assert.equal(l1920.marginY, 22);

    const l854 = computeWatermarkLayout(854, 480);
    assert.equal(l854.logoWidth, 410);
    assert.equal(l854.logoWidth % 2, 0);
  });

  it("falla con watermark_logo_missing si falta el archivo del logo", () => {
    const missing = assertWatermarkLogoAvailable("/tmp/does-not-exist-riviera-logo.png");
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.errorCode, "watermark_logo_missing");
    }

    const present = assertWatermarkLogoAvailable();
    assert.equal(present.ok, true);
  });

  it("valida duración 2..300 s en conector", () => {
    const base = Date.parse("2026-12-03T15:45:00.000Z");
    assert.equal(validateConnectorDuration(base, base - 1000).ok, false);
    assert.equal(validateConnectorDuration(base, base + 1000).ok, false);
    assert.equal(validateConnectorDuration(base, base + 2000).ok, true);
    assert.equal(validateConnectorDuration(base, base + 300_000).ok, true);
    assert.equal(validateConnectorDuration(base, base + 305_000).ok, false);
  });
});

describe("reolinkContainer — wrap PTS y offset horario", () => {
  it("maneja wrap u32 de microsegundos correctamente", () => {
    const prev = 0xffff_0000;
    const cur = 0x0000_3880; // +0x13880 = 80,000 us = 80 ms
    assert.equal(unwrappedPtsDeltaUs(prev, cur), 0x13880);
  });

  it("infiere offset horario UTC-6 del NVR a partir de epoch embebido", () => {
    // local 10:00:00 vs UTC 16:00:00 (+21600s)
    const localEndMs = Date.UTC(2026, 11, 3, 10, 0, 0);
    const epLast = Math.floor(Date.UTC(2026, 11, 3, 15, 59, 58) / 1000);
    assert.equal(inferDeviceOffsetSec(localEndMs, epLast), 21600);
  });
});

describe("pickOverlappingFiles multibloque", () => {
  it("devuelve todos los bloques solapados en orden cronológico (09:58–10:02)", () => {
    const list = pickOverlappingFiles(
      [
        { name: "b2", start: "2026-12-03T09:59:58", end: "2026-12-03T11:00:00" },
        { name: "b0", start: "2026-12-03T07:59:58", end: "2026-12-03T09:00:01" },
        { name: "b1", start: "2026-12-03T08:59:59", end: "2026-12-03T10:00:00" },
      ],
      "2026-12-03T09:58:00",
      "2026-12-03T10:02:00"
    );
    assert.deepEqual(list.map((f) => f.name), ["b1", "b2"]);
  });
});

describe("blockCache — validación y poda LRU/TTL", () => {
  it("descarta bloques truncados y poda los más antiguos al superar maxBytes", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcam-cache-test-"));
    try {
      const f1 = path.join(dir, "block1");
      const f2 = path.join(dir, "block2");
      const f3 = path.join(dir, "block3");
      fs.writeFileSync(f1, Buffer.alloc(4096, 1));
      fs.writeFileSync(f2, Buffer.alloc(4096, 2));
      fs.writeFileSync(f3, Buffer.alloc(4096, 3));
      const now = Date.now();
      fs.utimesSync(f1, new Date(now - 30_000), new Date(now - 30_000));
      fs.utimesSync(f2, new Date(now - 20_000), new Date(now - 20_000));
      fs.utimesSync(f3, new Date(now - 10_000), new Date(now - 10_000));

      assert.equal(isValidCachedBlock(f1, 20_000), false);
      assert.equal(isValidCachedBlock(f1, 4096), true);

      const res = pruneBlockCache(dir, {
        maxBytes: 8192,
        maxAgeMs: 24 * 3600 * 1000,
        nowMs: now,
        protectPaths: [f3],
      });
      assert.equal(res.removedFiles, 1);
      assert.equal(fs.existsSync(f1), false);
      assert.equal(fs.existsSync(f2), true);
      assert.equal(fs.existsSync(f3), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pipeline real ffmpeg — duración real ±1 s y marca de agua obligatoria", () => {
  const ffmpegPath = process.env.FFMPEG_PATH || "/opt/homebrew/bin/ffmpeg";
  const ffprobePath = process.env.FFPROBE_PATH || "/opt/homebrew/bin/ffprobe";
  const hasFfmpeg = fs.existsSync(ffmpegPath) && fs.existsSync(ffprobePath);

  it(
    "produce MP4 a duración real (±1 s) para ES 10 fps y aplica marca de agua",
    { skip: !hasFfmpeg ? "ffmpeg/ffprobe no disponibles en esta ruta" : false },
    async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcam-fftest-"));
    try {
      // Generar 8 s de H.264 elemental a 10 fps (640x360) y envolverlo en chunks 00dc/01dc Reolink.
      const rawH264 = path.join(dir, "gen.h264");
      const gen = await runCmd(ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=8:size=640x360:rate=10",
        "-c:v",
        "libx264",
        "-g",
        "20",
        "-keyint_min",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "h264",
        rawH264,
      ]);
      assert.equal(gen.code, 0, gen.stderr);

      // Dividir en Access Units (cada SPS/IDR o non-IDR slice) para crear chunks 00dcH264 / 01dcH264
      const bytes = fs.readFileSync(rawH264);
      const starts: number[] = [];
      for (let i = 0; i < bytes.length - 4; i += 1) {
        if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
          const nalType = bytes[i + 4] & 0x1f;
          // Nuevo frame en SPS (7) o non-IDR slice (1)
          if (nalType === 7 || nalType === 1) {
            starts.push(i);
          }
        }
      }
      assert.ok(starts.length >= 60, `esperaba >=60 frames, got ${starts.length}`);

      const baseEpoch = Math.floor(Date.UTC(2026, 11, 3, 15, 45, 0) / 1000);
      const chunks: Buffer[] = [];
      for (let idx = 0; idx < starts.length; idx += 1) {
        const a = starts[idx];
        const b = idx + 1 < starts.length ? starts[idx + 1] : bytes.length;
        const payload = bytes.subarray(a, b);
        const isKf = (payload[4] & 0x1f) === 7;
        const extraLen = isKf ? 8 : 0;
        const hdr = Buffer.alloc(24 + extraLen);
        hdr.write(isKf ? "00dcH264" : "01dcH264", 0, "ascii");
        hdr.writeUInt32LE(payload.length, 8);
        hdr.writeUInt32LE(extraLen, 12);
        hdr.writeUInt32LE(idx * 100_000, 16); // 100 ms = 10 fps exactos
        hdr.writeUInt32LE(68, 20);
        if (isKf) {
          hdr.writeUInt32LE(baseEpoch + Math.floor(idx / 10), 24);
          hdr.writeUInt32LE(0, 28);
        }
        chunks.push(hdr, payload);
      }
      const blockPath = path.join(dir, "synthetic_reolink.bin");
      fs.writeFileSync(blockPath, Buffer.concat(chunks));

      const inspected = inspectReolinkContainer(blockPath);
      assert.ok(inspected);
      assert.equal(inspected?.codec, "h264");

      // Extraer ventana de 5 s reales (15:45:01 → 15:45:06)
      const baseMp4 = path.join(dir, "base.mp4");
      const ext = await makeBrowserMp4FromElementary({
        ffmpegPath,
        ffprobePath,
        inputPath: blockPath,
        outputPath: baseMp4,
        blockStartMs: Date.UTC(2026, 11, 3, 9, 45, 0),
        blockEndMs: Date.UTC(2026, 11, 3, 9, 45, 8),
        windowStartMs: Date.UTC(2026, 11, 3, 9, 45, 1),
        windowEndMs: Date.UTC(2026, 11, 3, 9, 45, 6),
        windowStartUtcMs: (baseEpoch + 1) * 1000,
        windowEndUtcMs: (baseEpoch + 6) * 1000,
        workDir: dir,
      });
      assert.equal(ext.ok, true, ext.error);
      assert.ok(ext.probe?.durationSec != null);
      assert.ok(
        Math.abs((ext.probe?.durationSec ?? 0) - 5.0) <= 1.0,
        `duración fuera de ±1s: ${ext.probe?.durationSec}`
      );
      assert.ok(
        ext.realFps && ext.realFps >= 9 && ext.realFps <= 11,
        `realFps inesperado: ${ext.realFps}`
      );

      // Marca de agua centrada + tagline (wm2)
      const wmMp4 = path.join(dir, "watermarked.mp4");
      const wm = await applyWatermarkToMp4({
        ffmpegPath,
        ffprobePath,
        inputPath: baseMp4,
        outputPath: wmMp4,
      });
      assert.equal(wm.ok, true, wm.error);
      assert.equal(wm.layout?.logoWidth, 308);
      assert.match(wm.layout?.tagline || "", /Riviera Open/i);
      const usedVt = Boolean(wm.ffmpegArgs?.includes("h264_videotoolbox"));
      if (usedVt) {
        assert.ok(wm.ffmpegArgs?.includes("-b:v"));
        assert.ok(wm.ffmpegArgs?.includes("6000k"));
        assert.ok(wm.ffmpegArgs?.includes("high"));
      } else {
        assert.ok(wm.ffmpegArgs?.includes("-crf"));
        assert.ok(wm.ffmpegArgs?.includes("20"));
        assert.ok(wm.ffmpegArgs?.includes("veryfast"));
        assert.ok(wm.ffmpegArgs?.includes("6500k"));
      }
      assert.ok(
        (wm.ffmpegArgs?.join(" ") || "").includes(
          "scale=-2:'min(1080,ih)':flags=lanczos"
        ),
        "salida debe escalar a máx 1080p con lanczos"
      );
      assert.ok(wm.ffmpegArgs?.includes("+faststart"));
      const fc = wm.ffmpegArgs?.join(" ") || "";
      assert.ok(
        fc.includes("overlay=(W-w)/2:(H-h)/2"),
        `overlay centrado esperado, got ${fc}`
      );
      assert.ok(fc.includes("colorkey="), `colorkey de fondo negro esperado`);
      assert.equal(fc.includes("drawtext="), false, "drawtext no disponible en ffmpeg Homebrew");
      const wmProbe = await probeFile(ffprobePath, wmMp4);
      assert.equal(wmProbe?.videoCodec, "h264");
      assert.equal(wmProbe?.pixFmt, "yuv420p");
      assert.ok(Math.abs((wmProbe?.durationSec ?? 0) - 5.0) <= 1.0);

      // Clip sintético con pista de audio (anullsrc) -> h264 + aac 96k + faststart
      const audioSrcMp4 = path.join(dir, "src_av.mp4");
      const genAv = await runCmd(ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=3:size=1280x720:rate=15",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=mono",
        "-shortest",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        audioSrcMp4,
      ]);
      assert.equal(genAv.code, 0, genAv.stderr);
      const wmAvMp4 = path.join(dir, "watermarked_av.mp4");
      const wmAv = await applyWatermarkToMp4({
        ffmpegPath,
        ffprobePath,
        inputPath: audioSrcMp4,
        outputPath: wmAvMp4,
      });
      assert.equal(wmAv.ok, true, wmAv.error);
      assert.ok(
        wmAv.ffmpegArgs?.includes("128k") || wmAv.ffmpegArgs?.includes("96k")
      );
      const avProbe = await probeFile(ffprobePath, wmAvMp4);
      assert.equal(avProbe?.videoCodec, "h264");
      assert.equal(avProbe?.audioCodec, "aac");
      assert.equal(avProbe?.pixFmt, "yuv420p");

      // Con logo ausente: debe fallar con watermark_logo_missing (sin fallback)
      const wmFail = await applyWatermarkToMp4({
        ffmpegPath,
        ffprobePath,
        inputPath: baseMp4,
        outputPath: path.join(dir, "should_not_exist.mp4"),
        logoPath: path.join(dir, "missing-logo.png"),
      });
      assert.equal(wmFail.ok, false);
      assert.equal(wmFail.errorCode, "watermark_logo_missing");
      assert.equal(fs.existsSync(path.join(dir, "should_not_exist.mp4")), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  );
});
