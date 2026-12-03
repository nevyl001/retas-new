import type { RivieraJugadorCategoria } from "../rivieraJugadores/types";
import type { LigaPartidoSetScores } from "./parejasFijasMatchScore";

export type LigaEstado = "upcoming" | "in_progress" | "completed" | "archived";
export type LigaModalidad =
  | "individual_rotativo"
  | "parejas_fijas"
  | "parejas_fijas_playoffs"
  | "flex_league";
export type LigaVueltas = 1 | 2 | 3;
export type LigaJornadaEstado = "upcoming" | "in_progress" | "completed";
export type LigaPartidoEstado = "upcoming" | "in_progress" | "completed";
export type LigaJugadorGenero = "M" | "F";
export type LigaJugadorEstado = "activo" | "inactivo";
export type LigaPartidoFase =
  | "regular"
  | "semifinal"
  | "classification"
  | "final";
/** SF1 | SF2 | CL1..CLk | FINAL | THIRD */
export type LigaBracketSlot = string;

export interface Liga {
  id: string;
  nombre: string;
  estado: LigaEstado;
  modalidad: LigaModalidad;
  vueltas: LigaVueltas;
  organizador_id: string | null;
  canchas_disponibles: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  created_at: string;
  inscripciones_count?: number;
  equipos_count?: number;
  /** Total de jornadas registradas (listado admin). */
  jornadas_count?: number;
  /** Jornada en la que va la liga: abierta, próxima o última jugada. */
  jornada_actual_numero?: number | null;
  /** Fotografía 1..N (+ classification_bye opcional) al cerrar fase regular. */
  playoff_seeds?: Record<string, string> | null;
  playoff_seeded_at?: string | null;
}

export interface LigaJugador {
  id: string;
  nombre: string;
  email: string | null;
  telefono: string | null;
  genero: LigaJugadorGenero | null;
  nivel: number | null;
  estado: LigaJugadorEstado;
  organizador_id: string | null;
  created_at: string;
}

/** Jugador del pool de liga con datos del registro Riviera Open. */
export interface LigaJugadorPoolItem extends LigaJugador {
  categoria: RivieraJugadorCategoria | null;
  riviera_id?: string | null;
  /** UUID de riviera_jugadores, cuando el pool ya lo resolvió. */
  riviera_jugador_id?: string | null;
  foto_url?: string | null;
}

export interface LigaEquipo {
  id: string;
  liga_id: string;
  nombre: string | null;
  jugador1_id: string;
  jugador2_id: string;
  puntos: number;
  partidos_jugados: number;
  partidos_ganados: number;
  partidos_perdidos: number;
  games_favor: number;
  games_contra: number;
  diferencia_games: number;
  created_at: string;
  jugador1?: LigaJugador;
  jugador2?: LigaJugador;
}

export interface LigaEquipoRankingItem {
  posicion: number;
  equipo_id: string;
  nombre: string;
  puntos: number;
  partidos_jugados: number;
  partidos_ganados: number;
  partidos_perdidos: number;
  games_favor: number;
  games_contra: number;
  diferencia_games: number;
}
export interface LigaInscripcion {
  id: string;
  liga_id: string;
  jugador_id: string;
  puntos: number;
  /** Motivo del último ajuste manual (si existe). */
  puntos_ajuste_motivo?: string | null;
  puntos_ajuste_at?: string | null;
  /**
   * Delta administrativo permanente sobre partidos + herencia.
   * El total oficial es partidos + heredados + delta (no un insc.puntos stale).
   */
  puntos_ajuste_delta?: number;
  /** Puntos de plaza transferidos por sustitución (no son partidos del titular actual). */
  puntos_heredados?: number;
  /** Jornada desde la que el titular actual ocupa la plaza. */
  ingreso_jornada_numero?: number | null;
  jugador?: LigaJugador;
}

export interface LigaSustitucion {
  id: string;
  liga_id: string;
  plaza_inscripcion_id: string;
  from_jugador_id: string;
  to_jugador_id: string;
  jornada_efectiva_id: string;
  jornada_efectiva_numero: number;
  puntos_heredados: number;
  motivo_categoria: string;
  motivo_detalle?: string | null;
  actor_id: string;
  created_at: string;
  from_nombre?: string | null;
  to_nombre?: string | null;
}

export interface LigaJornadaPareja {
  id: string;
  jornada_id: string;
  jugador1_id: string;
  jugador2_id: string;
  equipo_id?: string | null;
  jugador1?: LigaJugador;
  jugador2?: LigaJugador;
}

