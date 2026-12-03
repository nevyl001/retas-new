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
  courts: RivieraCamCourt[];
};

/** Segmento de cobertura en minutos desde 00:00 (hora local del club). */
export type CoverageSegment = {
  startMin: number;
  endMin: number;
  kind: "recorded" | "gap" | "pending";
  /** URL reproducible si el DVR (o un demo autorizado) la entrega. */
  videoUrl?: string | null;
  assignmentId?: string | null;
};

export const RIVIERACAM_TIMELINE_START_MIN = 7 * 60;
export const RIVIERACAM_TIMELINE_END_MIN = 23 * 60;
