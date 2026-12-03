import {
  applyCascadeToAcumulado,
  planPostScoreCascade,
  planPostScoreCascadeLegacy,
} from "./postScoreCascade";
import { computePuntosPorJugadorDesdePartidos } from "./puntosPorJugador";
import { computeRankingIndividualAcumuladoHasta } from "./rankingIndividualAcumulado";
import type { LigaInscripcion, LigaJornada, LigaJornadaPareja, LigaPartido } from "./types";

const EDDIE = "eddie";
const OSCAR = "oscar";
const OSMARA = "osmara";
const MONTSE = "montse";

function jugador(id: string, nombre: string) {
  return {
    id,
    nombre,
    email: null,
    telefono: null,
    genero: null,
    nivel: null,
    estado: "activo" as const,
    organizador_id: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

function pareja(
  id: string,
  jornadaId: string,
  j1: string,
  j2: string,
  n1: string,
  n2: string
): LigaJornadaPareja {
  return {
    id,
    jornada_id: jornadaId,
    jugador1_id: j1,
    jugador2_id: j2,
    jugador1: jugador(j1, n1),
    jugador2: jugador(j2, n2),
  };
}

function partido(
  id: string,
  jornadaId: string,
  p1: string,
  p2: string,
  s1: number,
  s2: number,
  ronda: number,
  estado: LigaPartido["estado"] = "completed"
): LigaPartido {
  return {
    id,
    jornada_id: jornadaId,
    pareja1_id: p1,
    pareja2_id: p2,
    score_pareja1: s1,
    score_pareja2: s2,
    set_scores: null,
    cancha: 1,
    hora_inicio: null,
    ronda,
    estado,
    fase: null,
    bracket_slot: null,
    liga_id: "liga-5ta",
    created_at: "2026-01-01T00:00:00Z",
  };
}

function jornada(
  numero: number,
  parejas: LigaJornadaPareja[],
  partidos: LigaPartido[]
): LigaJornada {
  return {
    id: `j${numero}`,
    liga_id: "liga-5ta",
    numero,
    estado: "completed",
    fecha: null,
    created_at: "2026-01-01T00:00:00Z",
    puntos_aplicados: true,
    parejas,
    partidos,
  };
}

function insc(
  id: string,
  nombre: string,
  puntos: number,
  delta = 0,
  motivo: string | null = null
): LigaInscripcion {
  return {
    id: `insc-${id}`,
    liga_id: "liga-5ta",
    jugador_id: id,
    puntos,
    puntos_heredados: 0,
    ingreso_jornada_numero: null,
    puntos_ajuste_motivo: motivo,
    puntos_ajuste_at: motivo ? "2026-11-27T00:00:00Z" : null,
    puntos_ajuste_delta: delta,
    jugador: jugador(id, nombre),
  };
}

/** J4 cerrada: 5 rondas completed. Edición de R1 con ronda+1 ya completed (no upcoming). */
function buildJornada4(scoreP4a: number, scoreP4b: number) {
  const parejas = [
    pareja("p4a", "j4", OSCAR, OSMARA, "Oscar Limon", "Osmara"),
    pareja("p4b", "j4", MONTSE, EDDIE, "Montse C", "Eddie R."),
  ];
  const partidos = [
    partido("j4r1", "j4", "p4a", "p4b", scoreP4a, scoreP4b, 1),
    partido("j4r2", "j4", "p4a", "p4b", 6, 0, 2),
    partido("j4r3", "j4", "p4b", "p4a", 4, 3, 3),
    partido("j4r4", "j4", "p4b", "p4a", 3, 5, 4),
    partido("j4r5", "j4", "p4a", "p4b", 6, 1, 5),
  ];
  return { jornada: jornada(4, parejas, partidos), parejas, partidos };
}

describe("postScoreCascade — regresión J4 R1 jornada ya cerrada", () => {
  const j4ClosedInput = {
    rondaCompleta: true,
    hayRondaSiguiente: true, // ronda 2 existe
    rondaSiguienteTieneUpcoming: false, // ya completed, no upcoming
    jornadaCompleta: true,
    jornadaYaConsolidada: true,
  };

  it("LEGACY: early-return exacto tras nextRonda; no recalcula; no reabre rondas completed", () => {
    const legacy = planPostScoreCascadeLegacy(j4ClosedInput);
    // Salida anticipada histórica: if (nextRonda?.length) { activate; return; }
    expect(legacy.earlyReturnLegacy).toBe(true);
    expect(legacy.recalcularAcumulado).toBe(false);
    // El UPDATE solo toca estado='upcoming' → 0 filas si ronda+1 ya completed
    expect(legacy.activarRondaSiguiente).toBe(false);
  });

  it("LEGACY habría intentado activar si ronda+1 estuviera upcoming (escenario de jornada en curso)", () => {
    const legacy = planPostScoreCascadeLegacy({
      ...j4ClosedInput,
      jornadaYaConsolidada: false,
      jornadaCompleta: false,
      rondaSiguienteTieneUpcoming: true,
    });
    expect(legacy.earlyReturnLegacy).toBe(true);
    expect(legacy.activarRondaSiguiente).toBe(true);
    expect(legacy.recalcularAcumulado).toBe(false);
  });

  it("CORREGIDO: recalcula aunque exista ronda+1; no inventa reopen de completed", () => {
    const fixed = planPostScoreCascade(j4ClosedInput);
    expect(fixed.earlyReturnLegacy).toBe(false);
    expect(fixed.recalcularAcumulado).toBe(true);
    expect(fixed.activarRondaSiguiente).toBe(false);
  });

  it("escenario que faltaba en pruebas: editar R1 de jornada completed con R2..R5 ya cerradas", () => {
    // Las pruebas previas solo cubrían cierre de última ronda (sin nextRonda).
    const cierreUltimaRonda = planPostScoreCascadeLegacy({
      rondaCompleta: true,
      hayRondaSiguiente: false,
      rondaSiguienteTieneUpcoming: false,
      jornadaCompleta: true,
      jornadaYaConsolidada: false,
    });
    expect(cierreUltimaRonda.earlyReturnLegacy).toBe(false);
    expect(cierreUltimaRonda.recalcularAcumulado).toBe(true);

    const edicionIntermedia = planPostScoreCascadeLegacy(j4ClosedInput);
    expect(edicionIntermedia.earlyReturnLegacy).toBe(true);
    expect(edicionIntermedia.recalcularAcumulado).toBe(false);
  });

  it("reproduce 85→80: marcador vigente 6-1 con cascade legacy vs corregida", () => {
    // Stale: atribución invertida (Eddie 6, Oscar 1) en J4R1
    const stale = {
      [EDDIE]: 85,
      [OSCAR]: 68,
      [OSMARA]: 83,
      [MONTSE]: 46,
    };
    const deltas = {
      [EDDIE]: 0,
      [OSCAR]: 0,
      [OSMARA]: 0,
      [MONTSE]: -3,
    };

    const { partidos, parejas } = buildJornada4(6, 1); // vigente correcto
    const desdeMarcadores = Object.fromEntries(
      computePuntosPorJugadorDesdePartidos(partidos, parejas)
    );
    // Solo J4 en este micro-fixture: Eddie 1+0+4+3+1=9 · Oscar 6+6+3+5+6=26
    expect(desdeMarcadores[EDDIE]).toBe(9);
    expect(desdeMarcadores[OSCAR]).toBe(26);

    const afterLegacy = applyCascadeToAcumulado({
      plan: planPostScoreCascadeLegacy(j4ClosedInput),
      puntosStale: stale,
      puntosDesdeMarcadores: {
        [EDDIE]: 80,
        [OSCAR]: 73,
        [OSMARA]: 83,
        [MONTSE]: 49,
      },
      deltas,
    });
    expect(afterLegacy[EDDIE]).toBe(85);
    expect(afterLegacy[OSCAR]).toBe(68);

    const afterFixed = applyCascadeToAcumulado({
      plan: planPostScoreCascade(j4ClosedInput),
      puntosStale: stale,
      puntosDesdeMarcadores: {
        [EDDIE]: 80,
        [OSCAR]: 73,
        [OSMARA]: 83,
        [MONTSE]: 49,
      },
      deltas,
    });
    expect(afterFixed[EDDIE]).toBe(80);
    expect(afterFixed[OSCAR]).toBe(73);
    expect(afterFixed[OSMARA]).toBe(83);
    expect(afterFixed[MONTSE]).toBe(46); // 49 + (-3)
  });

  it("con la corrección: cuatro jugadores, acumulado y rondas completed intactas", () => {
    const { jornada: j4, partidos } = buildJornada4(6, 1);
    expect(partidos.every((p) => p.estado === "completed")).toBe(true);
    expect(j4.estado).toBe("completed");
    expect(j4.puntos_aplicados).toBe(true);

    const plan = planPostScoreCascade(j4ClosedInput);
    expect(plan.recalcularAcumulado).toBe(true);
    expect(plan.activarRondaSiguiente).toBe(false);

    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [j4],
      hastaNumero: 4,
      inscripciones: [
        insc(EDDIE, "Eddie R.", 85),
        insc(OSCAR, "Oscar Limon", 68),
        insc(OSMARA, "Osmara", 83, 0, "CORRECCIÓN"),
        insc(MONTSE, "Montse C", 46, -3, "INASISTENCIA"),
      ],
    });
    expect(rows.find((r) => r.jugadorId === EDDIE)?.puntos).toBe(9);
    expect(rows.find((r) => r.jugadorId === OSCAR)?.puntos).toBe(26);
    expect(rows.find((r) => r.jugadorId === OSMARA)?.puntos).toBe(26);
    // Montse 1+0+4+3+1=9; delta INASISTENCIA -3 → 6
    expect(rows.find((r) => r.jugadorId === MONTSE)?.puntosPartidos).toBe(9);
    expect(rows.find((r) => r.jugadorId === MONTSE)?.puntos).toBe(6);
    expect(j4.partidos?.map((p) => p.estado)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
  });
});

describe("postScoreCascade — fallo de recálculo, reintento y ediciones sucesivas", () => {
  const closed = {
    rondaCompleta: true,
    hayRondaSiguiente: true,
    rondaSiguienteTieneUpcoming: false,
    jornadaCompleta: true,
    jornadaYaConsolidada: true,
  };

  it("si el recálculo falla tras guardar, el ranking publicado no usa el acumulado stale", () => {
    const plan = planPostScoreCascade(closed);
    expect(plan.recalcularAcumulado).toBe(true);

    // Marcador ya persistido 6-1; insc.puntos aún stale porque recalcular lanzó.
    const staleInsc = [
      insc(EDDIE, "Eddie R.", 85),
      insc(OSCAR, "Oscar Limon", 68),
      insc(OSMARA, "Osmara", 83, 0, "CORRECCIÓN"),
      insc(MONTSE, "Montse C", 46, -3, "INASISTENCIA"),
    ];
    const { jornada: j4 } = buildJornada4(6, 1);
    const published = computeRankingIndividualAcumuladoHasta({
      jornadas: [j4],
      hastaNumero: 4,
      inscripciones: staleInsc,
    });
    // Fuente publicada = marcadores + delta, no insc.puntos
    expect(published.find((r) => r.jugadorId === EDDIE)?.puntos).toBe(9);
    expect(published.find((r) => r.jugadorId === OSCAR)?.puntos).toBe(26);
  });

  it("reintento del recálculo alinea insc.puntos con el último marcador", () => {
    const afterFail = applyCascadeToAcumulado({
      plan: { ...planPostScoreCascade(closed), recalcularAcumulado: false },
      puntosStale: { [EDDIE]: 85, [OSCAR]: 68 },
      puntosDesdeMarcadores: { [EDDIE]: 80, [OSCAR]: 73 },
      deltas: { [EDDIE]: 0, [OSCAR]: 0 },
    });
    expect(afterFail[EDDIE]).toBe(85);

    const afterRetry = applyCascadeToAcumulado({
      plan: planPostScoreCascade(closed),
      puntosStale: afterFail,
      puntosDesdeMarcadores: { [EDDIE]: 80, [OSCAR]: 73 },
      deltas: { [EDDIE]: 0, [OSCAR]: 0 },
    });
    expect(afterRetry[EDDIE]).toBe(80);
    expect(afterRetry[OSCAR]).toBe(73);
  });

  it("dos ediciones sucesivas del mismo partido: prevalece el último marcador una sola vez", () => {
    const first = buildJornada4(1, 6); // invertido
    const second = buildJornada4(6, 1); // vigente final

    const pts1 = Object.fromEntries(
      computePuntosPorJugadorDesdePartidos(first.partidos, first.parejas)
    );
    const pts2 = Object.fromEntries(
      computePuntosPorJugadorDesdePartidos(second.partidos, second.parejas)
    );

    expect(pts1[EDDIE]).toBe(14); // 6+0+4+3+1
    expect(pts2[EDDIE]).toBe(9); // 1+0+4+3+1

    let acumulado = applyCascadeToAcumulado({
      plan: planPostScoreCascade(closed),
      puntosStale: { [EDDIE]: 0, [OSCAR]: 0 },
      puntosDesdeMarcadores: {
        [EDDIE]: 71 + pts1[EDDIE],
        [OSCAR]: 47 + pts1[OSCAR],
      },
      deltas: { [EDDIE]: 0, [OSCAR]: 0 },
    });
    expect(acumulado[EDDIE]).toBe(85);

    acumulado = applyCascadeToAcumulado({
      plan: planPostScoreCascade(closed),
      puntosStale: acumulado,
      puntosDesdeMarcadores: {
        [EDDIE]: 71 + pts2[EDDIE],
        [OSCAR]: 47 + pts2[OSCAR],
      },
      deltas: { [EDDIE]: 0, [OSCAR]: 0 },
    });
    expect(acumulado[EDDIE]).toBe(80);
    expect(acumulado[OSCAR]).toBe(73);
    // Una sola aportación por partido: no 85+9
    expect(acumulado[EDDIE]).not.toBe(85 + 9);
  });

  it("la jornada permanece completed tras editar R1 (estado de rondas)", () => {
    const { jornada: j4, partidos } = buildJornada4(6, 1);
    const plan = planPostScoreCascade(closed);
    expect(plan.activarRondaSiguiente).toBe(false);
    expect(j4.estado).toBe("completed");
    expect(partidos.every((p) => p.ronda >= 1 && p.estado === "completed")).toBe(
      true
    );
  });
});