export interface LigaPartido {
  id: string;
  jornada_id: string;
  pareja1_id: string;
  pareja2_id: string;
  score_pareja1: number | null;
  score_pareja2: number | null;
  /**
   * Detalle de marcador:
   * - parejas_fijas: { sets: [...] } (mejor de 3 / legacy)
   * - parejas_fijas_playoffs: { format, wo, stb, sets } — sets-first (2-0 / 1-1+STB); games solo clasifican victoria 2-0
   */
  set_scores?: LigaPartidoSetScores | Record<string, unknown> | null;
  cancha: number | null;
  /** Hora de inicio (HH:mm o HH:mm:ss desde BD). */
  hora_inicio?: string | null;
  ronda: number;
  estado: LigaPartidoEstado;
  fase?: LigaPartidoFase | null;
  bracket_slot?: LigaBracketSlot | null;
  liga_id?: string | null;
  created_at: string;
  pareja1?: LigaJornadaPareja;
  pareja2?: LigaJornadaPareja;
}

export interface LigaJornada {
  id: string;
  liga_id: string;
  numero: number;
  estado: LigaJornadaEstado;
  fecha: string | null;
  created_at: string;
  /** true cuando finishJornada / auto-suma ya actualizó liga_inscripciones */
  puntos_aplicados?: boolean;
  parejas?: LigaJornadaPareja[];
  partidos?: LigaPartido[];
}

export interface LigaDetalle extends Liga {
  inscripciones: LigaInscripcion[];
  equipos: LigaEquipo[];
  jugadores: LigaJugador[];
  jornadas: LigaJornada[];
}

export interface RankingItem {
  posicion: number;
  jugador_id: string;
  nombre: string;
  puntos: number;
  jornadas_jugadas: number;
  /** Motivo del último ajuste manual de puntos (si aplica). */
  puntos_ajuste_motivo?: string | null;
  puntos_ajuste_at?: string | null;
  puntos_heredados?: number;
  ingreso_jornada_numero?: number | null;
  sustituye_a_nombre?: string | null;
}

export function ligaModalidadLabel(modalidad: LigaModalidad): string {
  if (modalidad === "parejas_fijas") return "Liga por parejas fijas";
  if (modalidad === "parejas_fijas_playoffs") {
    return "Liga por parejas fijas con semifinales y final";
  }
  if (modalidad === "flex_league") return "Riviera Flex League";
  return "Liga individual con parejas rotativas";
}

/** Etiqueta compacta para tarjetas del listado admin. */
export function ligaModalidadCardLabel(modalidad: LigaModalidad): string {
  if (modalidad === "parejas_fijas") return "Liga por parejas fijas";
  if (modalidad === "parejas_fijas_playoffs") {
    return "Liga por parejas fijas · Playoffs";
  }
  if (modalidad === "flex_league") return "Riviera Flex League";
  return "Liga individual · Parejas rotativas";
}

/** Etiqueta corta para vistas públicas (sin repetir «Liga»). */
export function ligaModalidadPublicLabel(modalidad: LigaModalidad): string {
  if (modalidad === "parejas_fijas") return "Parejas fijas";
  if (modalidad === "parejas_fijas_playoffs") {
    return "Parejas fijas · semifinales y final";
  }
  if (modalidad === "flex_league") return "Flex League";
  return "Parejas rotativas";
}

export function ligaJornadaTitulo(
  numero: number,
  modalidad: LigaModalidad,
  equipoCount?: number
): string {
  if (
    modalidad === "parejas_fijas_playoffs" &&
    typeof equipoCount === "number" &&
    equipoCount >= 4
  ) {
    // 2 × ceil((N-1)/2) si N par; 2 × ceil(N/2) si N impar
    const roundsPerVuelta = equipoCount % 2 === 0 ? equipoCount - 1 : equipoCount;
    const lastRegular = Math.ceil(roundsPerVuelta / 2) * 2;
    if (numero === lastRegular + 1) {
      return `Jornada ${numero} — Semifinales y clasificación`;
    }
    if (numero === lastRegular + 2) {
      return `Jornada ${numero} — Gran Final`;
    }
  }
  return `Jornada ${numero}`;
}

export interface CreateLigaInput {
  nombre: string;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
  canchas_disponibles?: number;
  modalidad?: LigaModalidad;
  vueltas?: LigaVueltas;
  flex?: {
    jornadas?: number;
    categoria?: string;
    horario?: string;
    inscripcionTemporadaMxn?: number | null;
    participacionJornadaMxn?: number | null;
    premioCampeon?: string;
    premioSubcampeon?: string;
    premioTercer?: string;
  };
}

export interface CreateLigaEquipoInput {
  jugador1_id: string;
  jugador2_id: string;
  nombre?: string | null;
}

export interface AddJugadorLigaInput {
  nombre: string;
  email?: string | null;
  telefono?: string | null;
  genero?: LigaJugadorGenero | null;
  nivel?: number | null;
}

export interface UpdateJugadorLigaInput {
  nombre?: string;
  email?: string | null;
  telefono?: string | null;
  genero?: LigaJugadorGenero | null;
  nivel?: number | null;
}
