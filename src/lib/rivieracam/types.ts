/** Tipos compartidos de Riviera Cam (seguros para el build de producción). */

export type RivieraCamCamera = {
  id: string;
  assignmentId: string;
  name: string;
  angleLabel: string | null;
  isPrimary: boolean;
  offersLive: boolean;
  offersDvr: boolean;
};

export type RivieraCamCourt = {
  id: string;
  name: string;
  /** Foto horizontal real si existe; null → composición monocromática */
  photoUrl: string | null;
  cameras?: RivieraCamCamera[];
};

export type RivieraCamClub = {
  id: string;
  name: string;
  /** IANA TZ — hora local del club */
  timeZone: string;
  /** Logo oficial del club si existe */
  logoUrl?: string | null;
  /** Fotografía oficial de sede / cancha representativa */
  photoUrl?: string | null;
  /** Conteos reales (canchas con cámaras publicadas) */
  courtCount?: number;
  cameraCount?: number;
  courts: RivieraCamCourt[];
};

/** Resultado de carga del catálogo jugador — distingue vacío real de error. */
export type RivieraCamCatalogResult =
  | { status: "ok"; clubs: RivieraCamClub[] }
  | {
      status: "empty";
      clubs: [];
      /** Qué asociación falta cuando el inventario existe pero no está publicado. */
      associationGap: string | null;
    }
  | { status: "error"; clubs: []; message: string };

/** Segmento de cobertura en minutos desde 00:00 (hora local del club). */
export type CoverageSegment = {
  startMin: number;
  endMin: number;
  /** recorded = NVR; cloud = pre-cargado en R2 (playback instantáneo). */
  kind: "recorded" | "cloud" | "gap" | "pending";
  /** URL reproducible si el DVR (o un demo autorizado) la entrega. */
  videoUrl?: string | null;
  assignmentId?: string | null;
  jobId?: string | null;
};

/** Estado de preparación del clip (conector). */
export type PlaybackPrepStatus =
  | "ready"
  | "searching"
  | "preparing"
  | "gap"
  | "connector_offline"
  | "pending"
  | "error";

export const RIVIERACAM_TIMELINE_START_MIN = 7 * 60;
export const RIVIERACAM_TIMELINE_END_MIN = 23 * 60;
