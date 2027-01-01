import type { RetaCloseTelemetry } from "./retaCloseTelemetry";
import type { Match, Pair, Tournament } from "../../database";
import type { AmericanoPlayer, AmericanoRound } from "../../db/types";
import type { Duelo2v2 } from "../../duelo2v2/types";
import type { JugadorTipoEvento } from "../types";

/** Modalidades soportadas por el pipeline canónico de carrera deportiva. */
export type CareerEventKind =
  | "reta"
  | "duelo_2v2"
  | "americano"
  | "torneo_express"
  | "liga_jornada"
  | "liga_podio"
  | "liga_inscripcion";

export type CareerEventAssertionCode =
  | "missing_historial"
  | "missing_rating"
  | "missing_local_points"
  | "missing_global_points"
  | "missing_organizador_id"
  | "missing_club_name"
  | "missing_riviera_id"
  | "missing_player_identity"
  | "missing_stats"
  | "duplicate_participacion"
  | "sync_failed"
  | "missing_parent_event"
  | "ambiguous_profile_link"
  | "career_integrity_blocked";

/** critical = escritura/invariante real; diagnostic = auditoría secundaria. */
export type CareerEventAssertionSeverity = "critical" | "diagnostic";

export type CareerEventAssertionFailure = {
  code: CareerEventAssertionCode;
  message: string;
  jugadorId?: string;
  details?: Record<string, unknown>;
  severity?: CareerEventAssertionSeverity;
};

const DIAGNOSTIC_ASSERTION_CODES = new Set<CareerEventAssertionCode>([
  "missing_club_name",
  "missing_stats",
]);

export function getAssertionSeverity(
  code: CareerEventAssertionCode
): CareerEventAssertionSeverity {
  return DIAGNOSTIC_ASSERTION_CODES.has(code) ? "diagnostic" : "critical";
}

export type CareerEventPipelineOptions = {
  /** Si true, exige movimiento de rating para cada jugador (partidos con rating). */
  requireRating?: boolean;
  /** Referencias de partido para validar rating (ej. duelo2v2:{id}). */
  ratingPartidoRefs?: string[];
  /** Omite assertions (solo backfill masivo). */
  skipAssertions?: boolean;
  /** Omite ensure de identidad (backfill). */
  skipIdentityEnsure?: boolean;
  /**
   * Arma pipelineTelemetry.ts para esta ejecución: mide tiempo por etapa +
   * toda llamada de red y loguea un reporte al terminar (incidente
   * 2026-08-06, cierre de reta 78s). Default false -- cero costo/ruido en
   * las demás modalidades hasta que se opte explícitamente por medir.
   */
  telemetry?: boolean;
  /**
   * Arma un caché de identidad de un solo cierre (closeIdentityCache.ts,
   * incidente 2026-08-06, generalizado a todas las modalidades en perf
   * batch-1 2026-08-08): memoiza resolución de jugador +
   * ensure_riviera_identity + ensure_official_profile_link_for_participacion
   * entre pre-close/sync/assertions, en vez de verificar la misma identidad
   * 3-4 veces por jugador. Aplica a cualquier `kind` (ver pipeline.ts).
   * Vive solo dentro de esta ejecución de finalizeCareerEvent -- no
   * persiste, no cruza cierres. Default false -- cero cambio de
   * comportamiento si no se activa explícitamente.
   */
  identityCache?: boolean;
};

export type CareerEventContext = {
  kind: CareerEventKind;
  organizadorId: string;
  hostOrganizadorId: string;
  eventoId: string;
  tipoEvento: JugadorTipoEvento;
};

export type CareerEventPipelineResult = {
  /** Resumen anónimo para conservar solo al confirmar el cierre de la reta. */
  retaCloseTelemetry?: RetaCloseTelemetry;
  /** true si no hay fallas críticas (warnings diagnósticos no lo invalidan). */
  ok: boolean;
  processed: boolean;
  /** El resultado deportivo del evento quedó persistido / sync intentado. */
  resultSaved: boolean;
  /** Carrera sincronizada sin fallas críticas. */
  careerSynced: boolean;
  context: CareerEventContext;
  touchedJugadorIds: string[];
  /** Todas las fallas (críticas + diagnósticas). */
  failures: CareerEventAssertionFailure[];
  criticalFailures: CareerEventAssertionFailure[];
  warnings: CareerEventAssertionFailure[];
  durationMs: number;
};

export type FinalizeCareerEventInput =
  | {
      kind: "reta";
      organizadorId: string;
      tournament: Tournament;
      pairs: Pair[];
      matches: Match[];
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "duelo_2v2";
      organizadorId: string;
      duelo: Duelo2v2;
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "americano";
      organizadorId: string;
      sesionId: string;
      nombre: string;
      roster: AmericanoPlayer[];
      rounds: AmericanoRound[];
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "torneo_express";
      organizadorId: string;
      torneoId: string;
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "liga_jornada";
      organizadorId: string;
      ligaId: string;
      jornadaNumero: number;
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "liga_podio";
      organizadorId: string;
      ligaId: string;
      options?: CareerEventPipelineOptions;
    }
  | {
      kind: "liga_inscripcion";
      organizadorId: string;
      ligaId: string;
      jugadorId: string;
      options?: CareerEventPipelineOptions;
    };

export const CAREER_EVENT_KIND_TO_TIPO: Record<
  CareerEventKind,
  JugadorTipoEvento
> = {
  reta: "reta",
  duelo_2v2: "duelo_2v2",
  americano: "americano",
  torneo_express: "torneo_express",
  liga_jornada: "liga",
  liga_podio: "liga",
  liga_inscripcion: "liga",
};
