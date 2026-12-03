/**
 * Tras guardar un marcador en liga individual rotativa, decide si hay que
 * reconstruir `liga_inscripciones.puntos` desde los partidos vigentes.
 *
 * Bug histórico: si existía una ronda siguiente, updateScore retornaba sin
 * recalcular — editar una ronda intermedia de una jornada ya cerrada dejaba
 * el acumulado stale (p. ej. Eddie 85 vs 80).
 */
export function shouldRecalcularPuntosTrasMarcador(input: {
  rondaCompleta: boolean;
  jornadaCompleta: boolean;
  jornadaYaConsolidada: boolean;
}): boolean {
  if (!input.rondaCompleta) {
    return input.jornadaYaConsolidada;
  }
  return input.jornadaCompleta || input.jornadaYaConsolidada;
}
