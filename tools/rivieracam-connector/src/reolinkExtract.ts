import fs from "fs";
import path from "path";
import { makeBrowserMp4, probeFile, type ProbeInfo } from "./ffmpeg";
import { blocksCacheDir, ensureDirs, tempDir } from "./paths";
import { runCmd } from "./runCmd";

export type ExtractMode = "auto_range" | "auto_block_trim" | "failed";

export type ExtractResult = {
  ok: boolean;
  mode: ExtractMode;
  clipPath?: string;
  probe?: ProbeInfo | null;
  error?: string;
  /** Cuando la automática falla: export manual en Reolink Client es referencia, no integración. */
  manualReferenceRequired?: boolean;
  detail?: string;
};

export type VodFile = {
  name: string;
  start?: string;
  end?: string;
  size?: number;
};

function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(t.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function isRangeMagicError(stderr: string, stdout: string): boolean {
  const blob = `${stderr}\n${stdout}`.toLowerCase();
  return (
    blob.includes("unknown bc media packet magic") ||
    blob.includes("packet magic") ||
    /\b400\b/.test(blob)
  );
}

export async function vodSearch(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
}): Promise<{ ok: boolean; files: VodFile[]; raw?: string; error?: string }> {
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "--output",
      "json",
      "vod",
      "search",
      "--from",
      input.fromLocal,
      "--to",
      input.toLocal,
      "--limit",
      "0",
    ],
    { timeoutMs: 120_000 }
  );
  const parsed = parseJsonLoose(res.stdout) as {
    ok?: boolean;
    data?: { files?: VodFile[]; recordings?: VodFile[] };
    error?: string;
  } | null;
  if (res.code !== 0 && !parsed) {
    return { ok: false, files: [], error: res.stderr || "vod_search_failed", raw: res.stdout };
  }
  const files =
    parsed?.data?.files ||
    parsed?.data?.recordings ||
    (Array.isArray((parsed as { data?: unknown })?.data)
      ? ((parsed as { data: VodFile[] }).data as VodFile[])
      : []) ||
    [];
  return { ok: true, files, raw: res.stdout };
}

async function downloadByRange(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
}): Promise<{ ok: boolean; error?: string; magic?: boolean }> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "vod",
      "download",
      "--from",
      input.fromLocal,
      "--to",
      input.toLocal,
      "-o",
      input.outPath,
    ],
    { timeoutMs: 600_000 }
  );
  if (res.code === 0 && fs.existsSync(input.outPath) && fs.statSync(input.outPath).size > 0) {
    return { ok: true };
  }
  const magic = isRangeMagicError(res.stderr, res.stdout);
  return {
    ok: false,
    magic,
    error: (res.stderr || res.stdout || "range_download_failed").slice(0, 500),
  };
}

async function downloadByName(input: {
  reolinkCli: string;
  alias: string;
  channel: number;
  name: string;
  outPath: string;
}): Promise<{ ok: boolean; error?: string }> {
  fs.mkdirSync(path.dirname(input.outPath), { recursive: true });
  const res = await runCmd(
    input.reolinkCli,
    [
      "-c",
      input.alias,
      "--channel",
      String(input.channel),
      "vod",
      "download",
      input.name,
      "-o",
      input.outPath,
    ],
    { timeoutMs: 900_000 }
  );
  if (res.code === 0 && fs.existsSync(input.outPath) && fs.statSync(input.outPath).size > 0) {
    return { ok: true };
  }
  return { ok: false, error: (res.stderr || res.stdout || "name_download_failed").slice(0, 500) };
}

function parseLocalDateTime(local: string): Date | null {
  // Device-local without offset: treat as wall clock; Date parses as local machine TZ.
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? d : null;
}

function blockCacheKey(alias: string, channel: number, name: string): string {
  const safe = name.replace(/[^\w.-]+/g, "_");
  return `${alias}_ch${channel}_${safe}`;
}

/**
 * Extrae un clip navegable. Intenta corte en dispositivo; si falla (magic),
 * descarga el bloque completo una vez, lo cachea y recorta con ffmpeg.
 */
