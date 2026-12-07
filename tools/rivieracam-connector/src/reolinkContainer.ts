import fs from "fs";

export type ReolinkCodec = "h264" | "hevc";

export type ReolinkContainerHeaderInfo = {
  codec: ReolinkCodec;
  codecTag: "H264" | "H265";
  firstEpochSec: number;
  lastEpochSec: number;
  fileSize: number;
};

export type ReolinkExtractedWindow = {
  codec: ReolinkCodec;
  esPath: string;
  /** ADTS AAC alineado a la ventana de video, si el bloque trae chunks 05wb. */
  aacPath?: string;
  frameCount: number;
  firstFrameEpochSec: number;
  lastFrameEpochSec: number;
  realFps: number;
  trimStartSec: number;
  demuxMs: number;
};

const TAG_KEYFRAME_PREFIX = Buffer.from("00dcH26", "ascii");
const MAX_FRAME_PAYLOAD = 12 * 1024 * 1024;
const PROBE_WINDOW_BYTES = 2 * 1024 * 1024;

function readSlice(fd: number, offset: number, length: number): Buffer {
  const safeLen = Math.max(0, length);
  if (safeLen === 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(safeLen);
  let total = 0;
  while (total < safeLen) {
    const n = fs.readSync(fd, buf, total, safeLen - total, offset + total);
    if (n <= 0) break;
    total += n;
  }
  return total === safeLen ? buf : buf.subarray(0, total);
}

function findFirstValidKeyframe(
  buf: Buffer
): { offset: number; codecTag: "H264" | "H265"; epochSec: number } | null {
  let pos = 0;
  while (pos < buf.length - 32) {
    const i = buf.indexOf(TAG_KEYFRAME_PREFIX, pos);
    if (i < 0 || i + 32 > buf.length) return null;
    const tag4 = buf.subarray(i + 4, i + 8).toString("ascii");
    if (tag4 !== "H264" && tag4 !== "H265") {
      pos = i + 4;
      continue;
    }
    const payloadLen = buf.readUInt32LE(i + 8);
    const extraLen = buf.readUInt32LE(i + 12);
    const epochSec = buf.readUInt32LE(i + 24);
    if (
      payloadLen > 0 &&
      payloadLen <= MAX_FRAME_PAYLOAD &&
      extraLen <= 4096 &&
      epochSec > 1_500_000_000 &&
      epochSec < 2_500_000_000
    ) {
      return { offset: i, codecTag: tag4, epochSec };
    }
    pos = i + 4;
  }
  return null;
}

function findLastValidKeyframe(
  buf: Buffer,
  codecTag: "H264" | "H265"
): { offset: number; epochSec: number } | null {
  const needle = Buffer.from(`00dc${codecTag}`, "ascii");
  let pos = buf.length - 32;
  while (pos >= 0) {
    const i = buf.lastIndexOf(needle, pos);
    if (i < 0) return null;
    if (i + 32 <= buf.length) {
      const payloadLen = buf.readUInt32LE(i + 8);
      const extraLen = buf.readUInt32LE(i + 12);
      const epochSec = buf.readUInt32LE(i + 24);
      if (
        payloadLen > 0 &&
        payloadLen <= MAX_FRAME_PAYLOAD &&
        extraLen <= 4096 &&
        epochSec > 1_500_000_000 &&
        epochSec < 2_500_000_000
      ) {
        return { offset: i, epochSec };
      }
    }
    pos = i - 1;
  }
  return null;
}

/**
 * Detecta rápidamente si un bloque descargado del NVR Reolink usa el contenedor
 * por chunks (00dcH264 / 01dcH264 / 00dcH265 / 01dcH265) leyendo solo los
 * primeros y últimos 2 MB del archivo.
 */
export function inspectReolinkContainer(
  filePath: string
): ReolinkContainerHeaderInfo | null {
  if (!fs.existsSync(filePath)) return null;
  const st = fs.statSync(filePath);
  if (!st.isFile() || st.size < 1024) return null;

  const fd = fs.openSync(filePath, "r");
  try {
    const headLen = Math.min(st.size, PROBE_WINDOW_BYTES);
    const head = readSlice(fd, 0, headLen);
    const first = findFirstValidKeyframe(head);
    if (!first) return null;

    const tailOff = Math.max(0, st.size - PROBE_WINDOW_BYTES);
    const tail =
      tailOff === 0 ? head : readSlice(fd, tailOff, st.size - tailOff);
    const last = findLastValidKeyframe(tail, first.codecTag);
    const lastEpochSec = last?.epochSec ?? first.epochSec;

    return {
      codec: first.codecTag === "H265" ? "hevc" : "h264",
      codecTag: first.codecTag,
      firstEpochSec: first.epochSec,
      lastEpochSec: Math.max(first.epochSec, lastEpochSec),
      fileSize: st.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Calcula delta en microsegundos entre dos contadores u32 de PTS con manejo de wrap.
 */
export function unwrappedPtsDeltaUs(prevPtsUs: number, curPtsUs: number): number {
  const diff = (curPtsUs - prevPtsUs) >>> 0;
  // Un salto real entre frames consecutivos es < 10 s; si supera 10 s es anomalía/retroceso.
  if (diff > 10_000_000) return 0;
  return diff;
}

/**
 * Infiere el offset de zona horaria del NVR (segundos UTC - local) redondeado a 30 min,
 * para poder mapear fechas locales (extract:pilot) cuando no se recibió epoch UTC explícito.
 */
export function inferDeviceOffsetSec(
  localEndMs: number,
  containerLastEpochSec: number
): number {
  const rawDiff = containerLastEpochSec - localEndMs / 1000;
  return Math.round(rawDiff / 1800) * 1800;
}

type ParsedFrame = {
  isKeyframe: boolean;
  epochSec: number;
  ptsUs: number;
  payload: Buffer;
  /** Offset absoluto en el bloque (para alinear audio 05wb). */
  fileOffset: number;
};

/**
 * Extrae frames ADTS AAC desde chunks Reolink `05wb` + meta fija `07020702`.
 * Si se pasan límites de offset de archivo, solo incluye paquetes en ese rango.
 */
export function extractAdtsAacFromReolinkBuffer(
  buf: Buffer,
  opts?: { absBaseOffset?: number; minAbsOffset?: number; maxAbsOffset?: number }
): Buffer {
  const absBase = opts?.absBaseOffset || 0;
  const minAbs = opts?.minAbsOffset ?? Number.NEGATIVE_INFINITY;
  const maxAbs = opts?.maxAbsOffset ?? Number.POSITIVE_INFINITY;
  const out = Buffer.allocUnsafe(Math.min(buf.length, 8 * 1024 * 1024));
  let outLen = 0;
  let pos = 0;
  const tag = Buffer.from("05wb", "ascii");
  while (pos < buf.length - 12) {
    const i = buf.indexOf(tag, pos);
    if (i < 0) break;
    const abs = absBase + i;
    if (abs < minAbs) {
      pos = i + 4;
      continue;
    }
    if (abs > maxAbs) break;
    // 05wb + 4 bytes meta (07020702) + ADTS
    const adtsStart = i + 8;
    if (adtsStart + 7 > buf.length) break;
    const b0 = buf[adtsStart];
    const b1 = buf[adtsStart + 1];
    if (b0 !== 0xff || (b1 & 0xf0) !== 0xf0) {
      pos = i + 4;
      continue;
    }
    const fl =
      ((buf[adtsStart + 3] & 0x03) << 11) |
      (buf[adtsStart + 4] << 3) |
      ((buf[adtsStart + 5] & 0xe0) >> 5);
    if (fl < 7 || fl > 4096 || adtsStart + fl > buf.length) {
      pos = i + 4;
      continue;
    }
    if (outLen + fl > out.length) break;
    buf.copy(out, outLen, adtsStart, adtsStart + fl);
    outLen += fl;
    pos = adtsStart + fl;
  }
  return out.subarray(0, outLen);
}

function parseFramesInBuffer(
  buf: Buffer,
  codecTag: "H264" | "H265",
  stopAfterEpochSec: number,
  absBaseOffset = 0
): ParsedFrame[] {
  const kfNeedle = Buffer.from(`00dc${codecTag}`, "ascii");
  const pfNeedle = Buffer.from(`01dc${codecTag}`, "ascii");
  const frames: ParsedFrame[] = [];
  let pos = 0;
  let curKfEpoch: number | null = null;
  let curKfPtsUs = 0;

  while (pos < buf.length - 24) {
    const i0 = buf.indexOf(kfNeedle, pos);
    const i1 = buf.indexOf(pfNeedle, pos);
    let i = -1;
    let isKeyframe = false;
    if (i0 >= 0 && (i1 < 0 || i0 <= i1)) {
      i = i0;
      isKeyframe = true;
    } else if (i1 >= 0) {
      i = i1;
      isKeyframe = false;
    } else {
      break;
    }
    if (i + 24 > buf.length) break;

    const payloadLen = buf.readUInt32LE(i + 8);
    const extraLen = buf.readUInt32LE(i + 12);
    const ptsUs = buf.readUInt32LE(i + 16);
    const payloadStart = i + 24 + extraLen;
    const payloadEnd = payloadStart + payloadLen;

    if (
      payloadLen === 0 ||
      payloadLen > MAX_FRAME_PAYLOAD ||
      extraLen > 4096 ||
      payloadEnd > buf.length
    ) {
      pos = i + 4;
      continue;
    }

    if (isKeyframe && i + 28 <= buf.length) {
      const ep = buf.readUInt32LE(i + 24);
      if (ep > 1_500_000_000 && ep < 2_500_000_000) {
        curKfEpoch = ep;
        curKfPtsUs = ptsUs;
      }
    }

    if (curKfEpoch != null) {
      const dUs = ((ptsUs - curKfPtsUs) >>> 0);
      const frameEpoch =
        dUs <= 30_000_000 ? curKfEpoch + dUs / 1_000_000 : curKfEpoch;
      frames.push({
        isKeyframe,
        epochSec: frameEpoch,
        ptsUs,
        payload: buf.subarray(payloadStart, payloadEnd),
        fileOffset: absBaseOffset + i,
      });
      if (frameEpoch > stopAfterEpochSec) {
        break;
      }
    }

    pos = payloadEnd;
  }

  return frames;
}

/**
 * Extrae una ventana exacta [targetStartEpochSec, targetEndEpochSec] desde un bloque
 * Reolink hacia un stream elemental limpio (H.264 o HEVC sin headers 00dc ni audio 05wb),
 * midiendo los FPS reales de la ventana directamente desde los timestamps embebidos.
 */
export function extractReolinkWindowToElementary(input: {
  blockPath: string;
  header: ReolinkContainerHeaderInfo;
  targetStartEpochSec: number;
  targetEndEpochSec: number;
  outEsPath: string;
  outAacPath?: string;
}): ReolinkExtractedWindow | null {
  const t0 = Date.now();
  const { blockPath, header, targetStartEpochSec, targetEndEpochSec, outEsPath } =
    input;
  const { fileSize, firstEpochSec, lastEpochSec, codecTag, codec } = header;
  const spanTotalSec = Math.max(1, lastEpochSec - firstEpochSec);
  const wantDurSec = Math.max(2, targetEndEpochSec - targetStartEpochSec);
  const baseMargin = codecTag === "H265" ? 16 * 1024 * 1024 : 4 * 1024 * 1024;
  const estBytesPerSec = fileSize / spanTotalSec;

  const frac = Math.max(
    0,
    Math.min(1, (targetStartEpochSec - firstEpochSec) / spanTotalSec)
  );
  let readStart = Math.max(0, Math.floor(fileSize * frac) - baseMargin);
  let readEnd = Math.min(
    fileSize,
    Math.ceil(readStart + estBytesPerSec * (wantDurSec + 25) + 2 * baseMargin)
  );

  const fd = fs.openSync(blockPath, "r");
  let frames: ParsedFrame[] = [];
  let lastBuf: Buffer = Buffer.alloc(0);
  let lastReadStart = readStart;
  try {
    // Ajuste adaptativo en caso de VBR fuerte: expandir hacia atrás/adelante si falta cobertura.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const buf = readSlice(fd, readStart, readEnd - readStart);
      lastBuf = buf;
      lastReadStart = readStart;
      frames = parseFramesInBuffer(buf, codecTag, targetEndEpochSec + 3, readStart);

      const firstKf = frames.find((f) => f.isKeyframe);
      const lastFrame = frames[frames.length - 1];

      let expanded = false;
      if (firstKf && firstKf.epochSec > targetStartEpochSec && readStart > 0) {
        const missingBackSec = firstKf.epochSec - targetStartEpochSec;
        const stepBack = Math.max(
          baseMargin,
          Math.ceil(missingBackSec * estBytesPerSec * 1.5)
        );
        readStart = Math.max(0, readStart - stepBack);
        expanded = true;
      }
      if (
        (!lastFrame || lastFrame.epochSec < targetEndEpochSec + 0.5) &&
        readEnd < fileSize
      ) {
        const missingFwdSec = lastFrame
          ? Math.max(10, targetEndEpochSec + 2 - lastFrame.epochSec)
          : wantDurSec + 20;
        const stepFwd = Math.max(
          baseMargin,
          Math.ceil(missingFwdSec * estBytesPerSec * 1.5)
        );
        readEnd = Math.min(fileSize, readEnd + stepFwd);
        expanded = true;
      }
      if (!expanded) break;
    }
  } finally {
    fs.closeSync(fd);
  }

  if (frames.length < 2) return null;

  // Elegir el último keyframe <= targetStartEpochSec (pre-roll limpio para -ss exacto).
  let startIdx = -1;
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i].isKeyframe && frames[i].epochSec <= targetStartEpochSec + 0.05) {
      startIdx = i;
    }
  }
  if (startIdx < 0) {
    // Si la ventana arranca justo antes del primer keyframe disponible, usar el primero.
    startIdx = frames.findIndex((f) => f.isKeyframe);
    if (startIdx < 0) return null;
  }

  const selected: ParsedFrame[] = [];
  for (let i = startIdx; i < frames.length; i += 1) {
    const f = frames[i];
    if (f.epochSec > targetEndEpochSec + 0.35 && selected.length >= 2) {
      break;
    }
    selected.push(f);
  }
  if (selected.length < 2) return null;

  const firstFrameEpochSec = selected[0].epochSec;
  const lastFrameEpochSec = selected[selected.length - 1].epochSec;

  // Medir duración real exacta acumulando deltas PTS (con wrap u32), contrastada con epoch.
  let ptsAccumUs = 0;
  for (let i = 1; i < selected.length; i += 1) {
    ptsAccumUs += unwrappedPtsDeltaUs(selected[i - 1].ptsUs, selected[i].ptsUs);
  }
  const ptsSpanSec = ptsAccumUs / 1_000_000;
  const epochSpanSec = Math.max(0, lastFrameEpochSec - firstFrameEpochSec);
  const effectiveSpanSec =
    ptsSpanSec > 0.25 &&
    (epochSpanSec <= 0.25 ||
      Math.abs(ptsSpanSec - epochSpanSec) <= Math.max(2, epochSpanSec * 0.2))
      ? ptsSpanSec
      : epochSpanSec;

  if (effectiveSpanSec <= 0.1) return null;
  const rawFps = (selected.length - 1) / effectiveSpanSec;
  const realFps = Math.max(1, Math.min(60, Number(rawFps.toFixed(4))));
  const trimStartSec = Math.max(0, Number((targetStartEpochSec - firstFrameEpochSec).toFixed(3)));

  const outFd = fs.openSync(outEsPath, "w");
  try {
    for (const fr of selected) {
      fs.writeSync(outFd, fr.payload);
    }
  } finally {
    fs.closeSync(outFd);
  }

  let aacPath: string | undefined;
  if (input.outAacPath) {
    const minOff = Math.max(0, selected[0].fileOffset - 64 * 1024);
    const maxOff =
      selected[selected.length - 1].fileOffset + 256 * 1024;
    const aac = extractAdtsAacFromReolinkBuffer(lastBuf, {
      absBaseOffset: lastReadStart,
      minAbsOffset: minOff,
      maxAbsOffset: maxOff,
    });
    if (aac.length >= 64) {
      fs.writeFileSync(input.outAacPath, aac);
      aacPath = input.outAacPath;
    }
  }

  return {
    codec,
    esPath: outEsPath,
    aacPath,
    frameCount: selected.length,
    firstFrameEpochSec,
    lastFrameEpochSec,
    realFps,
    trimStartSec,
    demuxMs: Date.now() - t0,
  };
}
