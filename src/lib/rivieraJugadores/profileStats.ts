// Cálculo único para la ficha pública y los pases. Sin dependencias de navegador.
import type { JugadorParticipacion } from "./types";


export function metaStr(meta: Record<string, unknown>, key: string): string | undefined {
  const v = meta[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Ajustes de puntos hechos por el organizador (sí visibles en historial con su motivo). */
export function isParticipacionAjusteManual(row: JugadorParticipacion): boolean {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  if (meta.subtipo === "ajuste_manual") return true;
  const nombre = row.evento_nombre?.trim() ?? "";
  return nombre.startsWith("Ajuste manual");
}

/**
 * Historial visible al jugador: incluye ajustes manuales para que vea el motivo
 * de subidas/bajadas de puntos. (La evolución de ranking puede seguir excluyéndolos.)
 */
export function filterParticipacionesHistorialVisible(
  rows: JugadorParticipacion[]
): JugadorParticipacion[] {
  return rows;
}

export function metaNum(meta: Record<string, unknown>, key: string): number | undefined {
  const v = meta[key];
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return undefined;
}

export function formatLugarOrdinal(pos: number, total?: number): string {
  if (pos === 1) return "1er lugar";
  if (pos === 2) return "2do lugar";
  if (pos === 3) return "3er lugar";
  if (total && total > 0) return `${pos}º de ${total}`;
  return `${pos}º lugar`;
}

/** Victoria en el evento (incluye 1.er lugar aunque resultado sea participación). */
export function participacionCuentaComoVictoria(
  row: JugadorParticipacion
): boolean {
  if (row.resultado === "victoria") return true;
  if (row.resultado === "derrota") return false;

  const meta = row.metadata ?? {};
  if (meta.placement === "campeon" || meta.campeon_torneo === true) return true;

  const pos =
    metaNum(meta, "posicion") ??
    metaNum(meta, "posicion_final") ??
    metaNum(meta, "posicion_jornada");
  if (pos === 1) return true;

  const lugar = (metaStr(meta, "lugar") ?? resolveLugarLabel(row)).toLowerCase();
  if (lugar === "campeón" || lugar.startsWith("1er")) return true;

  return false;
}

export function participacionCuentaComoDerrota(
  row: JugadorParticipacion
): boolean {
  if (row.resultado === "derrota") return true;
  if (participacionCuentaComoVictoria(row)) return false;

  const meta = row.metadata ?? {};
  const pos =
    metaNum(meta, "posicion") ?? metaNum(meta, "posicion_final");
  if (pos != null && pos > 1) return true;

  return false;
}

/**
 * En un duelo el resultado oficial es el del cierre, no el conteo de juegos.
 * Más juegos no convierten una derrota por sets en victoria.
 */
export function recordOficialDuelo(
  row: JugadorParticipacion
): { ganados: number; perdidos: number; empates: number } | null {
  if (row.tipo_evento !== "duelo_2v2") return null;
  if (row.resultado === "victoria") return { ganados: 1, perdidos: 0, empates: 0 };
  if (row.resultado === "derrota") return { ganados: 0, perdidos: 1, empates: 0 };
  if (row.resultado === "empate") return { ganados: 0, perdidos: 0, empates: 1 };
  return null;
}

export function resolveLugarLabel(row: JugadorParticipacion): string {
  const meta = row.metadata ?? {};
  const stored = metaStr(meta, "lugar") ?? metaStr(meta, "lugar_label");
  if (stored) return stored;

  const placement = metaStr(meta, "placement");
  if (placement === "campeon" || meta.campeon_torneo === true) {
    return "Campeón";
  }
  if (placement === "subcampeon" || meta.subcampeon_torneo === true) {
    return "Subcampeón";
  }

  const pos =
    metaNum(meta, "posicion") ??
    metaNum(meta, "posicion_final") ??
    metaNum(meta, "posicion_jornada");
  const total = metaNum(meta, "total_participantes");

  if (pos != null && pos > 0) {
    if (pos === 1 && row.tipo_evento === "liga") return "1er lugar en jornada";
    return formatLugarOrdinal(pos, total);
  }

  if (row.resultado === "victoria") return "Victoria";
  if (row.resultado === "derrota") return "Derrota";
  if (row.resultado === "empate") return "Empate";
  return "Participación";
}

export function isLigaInscripcionParticipacion(row: JugadorParticipacion): boolean {
  const meta = row.metadata ?? {};
  return meta.subtipo === "liga_inscripcion";
}

/** Partidos ganados/perdidos dentro de cada evento (no el puesto final del torneo). */
export function extractPartidosFromParticipacion(
  row: JugadorParticipacion
): { ganados: number; perdidos: number; empates: number } {
  const meta = row.metadata ?? {};
  const duelo = recordOficialDuelo(row);
  if (duelo) return duelo;

  if (isLigaInscripcionParticipacion(row)) {
    return { ganados: 0, perdidos: 0, empates: 0 };
  }

  const hasWinsKey = metaNum(meta, "partidos_ganados") != null;
  const hasLossesKey = metaNum(meta, "partidos_perdidos") != null;
  const victoriasRanking = metaNum(meta, "victorias_ranking");
  const jugados =
    metaNum(meta, "partidos_jugados") ?? metaNum(meta, "partidos");

  let ganados =
    metaNum(meta, "partidos_ganados") ?? victoriasRanking;
  let perdidos = metaNum(meta, "partidos_perdidos");
  let empates = metaNum(meta, "partidos_empatados") ?? 0;

  if (hasWinsKey || hasLossesKey || victoriasRanking != null) {
    if (perdidos == null && jugados != null && ganados != null) {
      perdidos = Math.max(0, jugados - ganados - empates);
    }
    const g = ganados ?? 0;
    const p = perdidos ?? 0;
    if (g + p + empates > 0) {
      return { ganados: g, perdidos: p, empates };
    }
    if (jugados != null && jugados > 0) {
      /* Metadatos incompletos: hay partidos pero sin desglose W/L. */
    } else {
      return { ganados: g, perdidos: p, empates };
    }
  }

  const sf = row.sets_favor ?? 0;
  const sc = row.sets_contra ?? 0;
  // sets_favor en reta/americano/liga = games acumulados, no contar como 1 partido.
  const skipSetsAsSingleMatch =
    row.tipo_evento === "reta" ||
    row.tipo_evento === "americano" ||
    row.tipo_evento === "liga" ||
    row.tipo_evento === "duelo_2v2";
  if (!skipSetsAsSingleMatch && (sf > 0 || sc > 0)) {
    if (sf > sc) return { ganados: 1, perdidos: 0, empates: 0 };
    if (sc > sf) return { ganados: 0, perdidos: 1, empates: 0 };
    return { ganados: 0, perdidos: 0, empates: 1 };
  }

  if (participacionCuentaComoVictoria(row)) {
    return { ganados: 1, perdidos: 0, empates: 0 };
  }
  if (participacionCuentaComoDerrota(row)) {
    return { ganados: 0, perdidos: 1, empates: 0 };
  }
  if (row.resultado === "empate") {
    return { ganados: 0, perdidos: 0, empates: 1 };
  }

  return { ganados: 0, perdidos: 0, empates: 0 };
}

export function computeWinRatePct(
  ganados: number,
  perdidos: number
): number | null {
  const decididos = ganados + perdidos;
  if (decididos <= 0) return ganados > 0 ? 100 : null;
  return Math.round((ganados / decididos) * 100);
}

export function computePublicProfileStats(
  participaciones: JugadorParticipacion[]
): {
  /** Solo eventos tipo reta (admin / desglose). */
  retasClasicas: number;
  /** Retas + americanos + ligas + torneos (tarjeta pública «Retas»). */
  eventosJugados: number;
  torneosExpress: number;
  ligas: number;
  americanos: number;
  /** Partidos ganados en duelos (suma de todos los eventos). */
  partidosGanados: number;
  partidosPerdidos: number;
  partidosEmpatados: number;
  victorias: number;
  winRate: number | null;
} {
  let retasClasicas = 0;
  let torneosExpress = 0;
  let ligas = 0;
  let americanos = 0;
  let partidosGanados = 0;
  let partidosPerdidos = 0;
  let partidosEmpatados = 0;

  const visible = filterParticipacionesHistorialVisible(participaciones).filter(
    (p) => !isParticipacionAjusteManual(p)
  );

  for (const p of visible) {
    if (p.tipo_evento === "reta") retasClasicas += 1;
    else if (p.tipo_evento === "torneo_express") torneosExpress += 1;
    else if (p.tipo_evento === "liga") ligas += 1;
    else if (p.tipo_evento === "americano") americanos += 1;
    else if (p.tipo_evento === "duelo_2v2") retasClasicas += 1;

    const m = extractPartidosFromParticipacion(p);
    partidosGanados += m.ganados;
    partidosPerdidos += m.perdidos;
    partidosEmpatados += m.empates;
  }

  const winRate = computeWinRatePct(partidosGanados, partidosPerdidos);

  return {
    retasClasicas,
    eventosJugados: visible.length,
    torneosExpress,
    ligas,
    americanos,
    partidosGanados,
    partidosPerdidos,
    partidosEmpatados,
    victorias: partidosGanados,
    winRate,
  };
}
