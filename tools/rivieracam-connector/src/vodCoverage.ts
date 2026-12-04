/**
 * Búsqueda VOD del día civil → tramos recorded/gap para la barra 07–23.
 */
import {
  consolidateCoverageSegments,
  vodSearch,
  type VodFile,
} from "./reolinkExtract";
import type { ConnectorConfig } from "./config";

const DAY_START_MIN = 7 * 60;
const DAY_END_MIN = 23 * 60;
const REFRESH_MS = 3 * 60 * 1000;

type CoverageCache = {
  date: string;
  alias: string;
  channel: number;
  fetchedAt: number;
  segments: Array<{ startMin: number; endMin: number; kind: "recorded" | "gap" }>;
  fileCount: number;
};

let cache: CoverageCache | null = null;
let inflight: Promise<CoverageCache | null> | null = null;

function civilDateInTz(timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date());
}

export async function refreshVodCoverage(
  cfg: ConnectorConfig,
  opts?: { timeZone?: string; force?: boolean }
): Promise<CoverageCache | null> {
  const timeZone = opts?.timeZone || "America/Mexico_City";
  const date = civilDateInTz(timeZone);
  const alias = cfg.recorderAlias;
  const channel = cfg.liveChannel ?? cfg.channelAllowlist[0] ?? 0;
  const now = Date.now();
  if (
    !opts?.force &&
    cache &&
    cache.date === date &&
    cache.alias === alias &&
    cache.channel === channel &&
    now - cache.fetchedAt < REFRESH_MS
  ) {
    return cache;
  }
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const fromLocal = `${date}T07:00:00`;
      const toLocal = `${date}T23:00:00`;
      const search = await vodSearch({
        reolinkCli: cfg.reolinkCliPath,
        alias,
        channel,
        fromLocal,
        toLocal,
        stream: "sub",
      });
      const files: VodFile[] = search.ok ? search.files : [];
      const segments = consolidateCoverageSegments(
        files,
        DAY_START_MIN,
        DAY_END_MIN
      );
      cache = {
        date,
        alias,
        channel,
        fetchedAt: Date.now(),
        segments,
        fileCount: files.length,
      };
      return cache;
    } catch {
      return cache;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export function getCachedVodCoverage(): CoverageCache | null {
  return cache;
}
