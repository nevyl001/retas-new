/**
 * Fuente de catálogo Riviera Cam.
 * Producción: asignaciones publicadas vía API (sesión requerida).
 * Desarrollo: demo solo si el API no entrega clubes.
 */
import { enrichRivieraCamClubs } from "./clubVisuals";
import { normalizePlayerCatalogClubs } from "./playerCatalogNormalize";
import {
  MAX_CLIP_SEC,
  clampUiMaxClipSec,
} from "./clipPolicy";
import type {
  CoverageSegment,
  RivieraCamCatalogResult,
  RivieraCamClub,
} from "./types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "./types";

const PENDING_DAY: CoverageSegment[] = [
  {
    startMin: RIVIERACAM_TIMELINE_START_MIN,
    endMin: RIVIERACAM_TIMELINE_END_MIN,
    kind: "pending",
  },
];

function mapApiClubs(raw: unknown): RivieraCamClub[] {
  return normalizePlayerCatalogClubs(raw);
}

type CatalogApiPayload = {
  ok?: boolean;
  clubs?: unknown;
  associationGap?: string | null;
  error?: string;
};

async function fetchPublishedCatalog(): Promise<{
  ok: boolean;
  clubs: RivieraCamClub[];
  associationGap: string | null;
  errorMessage: string | null;
  httpStatus: number;
}> {
  try {
    const res = await fetch("/api/rivieracam/catalog", {
      method: "GET",
      credentials: "include",
    });
    let data: CatalogApiPayload = {};
    try {
      data = (await res.json()) as CatalogApiPayload;
    } catch {
      data = {};
    }
    if (!res.ok) {
      return {
        ok: false,
        clubs: [],
        associationGap: null,
        errorMessage:
          data.error === "unauthenticated"
            ? "Tu sesión expiró. Vuelve a entrar."
            : "No se pudo cargar el catálogo de clubes.",
        httpStatus: res.status,
      };
    }
    return {
      ok: true,
      clubs: enrichRivieraCamClubs(mapApiClubs(data.clubs)),
      associationGap:
        typeof data.associationGap === "string" && data.associationGap.trim()
          ? data.associationGap.trim()
          : null,
      errorMessage: null,
      httpStatus: res.status,
    };
  } catch {
    return {
      ok: false,
      clubs: [],
      associationGap: null,
      errorMessage: "No se pudo cargar el catálogo de clubes.",
      httpStatus: 0,
    };
  }
}

/** Clubes/canchas visibles para el jugador autenticado. */
export async function loadRivieraCamCatalog(): Promise<RivieraCamCatalogResult> {
  const published = await fetchPublishedCatalog();

  if (!published.ok) {
    if (process.env.NODE_ENV === "development") {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const demo = require("./demoCatalog") as typeof import("./demoCatalog");
      return {
        status: "ok",
        clubs: enrichRivieraCamClubs(demo.RIVIERACAM_DEMO_CLUBS),
      };
    }
    return {
      status: "error",
      clubs: [],
      message: published.errorMessage || "No se pudo cargar el catálogo.",
    };
  }

  if (published.clubs.length > 0) {
    return { status: "ok", clubs: published.clubs };
  }

  if (process.env.NODE_ENV === "development") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const demo = require("./demoCatalog") as typeof import("./demoCatalog");
    return {
      status: "ok",
      clubs: enrichRivieraCamClubs(demo.RIVIERACAM_DEMO_CLUBS),
    };
  }

  return {
    status: "empty",
    clubs: [],
    associationGap: published.associationGap,
  };
}

export type CoverageLoadResult = {
  segments: CoverageSegment[];
  /** Bloques R2 literales (newest-first) con r2Key — fuente de verdad nube. */
  cloudSlots?: import("./types").CloudSlot[];
  status:
    | "ready"
    | "searching"
    | "preparing"
    | "connector_offline"
    | "pending"
    | "gap"
    | "error";
  connectorOnline?: boolean;
  recordedDates?: string[] | null;
  message?: string | null;
};

/**
 * Cobertura horaria del día civil.
 * Prefiere /api/rivieracam/coverage; cae a playback HTTPS legacy o pending.
 */
export async function loadCoverageForCourt(
  courtId: string,
  cameraAssignmentId?: string | null,
  civilDate?: string | null
): Promise<CoverageSegment[]> {
  const full = await loadCoverageDetail(courtId, cameraAssignmentId, civilDate);
  return full.segments;
}

