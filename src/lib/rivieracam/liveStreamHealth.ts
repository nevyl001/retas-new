/** Healthcheck y URLs de reproducción go2rtc (Replay Studio / RivieraCamLive). */

export type Go2rtcStreamHealthStatus =
  | "ready"
  | "waiting_signal"
  | "missing"
  | "unreachable";

export type Go2rtcStreamHealth = {
  status: Go2rtcStreamHealthStatus;
  src: string | null;
  producerCount: number;
  /** Texto corto para badge de diagnóstico admin. */
  diagnostic: string;
  httpStatus: number | null;
};

export type Go2rtcPlayUrls = {
  origin: string;
  src: string;
  hlsUrl: string;
  mp4Url: string;
  streamsUrl: string;
};

const BACKOFF_MS = [3_000, 6_000, 12_000, 20_000] as const;
export const LIVE_SOFT_RECOVERY_MS = 15_000;
export const LIVE_PREFLIGHT_TIMEOUT_MS = 4_000;

export function nextLiveBackoffMs(attempt: number): number {
  const idx = Math.max(0, Math.min(attempt, BACKOFF_MS.length - 1));
  return BACKOFF_MS[idx];
}

/** Extrae `src` de una URL go2rtc `/api/stream.m3u8?src=…`. */
export function extractGo2rtcStreamSrc(url: string): string | null {
  const raw = String(url || "").trim();
  if (!raw) return null;
  try {
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(raw);
    const parsed = new URL(raw, "https://live-padelito.rivieraopen.com");
    const src = parsed.searchParams.get("src");
    if (src && src.trim()) return src.trim();
    if (!absolute && /[?&]src=([^&]+)/i.test(raw)) {
      const m = raw.match(/[?&]src=([^&]+)/i);
      return m ? decodeURIComponent(m[1]) : null;
    }
    return null;
  } catch {
    const m = raw.match(/[?&]src=([^&]+)/i);
    return m ? decodeURIComponent(m[1]) : null;
  }
}

