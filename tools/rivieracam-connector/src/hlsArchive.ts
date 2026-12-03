/**
 * Ventana local de segmentos HLS para clips recientes.
 * El playlist en vivo sigue corto (baja latencia); aquí se archivan
 * copias con reloj de pared hasta RIVIERACAM_HLS_WINDOW_SEC / MB.
 */
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { connectorHome } from "./paths";
import { hlsDir } from "./hlsServer";
import { probeFile } from "./ffmpeg";

export type ArchivedSegment = {
  seq: number;
  file: string;
  /** Inicio del segmento en UTC (ms), estimado al cerrarse el .ts */
  startMs: number;
  durationSec: number;
  discontinuityAfterPrev: boolean;
  size: number;
};

export type ArchiveWindow = {
  earliestUtc: string | null;
  latestUtc: string | null;
  windowSec: number;
  segmentCount: number;
  gapCount: number;
  maxMb: number;
};

export type HlsExtractResult = {
  ok: boolean;
  clipPath?: string;
  probe?: { durationSec?: number } | null;
  error?: string;
  coverage?: "full" | "partial" | "none";
  gaps?: Array<{ fromUtc: string; toUtc: string }>;
  detail?: string;
};

const DEFAULT_WINDOW_SEC = Number(process.env.RIVIERACAM_HLS_WINDOW_SEC || 600);
const DEFAULT_MAX_MB = Number(process.env.RIVIERACAM_HLS_WINDOW_MB || 400);
const SEG_DURATION_FALLBACK = 2;

let segments: ArchivedSegment[] = [];
let watchTimer: NodeJS.Timeout | null = null;
let lastSeenLiveFiles = new Set<string>();
let lastSeq = -1;
const pinnedJobs = new Map<string, { startMs: number; endMs: number }>();