export async function loadCoverageDetail(
  courtId: string,
  cameraAssignmentId?: string | null,
  civilDate?: string | null,
  opts?: { signal?: AbortSignal }
): Promise<CoverageLoadResult> {
  if (!courtId) {
    return { segments: PENDING_DAY, status: "pending" };
  }

  if (cameraAssignmentId && civilDate) {
    try {
      const res = await fetch(
        `/api/rivieracam/coverage?assignmentId=${encodeURIComponent(
          cameraAssignmentId
        )}&date=${encodeURIComponent(civilDate)}`,
        {
          method: "GET",
          credentials: "include",
          signal: opts?.signal,
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        status?: CoverageLoadResult["status"];
        connectorOnline?: boolean;
        segments?: CoverageSegment[];
        cloudSlots?: import("./types").CloudSlot[];
        recordedDates?: string[] | null;
        message?: string;
        error?: string;
      };
      if (res.status === 400) {
        return {
          segments: [
            {
              startMin: RIVIERACAM_TIMELINE_START_MIN,
              endMin: RIVIERACAM_TIMELINE_END_MIN,
              kind: "gap",
            },
          ],
          cloudSlots: [],
          status: "gap",
          message: data.message || "Fecha no disponible",
        };
      }
      if (res.ok && data.ok && Array.isArray(data.segments)) {
        return {
          segments: data.segments.map((s) => ({
            ...s,
            assignmentId: cameraAssignmentId,
          })),
          cloudSlots: Array.isArray(data.cloudSlots) ? data.cloudSlots : [],
          status: data.status || "pending",
          connectorOnline: data.connectorOnline,
          recordedDates: Array.isArray(data.recordedDates)
            ? data.recordedDates
            : data.recordedDates === null
              ? null
              : undefined,
          message: data.message || null,
        };
      }
      return {
        segments: PENDING_DAY,
        status: "error",
        message: data.message || data.error || "No se pudo cargar el inventario",
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { segments: PENDING_DAY, status: "searching" };
      }
      return {
        segments: PENDING_DAY,
        status: "error",
        message: "No se pudo cargar el inventario",
      };
    }
  }

  if (cameraAssignmentId) {
    try {
      const res = await fetch(
        `/api/rivieracam/playback?assignmentId=${encodeURIComponent(
          cameraAssignmentId
        )}`,
        { method: "GET", credentials: "include" }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        playbackUrl?: string;
        offersDvr?: boolean;
        offersLive?: boolean;
        error?: string;
      };
      if (res.ok && data.ok && data.playbackUrl && data.offersDvr) {
        return {
          status: "ready",
          segments: [
            {
              startMin: RIVIERACAM_TIMELINE_START_MIN,
              endMin: RIVIERACAM_TIMELINE_END_MIN,
              kind: "recorded",
              videoUrl: data.playbackUrl,
              assignmentId: cameraAssignmentId,
            },
          ],
        };
      }
      if (res.ok && data.ok && data.offersLive && !data.offersDvr) {
        return {
          status: "pending",
          segments: [
            {
              startMin: RIVIERACAM_TIMELINE_START_MIN,
              endMin: RIVIERACAM_TIMELINE_END_MIN,
              kind: "pending",
              assignmentId: cameraAssignmentId,
            },
          ],
        };
      }
    } catch {
      /* fall through */
    }
  }

  if (process.env.NODE_ENV === "development") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const demo = require("./demoCatalog") as typeof import("./demoCatalog");
    return {
      status: "ready",
      segments: demo.getDemoCoverageForCourt(courtId),
    };
  }

  return { segments: PENDING_DAY, status: "pending" };
}

export type PlaybackRequestResult =
  | {
      status: "ready";
      playbackUrl: string;
      windowStartAt?: string | null;
      windowEndAt?: string | null;
      windowSec?: number;
      source?: string | null;
      cloudDate?: string | null;
      cloudStartMin?: number | null;
    }
  | {
      status:
        | "searching"
        | "preparing"
        | "connector_offline"
        | "gap"
        | "error"
        | "failed";
      message: string;
      errorCode?: string;
      permanent?: boolean;
      windowStartAt?: string | null;
      windowEndAt?: string | null;
      windowSec?: number;
    };

