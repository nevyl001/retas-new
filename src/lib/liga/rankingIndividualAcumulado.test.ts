import { computeRankingIndividualAcumuladoHasta } from "./rankingIndividualAcumulado";
import type { LigaInscripcion, LigaJornada, LigaJornadaPareja, LigaPartido } from "./types";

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
  s1: number | null,
  s2: number | null,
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
    ronda: 1,
    estado,
    fase: null,
    bracket_slot: null,
    liga_id: "liga-1",
    created_at: "2026-01-01T00:00:00Z",
  };
}

function jornada(
  numero: number,
  estado: LigaJornada["estado"],
  parejas: LigaJornadaPareja[],
  partidos: LigaPartido[]
): LigaJornada {
  return {
    id: `j${numero}`,
    liga_id: "liga-1",
    numero,
    estado,
    fecha: null,
    created_at: "2026-01-01T00:00:00Z",
    puntos_aplicados: estado === "completed",
    parejas,
    partidos,
  };
}

function insc(
  jugadorId: string,
  nombre: string,
  opts: {
    puntos: number;
    heredados?: number;
    ingreso?: number | null;
    ajuste?: string | null;
    ajusteAt?: string | null;
    ajusteDelta?: number;
  }
): LigaInscripcion {
  return {
    id: `insc-${jugadorId}`,
    liga_id: "liga-1",
    jugador_id: jugadorId,
    puntos: opts.puntos,
    puntos_heredados: opts.heredados ?? 0,
    ingreso_jornada_numero: opts.ingreso ?? null,
    puntos_ajuste_motivo: opts.ajuste ?? null,
    puntos_ajuste_at: opts.ajusteAt ?? null,
    puntos_ajuste_delta: opts.ajusteDelta ?? 0,
    jugador: jugador(jugadorId, nombre),
  };
}

const A = "jug-a";
const B = "jug-b";
const C = "jug-c";
const D = "jug-d";
const E = "jug-e"; // Eduardo-like

