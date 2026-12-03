/**
 * Cascada post-marcador (liga individual rotativo).
 * Separa la decisión pura del I/O de Supabase para poder reproducir el bug
 * histórico y el comportamiento corregido en pruebas.
 */

export type PostScoreCascadeInput = {
  /** Todos los partidos de la ronda editada están completed. */
  rondaCompleta: boolean;
  /** Existe al menos un partido en ronda+1. */
  hayRondaSiguiente: boolean;
  /** La ronda+1 tiene partidos aún en `upcoming` (candidatos a activar). */
  rondaSiguienteTieneUpcoming: boolean;
  /** Todos los partidos de la jornada están completed. */
  jornadaCompleta: boolean;
  /** La jornada ya estaba completed o con puntos_aplicados. */
  jornadaYaConsolidada: boolean;
};

export type PostScoreCascadePlan = {
  /** Intentar pasar upcoming→in_progress en ronda+1. */
  activarRondaSiguiente: boolean;
  /** Llamar recalcularPuntosLiga. */
  recalcularAcumulado: boolean;
  /** Salida anticipada del código legacy (sin llegar al recálculo). */
  earlyReturnLegacy: boolean;
};

/**
 * Comportamiento PREVIO al fix Eddie 85→80.
 * Si había ronda siguiente: activaba upcoming y hacía `return` sin recalcular.
 */
export function planPostScoreCascadeLegacy(
  input: PostScoreCascadeInput
): PostScoreCascadePlan {
  if (!input.rondaCompleta) {
    return {
      activarRondaSiguiente: false,
      recalcularAcumulado: false,
      earlyReturnLegacy: true,
    };
  }
  if (input.hayRondaSiguiente) {
    return {
      activarRondaSiguiente: input.rondaSiguienteTieneUpcoming,
      recalcularAcumulado: false,
      earlyReturnLegacy: true,
    };
  }
  return {
    activarRondaSiguiente: false,
    recalcularAcumulado: input.jornadaCompleta,
    earlyReturnLegacy: false,
  };
}

/**
 * Comportamiento CORREGIDO: nunca se salta el recálculo cuando la jornada
 * está completa o ya consolidó puntos, aunque exista ronda+1.
 */
export function planPostScoreCascade(
  input: PostScoreCascadeInput
): PostScoreCascadePlan {
  if (!input.rondaCompleta) {
    return {
      activarRondaSiguiente: false,
      recalcularAcumulado: input.jornadaYaConsolidada,
      earlyReturnLegacy: false,
    };
  }
  return {
    activarRondaSiguiente:
      input.hayRondaSiguiente && input.rondaSiguienteTieneUpcoming,
    recalcularAcumulado:
      input.jornadaCompleta || input.jornadaYaConsolidada,
    earlyReturnLegacy: false,
  };
}

/**
 * Simula el efecto de un plan sobre un acumulado en memoria.
 * Si no recalcula, conserva los puntos stale; si recalcula, aplica el total
 * derivado de marcadores + delta.
 */
export function applyCascadeToAcumulado(input: {
  plan: PostScoreCascadePlan;
  puntosStale: Record<string, number>;
  puntosDesdeMarcadores: Record<string, number>;
  deltas: Record<string, number>;
}): Record<string, number> {
  if (!input.plan.recalcularAcumulado) {
    return { ...input.puntosStale };
  }
  const next: Record<string, number> = {};
  const ids = new Set([
    ...Object.keys(input.puntosDesdeMarcadores),
    ...Object.keys(input.deltas),
    ...Object.keys(input.puntosStale),
  ]);
  for (const id of Array.from(ids)) {
    const partidos = Math.max(0, input.puntosDesdeMarcadores[id] ?? 0);
    const delta = Math.trunc(input.deltas[id] ?? 0);
    next[id] = Math.max(0, partidos + delta);
  }
  return next;
}
