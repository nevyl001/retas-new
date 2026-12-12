/** Identidad del miembro conectado con Riviera ID para Home. */
export type RivieraCamPlayerPass = {
  jugadorId?: string | null;
  rivieraId: string | null;
  fullName: string;
  handle: string;
  photoUrl: string | null;
  category: string | null;
  clubName: string | null;
  rating: number | null;
  clipsCount: number;
  matchesCount: number;
};

/** Retrato de miembro verificado en la comunidad Riviera ID. */
export type RivieraCamCommunityAvatar = {
  id: string;
  name: string;
  photoUrl: string;
};

/** Compartidos de Riviera Cam (seguros para el build de producción). */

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
  /** Clave R2 literal (solo kind=cloud), p. ej. padelito/ch0/2026-12-06/21-00.mp4 */
  r2Key?: string | null;
};

/** Bloque de 15 min confirmado en R2 (ListObjectsV2). */
export type CloudSlot = {
  startMin: number;
  endMin: number;
  label: string;
  r2Key: string;
  size?: number;
  kind: "cloud";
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