/** Solicita (o reutiliza) un clip para el instante UTC indicado. */
export async function requestPlaybackAt(
  assignmentId: string,
  atIso: string,
  opts?: {
    signal?: AbortSignal;
    /** Solo nube R2 — no encola extracción NVR. */
    cloudOnly?: boolean;
    /** Último bloque confirmado en R2. */
    latest?: boolean;
    /** Clave R2 literal del coverage — evita cualquier conversión TZ. */
    r2Key?: string | null;
    /** Fecha civil YYYY-MM-DD del bloque (literal). */
    date?: string | null;
    /** Minuto local de inicio del bloque (literal). */
    startMin?: number | null;
  }
): Promise<PlaybackRequestResult> {
  try {
    const q = new URLSearchParams();
    q.set("assignmentId", assignmentId);
    if (opts?.latest) {
      q.set("latest", "1");
      q.set("at", "latest");
    } else {
      q.set("at", atIso);
    }
    if (opts?.cloudOnly) q.set("cloudOnly", "1");
    if (opts?.r2Key) q.set("r2Key", opts.r2Key);
    if (opts?.date) q.set("date", opts.date);
    if (
      typeof opts?.startMin === "number" &&
      Number.isFinite(opts.startMin)
    ) {
      q.set("startMin", String(Math.floor(opts.startMin)));
    }
    const res = await fetch(`/api/rivieracam/playback?${q.toString()}`, {
      method: "GET",
      credentials: "include",
      signal: opts?.signal,
    });
    const data = (await res.json()) as {
      ok?: boolean;
      playbackUrl?: string;
      status?: string;
      message?: string;
      error?: string;
      permanent?: boolean;
      source?: string;
      r2Key?: string;
      cloudDate?: string;
      cloudStartMin?: number;
      windowStartAt?: string;
      windowEndAt?: string;
      windowSec?: number;
    };
    if ((res.ok || res.status === 200) && data.ok && data.playbackUrl) {
      return {
        status: "ready",
        playbackUrl: data.playbackUrl,
        windowStartAt: data.windowStartAt || null,
        windowEndAt: data.windowEndAt || null,
        windowSec: data.windowSec,
        source: data.source || null,
        cloudDate: data.cloudDate || null,
        cloudStartMin:
          typeof data.cloudStartMin === "number" ? data.cloudStartMin : null,
      };
    }
    const st = String(data.status || data.error || "");
    if (
      st === "failed" ||
      data.error === "clip_too_long" ||
      data.error === "invalid_range" ||
      res.status === 422
    ) {
      return {
        status: "failed",
        errorCode: data.error || st,
        permanent: data.permanent === true,
        message:
          data.message ||
          "No se pudo preparar el tramo. Acorta el rango e inténtalo de nuevo.",
        windowStartAt: data.windowStartAt || null,
        windowEndAt: data.windowEndAt || null,
        windowSec: data.windowSec,
      };
    }
    if (st === "searching" || (res.status === 202 && data.error === "searching")) {
      return {
        status: "searching",
        message: data.message || "Buscando grabación",
      };
    }
    if (st === "preparing" || data.error === "preparing") {
      return {
        status: "preparing",
        message: data.message || "Preparando video",
      };
    }
    if (st === "connector_offline" || data.error === "connector_offline") {
      return {
        status: "connector_offline",
        message: data.message || "Equipo del club desconectado",
      };
    }
    return {
      status: "gap",
      message: data.message || "Sin grabación en este horario",
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { status: "searching", message: "Preparando grabación…" };
    }
    return { status: "error", message: "No se pudo solicitar la grabación" };
  }
}

/** URL reproducible para el instante elegido; null si no hay video. */
export function resolvePlayableVideoUrl(
  segment: CoverageSegment | null | undefined
): string | null {
  const url = segment?.videoUrl;
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  return trimmed ? trimmed : null;
}

export async function fetchPlaybackUrl(
  assignmentId: string,
  atIso?: string
): Promise<string | null> {
  const q = new URLSearchParams({ assignmentId });
  if (atIso) q.set("at", atIso);
  try {
    const res = await fetch(`/api/rivieracam/playback?${q.toString()}`, {
      method: "GET",
      credentials: "include",
    });
    const data = (await res.json()) as { ok?: boolean; playbackUrl?: string };
    if (!res.ok || !data.ok || !data.playbackUrl) return null;
    return data.playbackUrl;
  } catch {
    return null;
  }
}

export type LiveClipWindow = {
  earliestUtc: string | null;
  latestUtc: string | null;
  windowSec: number | null;
  gapCount: number;
};

export type LiveSessionResult =
  | {
      status: "live";
      hlsUrl: string;
      webrtcUrl?: string | null;
      latencyMs: number;
      maxClipSec: number;
      cameraName?: string;
      courtName?: string;
      clipWindow?: LiveClipWindow | null;
    }
  | {
      status: "offline" | "needs_media_service" | "error" | "live_not_offered";
      message: string;
      latencyMs: number;
      maxClipSec: number;
    };

