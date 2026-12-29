type FlexPublicMatchScore = {
  ronda: number;
  score_pareja1: number | null;
  score_pareja2: number | null;
};

type FlexPublicJornadaLive = {
  numero: number;
  estado: string;
  partidos?: ReadonlyArray<unknown> | null;
};

/** Ronda en juego: la primera con algún partido sin marcador, o la última generada. */
export function flexPublicFocusRound(
  partidos: ReadonlyArray<FlexPublicMatchScore>
): number | null {
  const rounds = Array.from(new Set(partidos.map((partido) => partido.ronda))).sort(
    (a, b) => a - b
  );
  return (
    rounds.find((ronda) =>
      partidos
        .filter((partido) => partido.ronda === ronda)
        .some(
          (partido) =>
            partido.score_pareja1 == null || partido.score_pareja2 == null
        )
    ) ??
    rounds[rounds.length - 1] ??
    null
  );
}

/**
 * Jornada que la vista pública debe seguir:
 * la que está en curso, o la más reciente todavía abierta que ya tiene partidos.
 */
export function flexPublicLiveJornadaNumero(
  jornadas: ReadonlyArray<FlexPublicJornadaLive>
): number | null {
  const sorted = jornadas.slice().sort((a, b) => a.numero - b.numero);
  const active = sorted.find((jornada) => jornada.estado === "in_progress");
  if (active) return active.numero;
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const jornada = sorted[index];
    if (
      jornada.estado !== "completed" &&
      (jornada.partidos?.length ?? 0) > 0
    ) {
      return jornada.numero;
    }
  }
  return null;
}

/** Solo avanza hacia adelante, y solo si esta página abrió siguiendo la jornada en juego. */
export function shouldFollowFlexPublicJornada(input: {
  followingLive: boolean;
  viewedNumero: number;
  liveNumero: number | null;
}): boolean {
  return (
    input.followingLive &&
    input.liveNumero != null &&
    input.liveNumero > input.viewedNumero
  );
}