export async function extractClip(input: {
  reolinkCli: string;
  ffmpegPath: string;
  ffprobePath: string;
  alias: string;
  channel: number;
  fromLocal: string;
  toLocal: string;
  outPath: string;
}): Promise<ExtractResult> {
  ensureDirs();
  const work = path.join(tempDir(), `extract-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });

  try {
    const rangeOut = path.join(work, "range.bin");
    const range = await downloadByRange({
      reolinkCli: input.reolinkCli,
      alias: input.alias,
      channel: input.channel,
      fromLocal: input.fromLocal,
      toLocal: input.toLocal,
      outPath: rangeOut,
    });

    if (range.ok) {
      const mp4 = await makeBrowserMp4({
        ffmpegPath: input.ffmpegPath,
        ffprobePath: input.ffprobePath,
        inputPath: rangeOut,
        outputPath: input.outPath,
      });
      if (mp4.ok) {
        return { ok: true, mode: "auto_range", clipPath: input.outPath, probe: mp4.probe };
      }
      // Si el rango bajó pero no remuxeó, seguimos al fallback de bloque.
    } else if (!range.magic) {
      return {
        ok: false,
        mode: "failed",
        error: range.error || "range_download_failed",
        manualReferenceRequired: true,
        detail: "auto_range_failed_non_magic",
      };
    }

    const search = await vodSearch({
      reolinkCli: input.reolinkCli,
      alias: input.alias,
      channel: input.channel,
      fromLocal: input.fromLocal,
      toLocal: input.toLocal,
    });
    if (!search.ok || search.files.length === 0) {
      return {
        ok: false,
        mode: "failed",
        error: search.error || "no_recordings_in_window",
        manualReferenceRequired: true,
        detail: range.error,
      };
    }

    const file = search.files[0];
    if (!file?.name) {
      return {
        ok: false,
        mode: "failed",
        error: "recording_name_missing",
        manualReferenceRequired: true,
      };
    }

    const cacheKey = blockCacheKey(input.alias, input.channel, file.name);
    const cached = path.join(blocksCacheDir(), cacheKey);
    if (!fs.existsSync(cached) || fs.statSync(cached).size === 0) {
      const dl = await downloadByName({
        reolinkCli: input.reolinkCli,
        alias: input.alias,
        channel: input.channel,
        name: file.name,
        outPath: cached,
      });
      if (!dl.ok) {
        return {
          ok: false,
          mode: "failed",
          error: dl.error || "block_download_failed",
          manualReferenceRequired: true,
          detail: "download_by_name_failed",
        };
      }
    }

    const blockStart = file.start ? parseLocalDateTime(file.start) : null;
    const windowStart = parseLocalDateTime(input.fromLocal);
    const windowEnd = parseLocalDateTime(input.toLocal);
    let startOffsetSec = 0;
    let durationSec: number | undefined;
    if (blockStart && windowStart && windowEnd) {
      startOffsetSec = Math.max(
        0,
        (windowStart.getTime() - blockStart.getTime()) / 1000
      );
      durationSec = Math.max(1, (windowEnd.getTime() - windowStart.getTime()) / 1000);
    }

    const blockProbe = await probeFile(input.ffprobePath, cached);
    if (!blockProbe) {
      return {
        ok: false,
        mode: "failed",
        error: "block_probe_failed",
        manualReferenceRequired: true,
        detail: "downloaded_file_not_valid_media",
      };
    }

    const mp4 = await makeBrowserMp4({
      ffmpegPath: input.ffmpegPath,
      ffprobePath: input.ffprobePath,
      inputPath: cached,
      outputPath: input.outPath,
      startOffsetSec,
      durationSec,
    });
    if (!mp4.ok) {
      return {
        ok: false,
        mode: "failed",
        error: mp4.error || "trim_failed",
        manualReferenceRequired: true,
        probe: mp4.probe,
      };
    }
    return {
      ok: true,
      mode: "auto_block_trim",
      clipPath: input.outPath,
      probe: mp4.probe,
    };
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