export function isGo2rtcHlsUrl(url: string): boolean {
  const raw = String(url || "").trim();
  return /\/api\/stream\.m3u8(\?|#|$)/i.test(raw);
}

/** Deriva endpoints de salud / MP4 / HLS a partir del manifiesto HLS go2rtc. */
export function deriveGo2rtcPlayUrls(hlsUrl: string): Go2rtcPlayUrls | null {
  const raw = String(hlsUrl || "").trim();
  if (!isGo2rtcHlsUrl(raw)) return null;
  const src = extractGo2rtcStreamSrc(raw);
  if (!src) return null;
  try {
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(raw);
    const parsed = new URL(raw, "https://live-padelito.rivieraopen.com");
    const origin = parsed.origin;
    const q = `src=${encodeURIComponent(src)}`;
    const hlsPath = `/api/stream.m3u8?${q}`;
    const mp4Path = `/api/stream.mp4?${q}`;
    const streamsPath = `/api/streams?${q}`;
    if (absolute) {
      return {
        origin,
        src,
        hlsUrl: `${origin}${hlsPath}`,
        mp4Url: `${origin}${mp4Path}`,
        streamsUrl: `${origin}${streamsPath}`,
      };
    }
    return {
      origin,
      src,
      hlsUrl: hlsPath,
      mp4Url: mp4Path,
      streamsUrl: streamsPath,
    };
  } catch {
    return null;
  }
}

type ProducerLike = {
  medias?: unknown;
  bytes_recv?: unknown;
  receivers?: Array<{ packets?: unknown; bytes?: unknown }> | null;
};

function countActiveProducers(producers: unknown): number {
  if (!Array.isArray(producers)) return 0;
  return producers.filter((p) => {
    if (!p || typeof p !== "object") return false;
    const prod = p as ProducerLike;
    const medias = Array.isArray(prod.medias) ? prod.medias : [];
    const hasVideo = medias.some(
      (m) => typeof m === "string" && /video/i.test(m)
    );
    if (hasVideo) return true;
    const bytes = Number(prod.bytes_recv);
    if (Number.isFinite(bytes) && bytes > 0) return true;
    const receivers = Array.isArray(prod.receivers) ? prod.receivers : [];
    return receivers.some((r) => {
      const packets = Number(r?.packets);
      const rBytes = Number(r?.bytes);
      return (
        (Number.isFinite(packets) && packets > 0) ||
        (Number.isFinite(rBytes) && rBytes > 0)
      );
    });
  }).length;
}

/**
 * Interpreta la respuesta JSON de go2rtc `/api/streams` (mapa) o
 * `/api/streams?src=` (objeto con producers).
 */
export function parseGo2rtcStreamHealth(
  body: unknown,
  src: string,
  httpStatus: number | null = 200
): Go2rtcStreamHealth {
  if (httpStatus === 404) {
    return {
      status: "missing",
      src,
      producerCount: 0,
      diagnostic: "Estado: Stream no encontrado (404)",
      httpStatus: 404,
    };
  }

  if (!body || typeof body !== "object") {
    return {
      status: "unreachable",
      src,
      producerCount: 0,
      diagnostic: "Estado: Respuesta de salud inválida",
      httpStatus,
    };
  }

  const record = body as Record<string, unknown>;
  let producers: unknown = null;

  if (Array.isArray(record.producers) || "producers" in record) {
    producers = record.producers;
  } else if (src in record) {
    const entry = record[src];
    if (entry && typeof entry === "object") {
      producers = (entry as Record<string, unknown>).producers;
    } else {
      return {
        status: "missing",
        src,
        producerCount: 0,
        diagnostic: "Estado: Stream no encontrado (404)",
        httpStatus,
      };
    }
  } else {
    // Mapa de streams sin la clave pedida
    const keys = Object.keys(record);
    const looksLikeMap = keys.some((k) => {
      const v = record[k];
      return v && typeof v === "object" && "producers" in (v as object);
    });
    if (looksLikeMap) {
      return {
        status: "missing",
        src,
        producerCount: 0,
        diagnostic: "Estado: Stream no encontrado (404)",
        httpStatus,
      };
    }
    return {
      status: "unreachable",
      src,
      producerCount: 0,
      diagnostic: "Estado: Respuesta de salud inválida",
      httpStatus,
    };
  }

  const producerCount = Array.isArray(producers) ? producers.length : 0;
  const active = countActiveProducers(producers);

  if (producerCount === 0 || active === 0) {
    return {
      status: "waiting_signal",
      src,
      producerCount,
      diagnostic: "Estado: Sin señal RTSP de cámara",
      httpStatus,
    };
  }

  return {
    status: "ready",
    src,
    producerCount: active,
    diagnostic: "Estado: Señal activa",
    httpStatus,
  };
}

export async function checkGo2rtcStreamHealth(
  hlsUrl: string,
  options?: {
    timeoutMs?: number;
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
  }
): Promise<Go2rtcStreamHealth> {
  const derived = deriveGo2rtcPlayUrls(hlsUrl);
  if (!derived) {
    return {
      status: "ready",
      src: null,
      producerCount: 0,
      diagnostic: "Estado: Origen no-go2rtc (sin preflight)",
      httpStatus: null,
    };
  }

  const timeoutMs = options?.timeoutMs ?? LIVE_PREFLIGHT_TIMEOUT_MS;
  const fetchFn = options?.fetchFn ?? fetch;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(derived.streamsUrl, {
      method: "GET",
      signal: controller.signal,
      credentials: "omit",
      cache: "no-store",
    });

    if (res.status === 404) {
      return parseGo2rtcStreamHealth(null, derived.src, 404);
    }

    if (!res.ok) {
      return {
        status: "unreachable",
        src: derived.src,
        producerCount: 0,
        diagnostic: `Estado: Healthcheck HTTP ${res.status}`,
        httpStatus: res.status,
      };
    }

    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      return {
        status: "unreachable",
        src: derived.src,
        producerCount: 0,
        diagnostic: "Estado: Healthcheck sin JSON",
        httpStatus: res.status,
      };
    }

    return parseGo2rtcStreamHealth(json, derived.src, res.status);
  } catch {
    return {
      status: "unreachable",
      src: derived.src,
      producerCount: 0,
      diagnostic: "Estado: Túnel / healthcheck sin respuesta",
      httpStatus: null,
    };
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

/** ¿El error fatal de hls.js es un 404 / manifiesto ausente? */
export function isFatalHlsManifestMissing(data: {
  fatal?: boolean;
  details?: string;
  response?: { code?: number } | null;
}): boolean {
  if (!data?.fatal) return false;
  const code = data.response?.code;
  if (code === 404) return true;
  const details = String(data.details || "");
  return (
    details === "manifestLoadError" && (code === 404 || code == null)
  );
}

/**
 * Motor primario MP4/MSE: Chrome/Edge/Firefox/Android con MSE.
 * Safari/iOS nativo se salta (usa HLS nativo).
 */
export function shouldPreferMp4Primary(video: HTMLVideoElement, hlsSupported: boolean): boolean {
  if (!hlsSupported) return false;
  // Si el engine nativo HLS es el único camino, no forzar MP4.
  const native =
    video.canPlayType("application/vnd.apple.mpegurl") !== "" && !hlsSupported;
  if (native) return false;
  return video.canPlayType("video/mp4") !== "";
}