export async function loadLiveSession(
  assignmentId: string
): Promise<LiveSessionResult> {
  try {
    const res = await fetch(
      `/api/rivieracam/live?assignmentId=${encodeURIComponent(assignmentId)}`,
      { method: "GET", credentials: "include" }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      status?: string;
      hlsUrl?: string;
      webrtcUrl?: string | null;
      latencyMs?: number;
      maxClipSec?: number;
      message?: string;
      cameraName?: string;
      courtName?: string;
      error?: string;
      clipWindow?: LiveClipWindow | null;
    };
    const latencyMs = data.latencyMs ?? 8000;
    const maxClipSec = clampUiMaxClipSec(data.maxClipSec ?? MAX_CLIP_SEC);
    if (data.ok && data.status === "live" && data.hlsUrl) {
      return {
        status: "live",
        hlsUrl: data.hlsUrl,
        webrtcUrl: data.webrtcUrl || null,
        latencyMs,
        maxClipSec,
        cameraName: data.cameraName,
        courtName: data.courtName,
        clipWindow: data.clipWindow || null,
      };
    }
    const st = String(data.status || data.error || "offline");
    const blocked: "offline" | "needs_media_service" | "error" | "live_not_offered" =
      st === "needs_media_service" ||
      st === "error" ||
      st === "live_not_offered"
        ? st
        : "offline";
    const fallbackMsg =
      blocked === "offline"
        ? "Cámara temporalmente fuera de línea"
        : blocked === "needs_media_service"
          ? "Directo en preparación"
          : "Directo no disponible";
    return {
      status: blocked,
      message: data.message || fallbackMsg,
      latencyMs,
      maxClipSec,
    };
  } catch {
    return {
      status: "error",
      message: "No se pudo contactar el servicio de directo. Reintenta en unos segundos.",
      latencyMs: 8000,
      maxClipSec: MAX_CLIP_SEC,
    };
  }
}

export type ClipJobStatusResult = {
  status: "preparing" | "ready" | "failed" | "expired" | "error";
  jobStatus?: string;
  jobId?: string;
  downloadUrl?: string;
  fileName?: string;
  durationMs?: number;
  errorCode?: string;
  message?: string;
  maxClipSec?: number;
};

export async function createPlayerClip(input: {
  assignmentId: string;
  startAt: string;
  endAt: string;
  origin?: string;
}): Promise<ClipJobStatusResult> {
  try {
    const res = await fetch("/api/rivieracam/clips", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      status?: string;
      jobStatus?: string;
      jobId?: string;
      fileName?: string;
      durationMs?: number;
      message?: string;
      maxClipSec?: number;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        status: "failed",
        errorCode: data.error,
        message: data.message || data.error || "No se pudo crear el clip",
        maxClipSec: data.maxClipSec,
      };
    }
    return {
      status: data.status === "ready" ? "ready" : "preparing",
      jobStatus: data.jobStatus || (data.status === "ready" ? "ready" : "queued"),
      jobId: data.jobId,
      fileName: data.fileName,
      durationMs: data.durationMs,
      maxClipSec: data.maxClipSec,
    };
  } catch {
    return { status: "error", message: "No se pudo crear el clip" };
  }
}

export async function fetchClipJob(
  jobId: string,
  opts?: { download?: boolean }
): Promise<ClipJobStatusResult> {
  try {
    const qs = new URLSearchParams({ jobId });
    if (opts?.download) qs.set("download", "1");
    const res = await fetch(`/api/rivieracam/clips?${qs.toString()}`, {
      method: "GET",
      credentials: "include",
    });
    const data = (await res.json()) as {
      ok?: boolean;
      status?: string;
      jobStatus?: string;
      jobId?: string;
      downloadUrl?: string;
      fileName?: string;
      durationMs?: number;
      errorCode?: string;
      message?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        status: "error",
        errorCode: data.error,
        message: data.message || data.error || "Error de clip",
      };
    }
    const st = String(data.status || "preparing");
    return {
      status:
        st === "ready" || st === "failed" || st === "expired"
          ? st
          : "preparing",
      jobStatus: data.jobStatus,
      jobId: data.jobId || jobId,
      downloadUrl: data.downloadUrl,
      fileName: data.fileName,
      durationMs: data.durationMs,
      errorCode: data.errorCode,
      message: data.message,
    };
  } catch {
    return { status: "error", message: "No se pudo consultar el clip" };
  }
}

/** Genera una URL firmada nueva (300 s, con Content-Disposition) justo al hacer clic en Descargar. */
export async function fetchClipDownloadUrl(
  jobId: string
): Promise<ClipJobStatusResult> {
  return fetchClipJob(jobId, { download: true });
}
