/**
 * Fuente de catálogo Riviera Cam.
 * Producción: asignaciones publicadas vía API (sesión requerida).
 * Desarrollo: demo solo si el API no entrega clubes.
 */
import { enrichRivieraCamClubs } from "./clubVisuals";
import type {
  CoverageSegment,
  RivieraCamCatalogResult,
  RivieraCamClub,
  RivieraCamCourt,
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
  if (!Array.isArray(raw)) return [];
  return raw.map((club) => {
    const c = club as Record<string, unknown>;
    const courtsRaw = Array.isArray(c.courts) ? c.courts : [];
    const courts: RivieraCamCourt[] = courtsRaw.map((court) => {
      const ct = court as Record<string, unknown>;
      const cams = Array.isArray(ct.cameras) ? ct.cameras : [];
      return {
        id: String(ct.id),
        name: String(ct.name || "Cancha"),
        photoUrl: (ct.photoUrl as string) || null,
        cameras: cams.map((cam) => {
          const cm = cam as Record<string, unknown>;
          return {
            id: String(cm.id),
            assignmentId: String(cm.assignmentId),
            name: String(cm.name || "Cámara"),
            angleLabel: (cm.angleLabel as string) || null,
            isPrimary: Boolean(cm.isPrimary),
            offersLive: Boolean(cm.offersLive),
            offersDvr: Boolean(cm.offersDvr),
          };
        }),
      };
    });
    const cameraCount = courts.reduce(
      (sum, court) => sum + (court.cameras?.length || 0),
      0
    );
    return {
      id: String(c.id),
      name: String(c.name || "Club"),
      timeZone: String(c.timeZone || "America/Mexico_City"),
      logoUrl: (c.logoUrl as string) || null,
      photoUrl: (c.photoUrl as string) || null,
      courtCount:
        typeof c.courtCount === "number" ? c.courtCount : courts.length,
      cameraCount:
        typeof c.cameraCount === "number" ? c.cameraCount : cameraCount,
      courts,
    };
  });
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

/**
 * Cobertura horaria.
 * Sin DVR real: si la cámara publicada ofrece DVR + playback HTTPS → tramo grabado
 * con video; si solo vivo → pending de grabaciones; si nada → pending.
 * Nunca inventa horarios solo porque exista una cámara.
 */
export async function loadCoverageForCourt(
  courtId: string,
  cameraAssignmentId?: string | null
): Promise<CoverageSegment[]> {
  if (!courtId) return PENDING_DAY;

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
        return [
          {
            startMin: RIVIERACAM_TIMELINE_START_MIN,
            endMin: RIVIERACAM_TIMELINE_END_MIN,
            kind: "recorded",
            videoUrl: data.playbackUrl,
            assignmentId: cameraAssignmentId,
          },
        ];
      }
      if (res.ok && data.ok && data.offersLive && !data.offersDvr) {
        return [
          {
            startMin: RIVIERACAM_TIMELINE_START_MIN,
            endMin: RIVIERACAM_TIMELINE_END_MIN,
            kind: "pending",
            assignmentId: cameraAssignmentId,
          },
        ];
      }
      if (
        data.error === "pending_connector" ||
        data.error === "no_playable_video"
      ) {
        return PENDING_DAY;
      }
    } catch {
      /* fall through */
    }
  }

  if (process.env.NODE_ENV === "development") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const demo = require("./demoCatalog") as typeof import("./demoCatalog");
    return demo.getDemoCoverageForCourt(courtId);
  }

  return PENDING_DAY;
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