describe("computeRankingIndividualAcumuladoHasta — ajustes oficiales", () => {
  const j1Parejas = [
    pareja("p1", "j1", A, B, "Ana", "Beto"),
    pareja("p2", "j1", C, D, "Carla", "Diego"),
  ];
  const j1Partidos = [
    partido("m1", "j1", "p1", "p2", 6, 3),
    partido("m2", "j1", "p1", "p2", 6, 4),
  ];
  // Ana/Beto 12 · Carla/Diego 7
  const jornada1 = jornada(1, "completed", j1Parejas, j1Partidos);
  const jornada2Pendiente = jornada(
    2,
    "upcoming",
    [
      pareja("p3", "j2", A, C, "Ana", "Carla"),
      pareja("p4", "j2", B, D, "Beto", "Diego"),
    ],
    [
      partido("m3", "j2", "p3", "p4", null, null, "upcoming"),
      partido("m4", "j2", "p3", "p4", null, null, "upcoming"),
    ]
  );
  const jornada2Completa = jornada(
    2,
    "completed",
    [
      pareja("p3", "j2", A, C, "Ana", "Carla"),
      pareja("p4", "j2", B, D, "Beto", "Diego"),
    ],
    [
      partido("m3", "j2", "p3", "p4", 6, 2),
      partido("m4", "j2", "p3", "p4", 5, 6),
    ]
  );
  // J2: Ana/Carla 11 · Beto/Diego 8 → Ana 23, Beto 20, Carla 18, Diego 15

  it("1. jugador sin ajustes: insc.puntos = partidos en el corte vigente", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", { puntos: 12 }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(12);
    expect(rows.find((r) => r.jugadorId === A)?.puntosAjuste).toBe(0);
    expect(rows.find((r) => r.jugadorId === A)?.puntosAjusteMotivo).toBeNull();
  });

  it("2. penalización por inasistencia: aplica delta solo a su destinatario (Eduardo L)", () => {
    const eduardoJ1 = jornada(
      1,
      "completed",
      [
        pareja("pe1", "j1", E, A, "Eduardo L", "Ana"),
        pareja("pe2", "j1", B, C, "Beto", "Carla"),
      ],
      [
        partido("me1", "j1", "pe1", "pe2", 6, 2),
        partido("me2", "j1", "pe1", "pe2", 6, 3),
        partido("me3", "j1", "pe1", "pe2", 6, 4),
        partido("me4", "j1", "pe1", "pe2", 6, 2),
        partido("me5", "j1", "pe1", "pe2", 5, 6),
      ]
    );
    // Eduardo games: 6+6+6+6+5 = 29 brutos; oficial con INASISTENCIA = 14 → delta -15
    const j2 = jornada(
      2,
      "upcoming",
      [
        pareja("pe3", "j2", E, B, "Eduardo L", "Beto"),
        pareja("pe4", "j2", A, C, "Ana", "Carla"),
      ],
      [partido("me6", "j2", "pe3", "pe4", null, null, "upcoming")]
    );
    const inscs = [
      insc(E, "Eduardo L", {
        puntos: 14,
        ajuste: "INASISTENCIA",
        ajusteAt: "2026-11-01T12:00:00Z",
        ajusteDelta: -15,
      }),
      insc(A, "Ana", { puntos: 29 }),
      insc(B, "Beto", { puntos: 17 }),
      insc(C, "Carla", { puntos: 17 }),
    ];
    const rowsJ1 = computeRankingIndividualAcumuladoHasta({
      jornadas: [eduardoJ1, j2],
      hastaNumero: 1,
      inscripciones: inscs,
    });
    const eduJ1 = rowsJ1.find((r) => r.jugadorId === E)!;
    expect(eduJ1.puntosPartidos).toBe(29);
    expect(eduJ1.puntos).toBe(14);
    expect(eduJ1.puntosAjuste).toBe(-15);
    expect(rowsJ1.find((r) => r.jugadorId === A)?.puntos).toBe(29);
    expect(eduJ1.puntosAjusteMotivo).toBe("INASISTENCIA");
    expect(eduJ1.posicion).not.toBe(1);

    const rowsJ2 = computeRankingIndividualAcumuladoHasta({
      jornadas: [eduardoJ1, j2],
      hastaNumero: 2,
      inscripciones: inscs,
    });
    const eduJ2 = rowsJ2.find((r) => r.jugadorId === E)!;
    expect(eduJ2.puntos).toBe(14);
    expect(rowsJ2[0]?.jugadorId).not.toBe(E);
  });

  it("3. bonificación oficial: delta positivo sobre partidos", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1],
      hastaNumero: 1,
      inscripciones: [
        insc(A, "Ana", {
          puntos: 15,
          ajuste: "BONIFICACIÓN",
          ajusteDelta: 3,
        }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(15);
    expect(rows.find((r) => r.jugadorId === A)?.puntosAjuste).toBe(3);
    expect(rows[0]?.jugadorId).toBe(A);
  });

  it("4. ajuste administrativo absoluto sin inventar delta en cortes históricos posteriores", () => {
    // J1+J2 completed. Delta vigente = -3 (20 oficial sobre 23 de partidos).
    // Corte histórico J1: no se inventa el ajuste (ledger sin jornada).
    const inscs = [
      insc(A, "Ana", {
        puntos: 20,
        ajuste: "AJUSTE ADMIN",
        ajusteDelta: -3,
      }),
      insc(B, "Beto", { puntos: 20 }),
      insc(C, "Carla", { puntos: 18 }),
      insc(D, "Diego", { puntos: 15 }),
    ];
    const hist = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Completa],
      hastaNumero: 1,
      inscripciones: inscs,
    });
    expect(hist.find((r) => r.jugadorId === A)?.puntos).toBe(12);
    expect(hist.find((r) => r.jugadorId === A)?.puntosAjusteMotivo).toBeNull();

    const vigente = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Completa],
      hastaNumero: 2,
      inscripciones: inscs,
    });
    expect(vigente.find((r) => r.jugadorId === A)?.puntos).toBe(20);
    expect(vigente.find((r) => r.jugadorId === A)?.puntosAjuste).toBe(-3);
    expect(vigente.find((r) => r.jugadorId === A)?.puntosAjusteMotivo).toBe(
      "AJUSTE ADMIN"
    );
  });

  it("5. sustitución con puntos heredados en el corte vigente", () => {
    const S = "jug-s";
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: [
        insc(S, "Sustituto", { puntos: 12, heredados: 12, ingreso: 2 }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
      sustituciones: [
        { fromJugadorId: A, toJugadorId: S, jornadaEfectivaNumero: 2 },
      ],
    });
    expect(rows.find((r) => r.jugadorId === S)?.puntos).toBe(12);
    expect(rows.find((r) => r.jugadorId === A)).toBeUndefined();
  });

  it("6. ajuste vigente en corte que ya incluye la única jornada completed", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 1,
      inscripciones: [
        insc(A, "Ana", {
          puntos: 10,
          ajuste: "INASISTENCIA",
          ajusteDelta: -2,
        }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(10);
  });

  it("7. ajuste no se aplica retroactivamente si hay completed posteriores (sin jornada en ledger)", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Completa],
      hastaNumero: 1,
      inscripciones: [
        insc(A, "Ana", {
          puntos: 5,
          ajuste: "PENALIZACIÓN TARDÍA",
          ajusteDelta: -18,
        }),
        insc(B, "Beto", { puntos: 20 }),
        insc(C, "Carla", { puntos: 18 }),
        insc(D, "Diego", { puntos: 15 }),
      ],
    });
    // Histórico J1: solo partidos (12), sin inventar el ajuste actual
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(12);
  });

  it("8. jornada pendiente sin partidos cerrados conserva total oficial", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", { puntos: 12 }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntosJornada).toBe(0);
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(12);
  });

  it("8b. jornada en curso suma en vivo cada ronda completed", () => {
    const jornada2EnCurso = jornada(
      2,
      "in_progress",
      [
        pareja("p3", "j2", A, C, "Ana", "Carla"),
        pareja("p4", "j2", B, D, "Beto", "Diego"),
      ],
      [
        partido("m3", "j2", "p3", "p4", 6, 2, "completed"),
        partido("m4", "j2", "p3", "p4", null, null, "in_progress"),
      ]
    );
    // Ronda 1 cerrada: Ana/Carla 6 · Beto/Diego 2
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2EnCurso],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", { puntos: 12 }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntosJornada).toBe(6);
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(18);
    expect(rows.find((r) => r.jugadorId === B)?.puntosJornada).toBe(2);
    expect(rows.find((r) => r.jugadorId === B)?.puntos).toBe(14);
    expect(rows.find((r) => r.jugadorId === C)?.puntos).toBe(13);
    expect(rows.find((r) => r.jugadorId === D)?.puntos).toBe(9);
    expect(rows[0]?.jugadorId).toBe(A);
  });

  it("9. jornada completada suma partidos y respeta insc.puntos del corte", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Completa],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", { puntos: 23 }),
        insc(B, "Beto", { puntos: 20 }),
        insc(C, "Carla", { puntos: 18 }),
        insc(D, "Diego", { puntos: 15 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntosPartidos).toBe(23);
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(23);
    expect(rows.find((r) => r.jugadorId === A)?.puntosJornada).toBe(11);
  });

  it("10. posiciones siguen puntos oficiales (penalizado no lidera)", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1],
      hastaNumero: 1,
      inscripciones: [
        insc(A, "Ana", {
          puntos: 5,
          ajuste: "INASISTENCIA",
          ajusteDelta: -7,
        }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    expect(rows[0]?.jugadorId).toBe(B);
    expect(rows.find((r) => r.jugadorId === A)?.posicion).toBeGreaterThan(1);
  });

  it("11. no duplica herencia ni ajuste", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", {
          puntos: 15,
          heredados: 5,
          ajuste: "BONO",
          ajusteDelta: -2,
        }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        insc(D, "Diego", { puntos: 7 }),
      ],
    });
    const ana = rows.find((r) => r.jugadorId === A)!;
    expect(ana.puntosPartidos).toBe(12);
    expect(ana.puntosHeredados).toBe(5);
    expect(ana.puntos).toBe(15);
    expect(ana.puntosAjuste).toBe(-2); // (12+5) + (-2)
  });

  it("12. coherencia tabla/podio: partidos + herencia + delta", () => {
    const inscs = [
      insc(A, "Ana", {
        puntos: 14,
        ajuste: "INASISTENCIA",
        ajusteDelta: 2,
      }),
      insc(B, "Beto", { puntos: 12 }),
      insc(C, "Carla", { puntos: 7 }),
      insc(D, "Diego", { puntos: 7 }),
    ];
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: inscs,
    });
    expect(rows.find((r) => r.jugadorId === A)?.puntos).toBe(14); // 12+2
    expect(rows.find((r) => r.jugadorId === B)?.puntos).toBe(12);
  });

  it("insc.puntos desfasado sin delta se reconstruye desde marcadores", () => {
    const rows = computeRankingIndividualAcumuladoHasta({
      jornadas: [jornada1, jornada2Pendiente],
      hastaNumero: 2,
      inscripciones: [
        insc(A, "Ana", { puntos: 12 }),
        insc(B, "Beto", { puntos: 12 }),
        insc(C, "Carla", { puntos: 7 }),
        // Stale: guardado 5 tras editar marcador; partidos vigentes = 7
        insc(D, "Diego", { puntos: 5 }),
      ],
    });
    expect(rows.find((r) => r.jugadorId === D)?.puntosPartidos).toBe(7);
    expect(rows.find((r) => r.jugadorId === D)?.puntos).toBe(7);
  });

  it("Eddie R. Liga 5ta: 26+24+21+9 = 80; ajuste ajeno no lo mueve; reabrir/cerrar idempotente", () => {
    const eddie = "eddie";
    const diego = "diego";
    const julio = "julio";
    const osmara = "osmara";
    const montse = "montse";
    const oscar = "oscar";
    const patricia = "patricia";

    const j1 = jornada(
      1,
      "completed",
      [
        pareja("p1a", "j1", eddie, osmara, "Eddie R.", "Osmara"),
        pareja("p1b", "j1", oscar, patricia, "Oscar Limon", "Patricia Hdz"),
      ],
      [
        partido("j1r1", "j1", "p1a", "p1b", 5, 0),
        partido("j1r2", "j1", "p1a", "p1b", 6, 0),
        partido("j1r3", "j1", "p1a", "p1b", 4, 0),
        partido("j1r4", "j1", "p1a", "p1b", 2, 0),
        partido("j1r5", "j1", "p1a", "p1b", 4, 0),
      ]
    );
    const j2 = jornada(
      2,
      "completed",
      [
        pareja("p2a", "j2", eddie, julio, "Eddie R.", "Julio Hdz"),
        pareja("p2b", "j2", diego, montse, "Diego Esparza", "Montse C"),
      ],
      [
        partido("j2r1", "j2", "p2a", "p2b", 6, 0),
        partido("j2r2", "j2", "p2a", "p2b", 5, 0),
        partido("j2r3", "j2", "p2a", "p2b", 6, 0),
        partido("j2r4", "j2", "p2a", "p2b", 4, 0),
        partido("j2r5", "j2", "p2a", "p2b", 3, 0),
      ]
    );
    const j3 = jornada(
      3,
      "completed",
      [
        pareja("p3a", "j3", eddie, diego, "Eddie R.", "Diego Esparza"),
        pareja("p3b", "j3", julio, osmara, "Julio Hdz", "Osmara"),
      ],
      [
        partido("j3r1", "j3", "p3a", "p3b", 6, 0),
        partido("j3r2", "j3", "p3a", "p3b", 6, 0),
        partido("j3r3", "j3", "p3a", "p3b", 4, 0),
        partido("j3r4", "j3", "p3a", "p3b", 5, 0),
        partido("j3r5", "j3", "p3a", "p3b", 5, 0),
      ]
    );
    // J4 R1: marcador vigente Oscar 6 – Eddie 1 (antes invertido → Eddie stale 85)
    const j4 = jornada(
      4,
      "completed",
      [
        pareja("p4a", "j4", oscar, osmara, "Oscar Limon", "Osmara"),
        pareja("p4b", "j4", montse, eddie, "Montse C", "Eddie R."),
      ],
      [
        partido("j4r1", "j4", "p4a", "p4b", 6, 1),
        partido("j4r2", "j4", "p4a", "p4b", 0, 0),
        partido("j4r3", "j4", "p4b", "p4a", 4, 0),
        partido("j4r4", "j4", "p4b", "p4a", 3, 0),
        partido("j4r5", "j4", "p4a", "p4b", 0, 1),
      ]
    );

    const inscs = [
      // Stale guardados tras editar J4R1 sin recalcular (Eddie +5 / Oscar -5)
      insc(eddie, "Eddie R.", { puntos: 85 }),
      insc(diego, "Diego Esparza", { puntos: 90 }),
      insc(patricia, "Patricia Hdz", { puntos: 80 }),
      insc(oscar, "Oscar Limon", { puntos: 68 }),
      insc(osmara, "Osmara", {
        puntos: 83,
        ajuste: "CORRECCIÓN",
        ajusteDelta: 0,
      }),
      insc(julio, "Julio Hdz", {
        puntos: 69,
        ajuste: "INASISTENCIA",
        ajusteDelta: -15,
      }),
      insc(montse, "Montse C", {
        puntos: 46,
        ajuste: "INASISTENCIA",
        ajusteDelta: -3,
      }),
    ];

    const once = computeRankingIndividualAcumuladoHasta({
      jornadas: [j1, j2, j3, j4],
      hastaNumero: 4,
      inscripciones: inscs,
    });
    const twice = computeRankingIndividualAcumuladoHasta({
      jornadas: [j1, j2, j3, j4],
      hastaNumero: 4,
      inscripciones: inscs,
    });

    const eddieRow = once.find((r) => r.jugadorId === eddie)!;
    expect(eddieRow.puntosPartidos).toBe(80); // 21+24+26+9
    expect(eddieRow.puntos).toBe(80);
    expect(eddieRow.puntosAjuste).toBe(0);
    expect(eddieRow.puntosAjusteMotivo).toBeNull();
    expect(once.find((r) => r.jugadorId === diego)?.puntos).toBe(
      once.find((r) => r.jugadorId === diego)?.puntosPartidos
    );
    expect(once.find((r) => r.jugadorId === patricia)?.puntos).toBe(
      once.find((r) => r.jugadorId === patricia)?.puntosPartidos
    );
    expect(once.find((r) => r.jugadorId === osmara)?.puntosAjusteMotivo).toBe(
      "CORRECCIÓN"
    );
    expect(once.find((r) => r.jugadorId === julio)?.puntosAjuste).toBe(-15);
    // Empate a 80: desempate estable por nombre (Eddie R. antes que Patricia Hdz)
    const empate = computeRankingIndividualAcumuladoHasta({
      jornadas: [j1, j2, j3, j4],
      hastaNumero: 4,
      inscripciones: [
        ...inscs.filter((i) => i.jugador_id !== patricia),
        insc(patricia, "Patricia Hdz", {
          puntos: 999,
          ajusteDelta: 80 - 0,
        }),
      ],
    });
    // Patricia sin partidos en este fixture + delta 80; Eddie 80 de marcadores
    const empatados = empate.filter((r) => r.puntos === 80);
    expect(empatados.map((r) => r.nombre)).toEqual([
      "Eddie R.",
      "Patricia Hdz",
    ]);
    expect(twice.find((r) => r.jugadorId === eddie)?.puntos).toBe(80);
  });
});