function archiveDir(): string {
  const d = path.join(connectorHome(), "hls-archive");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function indexPath(): string {
  return path.join(archiveDir(), "index.json");
}

function loadIndex(): void {
  try {
    const raw = fs.readFileSync(indexPath(), "utf8");
    const data = JSON.parse(raw) as { segments?: ArchivedSegment[]; lastSeq?: number };
    segments = Array.isArray(data.segments) ? data.segments : [];
    lastSeq = typeof data.lastSeq === "number" ? data.lastSeq : -1;
  } catch {
    segments = [];
    lastSeq = -1;
  }
}

function saveIndex(): void {
  fs.writeFileSync(
    indexPath(),
    JSON.stringify({ lastSeq, segments }, null, 0),
    "utf8"
  );
}

function parseSeq(name: string): number | null {
  const m = /^seg(\d+)\.ts$/i.exec(name);
  if (!m) return null;
  return Number(m[1]);
}

function windowSec(): number {
  const n = Number(process.env.RIVIERACAM_HLS_WINDOW_SEC || DEFAULT_WINDOW_SEC);
  return Math.max(60, Math.min(3600, Number.isFinite(n) ? n : DEFAULT_WINDOW_SEC));
}

function maxBytes(): number {
  const mb = Number(process.env.RIVIERACAM_HLS_WINDOW_MB || DEFAULT_MAX_MB);
  return Math.max(50, Math.min(2000, Number.isFinite(mb) ? mb : DEFAULT_MAX_MB)) * 1024 * 1024;
}

function isPinned(seg: ArchivedSegment): boolean {
  for (const pin of pinnedJobs.values()) {
    const segEnd = seg.startMs + seg.durationSec * 1000;
    if (segEnd >= pin.startMs && seg.startMs <= pin.endMs) return true;
  }
  return false;
}

function prune(): void {
  const winMs = windowSec() * 1000;
  const cutoff = Date.now() - winMs;
  const kept: ArchivedSegment[] = [];
  let total = 0;
  // newest first for size budget
  const ordered = [...segments].sort((a, b) => b.startMs - a.startMs);
  for (const seg of ordered) {
    const tooOld = seg.startMs + seg.durationSec * 1000 < cutoff;
    if (tooOld && !isPinned(seg)) {
      try {
        fs.rmSync(path.join(archiveDir(), seg.file), { force: true });
      } catch {
        /* ignore */
      }
      continue;
    }
    if (total + seg.size > maxBytes() && !isPinned(seg) && kept.length > 0) {
      try {
        fs.rmSync(path.join(archiveDir(), seg.file), { force: true });
      } catch {
        /* ignore */
      }
      continue;
    }
    kept.push(seg);
    total += seg.size;
  }
  segments = kept.sort((a, b) => a.startMs - b.startMs);
  saveIndex();
}

function ingestLiveSegment(liveName: string): void {
  const seq = parseSeq(liveName);
  if (seq == null) return;
  const livePath = path.join(hlsDir(), liveName);
  if (!fs.existsSync(livePath)) return;
  let st: fs.Stats;
  try {
    st = fs.statSync(livePath);
  } catch {
    return;
  }
  if (!st.isFile() || st.size < 1000) return;

  // Evitar re-ingestar el mismo seq reciente
  if (segments.some((s) => s.seq === seq && Math.abs(s.startMs - (Date.now() - 2000)) < 60_000)) {
    return;
  }

  const durationSec = SEG_DURATION_FALLBACK;
  const closedAt = Date.now();
  const startMs = closedAt - durationSec * 1000;
  const discontinuityAfterPrev =
    lastSeq >= 0 && seq !== lastSeq + 1 && seq !== 0;

  const archName = `a${String(seq).padStart(6, "0")}_${startMs}.ts`;
  const dest = path.join(archiveDir(), archName);
  try {
    fs.copyFileSync(livePath, dest);
  } catch {
    return;
  }
  const size = fs.statSync(dest).size;
  segments.push({
    seq,
    file: archName,
    startMs,
    durationSec,
    discontinuityAfterPrev,
    size,
  });
  lastSeq = seq;
  prune();
}

export function startHlsArchiveWatcher(): void {
  loadIndex();
  archiveDir();
  if (watchTimer) return;
  watchTimer = setInterval(() => {
    try {
      const live = hlsDir();
      if (!fs.existsSync(live)) return;
      const names = fs
        .readdirSync(live)
        .filter((n) => /^seg\d+\.ts$/i.test(n))
        .sort();
      const current = new Set(names);
      for (const n of names) {
        if (!lastSeenLiveFiles.has(n)) {
          // Nuevo o recreado: esperar un tick a que ffmpeg cierre el archivo
          setTimeout(() => ingestLiveSegment(n), 400);
        }
      }
      lastSeenLiveFiles = current;
    } catch {
      /* ignore */
    }
  }, 700);
}

export function stopHlsArchiveWatcher(): void {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = null;
}

export function pinArchiveRange(
  jobId: string,
  startMs: number,
  endMs: number
): void {
  pinnedJobs.set(jobId, { startMs, endMs });
}

export function unpinArchive(jobId: string): void {
  pinnedJobs.delete(jobId);
}

export function getArchiveWindow(): ArchiveWindow {
  if (!segments.length) loadIndex();
  const segs = segments;
  let gapCount = 0;
  for (const s of segs) if (s.discontinuityAfterPrev) gapCount += 1;
  // Also count time holes
  for (let i = 1; i < segs.length; i++) {
    const prevEnd = segs[i - 1].startMs + segs[i - 1].durationSec * 1000;
    if (segs[i].startMs - prevEnd > segs[i].durationSec * 1500) gapCount += 1;
  }
  return {
    earliestUtc: segs.length ? new Date(segs[0].startMs).toISOString() : null,
    latestUtc: segs.length
      ? new Date(
          segs[segs.length - 1].startMs +
            segs[segs.length - 1].durationSec * 1000
        ).toISOString()
      : null,
    windowSec: windowSec(),
    segmentCount: segs.length,
    gapCount,
    maxMb: Math.round(maxBytes() / (1024 * 1024)),
  };
}

export function findGapsInRange(
  startMs: number,
  endMs: number
): Array<{ fromUtc: string; toUtc: string }> {
  loadIndex();
  const segs = segments.filter((s) => {
    const sEnd = s.startMs + s.durationSec * 1000;
    return sEnd > startMs && s.startMs < endMs;
  });
  const gaps: Array<{ fromUtc: string; toUtc: string }> = [];
  if (!segs.length) {
    gaps.push({
      fromUtc: new Date(startMs).toISOString(),
      toUtc: new Date(endMs).toISOString(),
    });
    return gaps;
  }
  if (segs[0].startMs > startMs + 500) {
    gaps.push({
      fromUtc: new Date(startMs).toISOString(),
      toUtc: new Date(segs[0].startMs).toISOString(),
    });
  }
  for (let i = 1; i < segs.length; i++) {
    const prevEnd = segs[i - 1].startMs + segs[i - 1].durationSec * 1000;
    if (
      segs[i].discontinuityAfterPrev ||
      segs[i].startMs - prevEnd > segs[i].durationSec * 1500
    ) {
      gaps.push({
        fromUtc: new Date(prevEnd).toISOString(),
        toUtc: new Date(segs[i].startMs).toISOString(),
      });
    }
  }
  const last = segs[segs.length - 1];
  const lastEnd = last.startMs + last.durationSec * 1000;
  if (lastEnd < endMs - 500) {
    gaps.push({
      fromUtc: new Date(lastEnd).toISOString(),
      toUtc: new Date(endMs).toISOString(),
    });
  }
  return gaps;
}

export function archiveCoversRange(startMs: number, endMs: number): boolean {
  loadIndex();
  const win = getArchiveWindow();
  if (!win.earliestUtc || !win.latestUtc) return false;
  const a = Date.parse(win.earliestUtc);
  const b = Date.parse(win.latestUtc);
  return startMs >= a - 500 && endMs <= b + 500;
}

/**
 * Concatena segmentos archivados que cubren [startMs, endMs] → MP4 H.264.
 */
export async function extractClipFromArchive(input: {
  ffmpegPath: string;
  ffprobePath: string;
  startMs: number;
  endMs: number;
  outPath: string;
  jobId?: string;
}): Promise<HlsExtractResult> {
  const { startMs, endMs, outPath, ffmpegPath, ffprobePath, jobId } = input;
  if (endMs <= startMs + 1000) {
    return { ok: false, error: "invalid_range", coverage: "none" };
  }
  // El caller debe pinArchiveRange / unpinArchive alrededor de extract+upload.
  void jobId;
  loadIndex();
  try {
    if (!archiveCoversRange(startMs, endMs)) {
      return {
        ok: false,
        error: "outside_hls_window",
        coverage: "none",
        detail: JSON.stringify(getArchiveWindow()),
      };
    }
    const gaps = findGapsInRange(startMs, endMs);
    const segs = segments.filter((s) => {
      const sEnd = s.startMs + s.durationSec * 1000;
      return sEnd > startMs && s.startMs < endMs;
    });
    if (segs.length < 1) {
      return { ok: false, error: "no_segments", coverage: "none", gaps };
    }

    const listPath = path.join(archiveDir(), `concat-${Date.now()}.txt`);
    const lines = segs.map(
      (s) => `file '${path.join(archiveDir(), s.file).replace(/'/g, "'\\''")}'`
    );
    fs.writeFileSync(listPath, lines.join("\n"), "utf8");

    const firstStart = segs[0].startMs;
    const ss = Math.max(0, (startMs - firstStart) / 1000);
    const wantDur = (endMs - startMs) / 1000;

    await new Promise<void>((resolve, reject) => {
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listPath,
        "-ss",
        ss.toFixed(3),
        "-t",
        wantDur.toFixed(3),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-an",
        "-movflags",
        "+faststart",
        "-y",
        outPath,
      ];
      const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr?.on("data", (b: Buffer) => {
        err += b.toString("utf8");
      });
      child.on("exit", (code) => {
        try {
          fs.rmSync(listPath, { force: true });
        } catch {
          /* ignore */
        }
        if (code === 0) resolve();
        else reject(new Error(err.slice(0, 400) || `ffmpeg_exit_${code}`));
      });
    });

    const probe = await probeFile(ffprobePath, outPath);
    return {
      ok: true,
      clipPath: outPath,
      probe,
      coverage: gaps.length ? "partial" : "full",
      gaps: gaps.length ? gaps : undefined,
    };
  } catch (e) {
    return {
      ok: false,
      error: "hls_extract_failed",
      detail: e instanceof Error ? e.message : String(e),
      coverage: "partial",
    };
  }
}
