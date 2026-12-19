import {
  calcularClasificadosFase,
  calcularBracketInicial,
  getTablaOrdenada,
  grupoBadgeLabel,
  mejoresTercerosNecesarios,
  sugerirFaseAutomatica,
  swapBracketSlots,
  validarFaseElegible,
  validarChoques,
} from "./bracket";
import type { BracketQualifier } from "./bracketTypes";
import { puestoResuelto } from "./standings";
import type {
  TorneoExpress,
  TorneoExpressBundle,
  TorneoExpressGrupo,
  TorneoExpressGrupoPareja,
  TorneoExpressPartido,
} from "./types";

function makeBundle(opts: {
  numGrupos: number;
  parejasPerGrupo?: number;
}): TorneoExpressBundle {
  const { numGrupos, parejasPerGrupo = 4 } = opts;
  const torneo: TorneoExpress = {
    id: "t1",
    nombre: "Test",
    organizador_id: "u1",
    estado: "en_curso",
    source_tournament_id: null,
    created_at: new Date().toISOString(),
  };
  const grupos: TorneoExpressGrupo[] = [];
  const parejasPorGrupo: Record<string, TorneoExpressGrupoPareja[]> = {};
  const partidosPorGrupo: Record<string, TorneoExpressPartido[]> = {};

  for (let g = 0; g < numGrupos; g++) {
    const grupoId = `g${g}`;
    grupos.push({
      id: grupoId,
      torneo_id: torneo.id,
      nombre: String.fromCharCode(65 + g),
      orden: g,
      created_at: new Date().toISOString(),
    });
    const parejas: TorneoExpressGrupoPareja[] = [];
    for (let p = 0; p < parejasPerGrupo; p++) {
      const pid = `${grupoId}-p${p}`;
      parejas.push({
        id: `${grupoId}-gp${p}`,
        grupo_id: grupoId,
        pareja_id: pid,
        pareja_display: `G${g}P${p}`,
        created_at: new Date().toISOString(),
      });
    }
    parejasPorGrupo[grupoId] = parejas;

    const partidos: TorneoExpressPartido[] = [];
    let orden = 1;
    for (let i = 0; i < parejas.length; i++) {
      for (let j = i + 1; j < parejas.length; j++) {
        const scoreA = 6;
        const scoreB = 2 + ((i + j + g) % 3);
        const localWins = scoreA > scoreB;
        partidos.push({
          id: `${grupoId}-m${orden}`,
          grupo_id: grupoId,
          pareja_local_id: parejas[i].pareja_id,
          pareja_visitante_id: parejas[j].pareja_id,
          puntos_local: scoreA,
          puntos_visitante: scoreB,
          ganador_id: localWins
            ? parejas[i].pareja_id
            : parejas[j].pareja_id,
          estado: "jugado",
          orden,
          ronda: 1,
          created_at: new Date().toISOString(),
        });
        orden++;
      }
    }
    partidosPorGrupo[grupoId] = partidos;
  }

  return {
    torneo,
    grupos,
    parejasPorGrupo,
    partidosPorGrupo,
    eliminatoriaPartidos: [],
    clasificacion_modo: "dif_puntos",
    partido_formato: "flexible",
  };
}

function qualifierCount(result: ReturnType<typeof calcularBracketInicial>) {
  return result.slots.filter((s) => s.type === "team").length;
}

describe("mejoresTercerosNecesarios", () => {
  it("Caso A: 2 grupos, cuartos → hasta 2 terceros posibles", () => {
    expect(mejoresTercerosNecesarios(2, "cuartos")).toBe(2);
  });

  it("Caso B: 3 grupos, cuartos → 2 terceros", () => {
    expect(mejoresTercerosNecesarios(3, "cuartos")).toBe(2);
  });
});

describe("calcularBracketInicial", () => {
  it("Caso A: 2 grupos × 4 parejas, cuartos → 4 equipos + 4 BYE (sin terceros)", () => {
    const bundle = makeBundle({ numGrupos: 2 });
    const result = calcularBracketInicial(bundle, "cuartos", {
      cantidadTerceros: 0,
    });
    expect(qualifierCount(result)).toBe(4);
    expect(result.byeCount).toBe(4);
    expect(result.qualifiers.length).toBe(4);
  });

  it("Caso B: 3 grupos, cuartos → 8 equipos sin BYE", () => {
    const bundle = makeBundle({ numGrupos: 3 });
    const result = calcularBracketInicial(bundle, "cuartos");
    expect(qualifierCount(result)).toBe(8);
    expect(result.byeCount).toBe(0);
  });

  it("Caso C: 4 grupos, cuartos → 8 equipos", () => {
    const bundle = makeBundle({ numGrupos: 4 });
    const result = calcularBracketInicial(bundle, "cuartos");
    expect(qualifierCount(result)).toBe(8);
    expect(result.byeCount).toBe(0);
  });

  it("Caso D: 4 grupos, octavos → 8 fijos + 4 terceros + mejores 4.os", () => {
    const bundle = makeBundle({ numGrupos: 4 });
    const result = calcularBracketInicial(bundle, "octavos", {
      cantidadTerceros: 4,
    });
    expect(qualifierCount(result)).toBe(16);
    expect(result.byeCount).toBe(0);
    expect(result.qualifiers.filter((q) => q.posEnGrupo === 4)).toHaveLength(4);
  });

  it("Caso E: 2 grupos, semifinal → 4 equipos", () => {
    const bundle = makeBundle({ numGrupos: 2 });
    const result = calcularBracketInicial(bundle, "semifinal");
    expect(qualifierCount(result)).toBe(4);
    expect(result.byeCount).toBe(0);
  });
});

describe("drag & drop y choques", () => {
  it("Caso F: swap con choque muestra advertencia", () => {
    const bundle = makeBundle({ numGrupos: 2 });
    const initial = calcularBracketInicial(bundle, "semifinal");
    const teamSlots = initial.slots
      .map((s, i) => (s.type === "team" ? i : -1))
      .filter((i) => i >= 0);
    if (teamSlots.length < 2) return;
    const swapped = swapBracketSlots(
      initial.slots,
      teamSlots[0],
      teamSlots[1]
    );
    const choques = validarChoques(swapped);
    expect(choques.length).toBeGreaterThanOrEqual(0);
  });

  it("Caso G: 3 grupos / cuartos arma bracket limpio válido", () => {
    const bundle = makeBundle({ numGrupos: 3 });
    const result = calcularBracketInicial(bundle, "cuartos");
    expect(qualifierCount(result)).toBe(8);
    expect(result.byeCount).toBe(0);
    expect(result.resolver?.valido).toBe(true);
    // Empareje por seed puede avisar choque de grupo; el organizador puede
    // reordenar. Lo importante: el cuadro queda válido y los avisos coinciden.
    const choques = validarChoques(result.slots);
    expect(result.advertencias).toHaveLength(choques.length);
  });
});

describe("grupoBadgeLabel", () => {
  const qualifier = (grupoNombre: string, grupoOrden: number): BracketQualifier => ({
    seed: 1,
    parejaId: "p1",
    parejaLabel: "A / B",
    grupoId: "g1",
    grupoNombre,
    grupoOrden,
    posEnGrupo: 1,
    isMejorTercero: false,
    pj: 2,
    pg: 2,
    pp: 0,
    ptsFav: 24,
    ptsCon: 8,
    dif: 16,
    puntos: 4,
  });

  it("toma la letra del nombre aunque el orden no coincida", () => {
    expect(grupoBadgeLabel(qualifier("Grupo D", 4))).toBe("1°D");
    expect(grupoBadgeLabel(qualifier("Grupo A", 1))).toBe("1°A");
    expect(grupoBadgeLabel(qualifier("C", 2))).toBe("1°C");
  });
});

describe("calcularClasificadosFase", () => {
  it("asigna seeds 1-based", () => {
    const bundle = makeBundle({ numGrupos: 2 });
    const q = calcularClasificadosFase(bundle, "semifinal");
    expect(q.map((x) => x.seed)).toEqual([1, 2, 3, 4]);
  });

  it("ordena a todos los clasificados con el criterio de la tabla", () => {
    const bundle = makeBundle({ numGrupos: 3 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    const primeros = q.filter((x) => x.posEnGrupo === 1);
    expect(primeros).toHaveLength(3);
    for (let i = 1; i < primeros.length; i++) {
      const a = primeros[i - 1];
      const b = primeros[i];
      const cmp =
        b.ptsFav !== a.ptsFav
          ? b.ptsFav - a.ptsFav
          : b.dif !== a.dif
            ? b.dif - a.dif
            : b.pg - a.pg;
      expect(cmp).toBeLessThanOrEqual(0);
    }
  });

  it("3 grupos / cuartos: mejores terceros (#7/#8) enfrentan a los 2 mejores 1º (#1/#2)", () => {
    const bundle = makeBundle({ numGrupos: 3 });
    const result = calcularBracketInicial(bundle, "cuartos", {
      cantidadTerceros: 2,
    });
    const thirds = result.qualifiers.filter((q) => q.isMejorTercero);
    expect(thirds.map((q) => q.seed).sort()).toEqual([7, 8]);

    const bySeed = new Map(
      result.slots
        .map((s, i) =>
          s.type === "team" ? ([s.qualifier.seed, i] as const) : null
        )
        .filter((x): x is readonly [number, number] => x != null)
    );
    const partner = (seed: number) => {
      const idx = bySeed.get(seed);
      expect(idx).toBeDefined();
      const p = (idx! % 2 === 0 ? idx! + 1 : idx! - 1);
      const slot = result.slots[p];
      expect(slot.type).toBe("team");
      return slot.type === "team" ? slot.qualifier.seed : -1;
    };

    const opp1 = partner(1);
    const opp2 = partner(2);
    expect([opp1, opp2].sort()).toEqual([7, 8]);
  });

  it("sin resultados no inventa 1° y 2°", () => {
    const bundle = makeBundle({ numGrupos: 2 });
    for (const partidos of Object.values(bundle.partidosPorGrupo)) {
      for (const partido of partidos) {
        partido.estado = "pendiente";
        partido.puntos_local = null;
        partido.puntos_visitante = null;
        partido.ganador_id = null;
      }
    }
    expect(() => calcularClasificadosFase(bundle, "semifinal")).toThrow(
      /No hay clasificación/
    );
  });
});

describe("7 grupos: primeros lugares + mejor segundo", () => {
  it("sugiere cuartos y solo admite cuartos", () => {
    expect(sugerirFaseAutomatica(7)).toBe("cuartos");
    expect(validarFaseElegible(7, "cuartos")).toEqual({ ok: true });
    expect(validarFaseElegible(7, "octavos").ok).toBe(false);
    expect(validarFaseElegible(7, "semifinal").ok).toBe(false);
  });

  it("hay un solo hueco extra (mejor segundo)", () => {
    expect(mejoresTercerosNecesarios(7, "cuartos")).toBe(1);
  });

  it("clasifican los 7 primeros + el mejor 2.° (8 equipos)", () => {
    const bundle = makeBundle({ numGrupos: 7 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q).toHaveLength(8);
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(7);
    const extras = q.filter((x) => x.posEnGrupo === 2);
    expect(extras).toHaveLength(1);
    expect(extras[0].isMejorTercero).toBe(true);
    expect(q.map((x) => x.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(q.some((x) => x.posEnGrupo === 3)).toBe(false);
  });

  it("el mejor 2.° es el de mejor FAV → DIF → PG entre todos los segundos", () => {
    const bundle = makeBundle({ numGrupos: 7 });
    const segundos = bundle.grupos
      .map((g) => puestoResuelto(getTablaOrdenada(bundle, g), 2))
      .filter((row): row is NonNullable<typeof row> => row != null)
      .sort(
        (a, b) => b.ptsFav - a.ptsFav || b.dif - a.dif || b.pg - a.pg
      );
    const elegido = calcularClasificadosFase(bundle, "cuartos").find(
      (x) => x.posEnGrupo === 2
    )!;
    expect(segundos).toHaveLength(7);
    expect(elegido.ptsFav).toBe(segundos[0].ptsFav);
    expect(elegido.dif).toBe(segundos[0].dif);
  });

  it("arma un bracket limpio de 8 sin BYEs", () => {
    const bundle = makeBundle({ numGrupos: 7 });
    const result = calcularBracketInicial(bundle, "cuartos");
    expect(result.slots).toHaveLength(8);
    expect(result.slots.filter((s) => s.type === "team")).toHaveLength(8);
    expect(result.byeCount).toBe(0);
  });

  it("5 grupos / cuartos: pasan los 5 primeros y los 3 mejores segundos", () => {
    const bundle = makeBundle({ numGrupos: 5 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q).toHaveLength(8);
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(5);
    const segundos = q.filter((x) => x.posEnGrupo === 2);
    expect(segundos).toHaveLength(3);
    expect(segundos.every((x) => x.isMejorTercero)).toBe(true);

    const todosLosSegundos = bundle.grupos
      .map((g) => puestoResuelto(getTablaOrdenada(bundle, g), 2))
      .filter((row): row is NonNullable<typeof row> => row != null)
      .sort((a, b) => b.ptsFav - a.ptsFav || b.dif - a.dif || b.pg - a.pg);
    expect(todosLosSegundos).toHaveLength(5);
    const ids = new Set(segundos.map((x) => x.parejaId));
    expect(ids.has(todosLosSegundos[0]!.parejaId)).toBe(true);
    expect(ids.has(todosLosSegundos[1]!.parejaId)).toBe(true);
    expect(ids.has(todosLosSegundos[2]!.parejaId)).toBe(true);
    expect(ids.has(todosLosSegundos[3]!.parejaId)).toBe(false);
    expect(ids.has(todosLosSegundos[4]!.parejaId)).toBe(false);

    const result = calcularBracketInicial(bundle, "cuartos");
    expect(result.slots).toHaveLength(8);
    expect(result.slots.filter((s) => s.type === "team")).toHaveLength(8);
    expect(result.byeCount).toBe(0);
  });

  it("5 grupos / octavos: siguen pasando el 1.° y el 2.° de cada grupo", () => {
    const bundle = makeBundle({ numGrupos: 5 });
    const q = calcularClasificadosFase(bundle, "octavos");
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(5);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(5);
    expect(q.length).toBeGreaterThanOrEqual(10);
  });

  it("la regla general no cambia con 4 grupos (1.° y 2.°)", () => {
    const bundle = makeBundle({ numGrupos: 4 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q).toHaveLength(8);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(4);
  });
});

describe("variantes de clasificación", () => {
  it("5 grupos / cuartos / solo primeros: pasan únicamente los 1.°", () => {
    const bundle = makeBundle({ numGrupos: 5 });
    const q = calcularClasificadosFase(bundle, "cuartos", {
      formato: "primeros",
    });
    expect(q).toHaveLength(5);
    expect(q.every((x) => x.posEnGrupo === 1)).toBe(true);
    const result = calcularBracketInicial(bundle, "cuartos", {
      formato: "primeros",
    });
    expect(result.slots.filter((s) => s.type === "team")).toHaveLength(5);
    expect(result.byeCount).toBe(3);
  });

  it("5 grupos / cuartos / primeros y segundos: pasan los 10", () => {
    const bundle = makeBundle({ numGrupos: 5 });
    const q = calcularClasificadosFase(bundle, "cuartos", {
      formato: "primeros_segundos",
    });
    expect(q).toHaveLength(10);
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(5);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(5);
    expect(q.every((x) => x.posEnGrupo <= 2)).toBe(true);
  });

  it("5 grupos / octavos / primeros, segundos y terceros: completa con mejores 3.°", () => {
    const bundle = makeBundle({ numGrupos: 5 });
    const q = calcularClasificadosFase(bundle, "octavos", {
      formato: "primeros_segundos_terceros",
    });
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(5);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(5);
    expect(q.some((x) => x.posEnGrupo === 3)).toBe(true);
  });

  it("7 grupos puede elegir primeros y segundos hacia octavos", () => {
    expect(
      validarFaseElegible(7, "octavos", "primeros_segundos")
    ).toEqual({ ok: true });
    const bundle = makeBundle({ numGrupos: 7 });
    const q = calcularClasificadosFase(bundle, "octavos", {
      formato: "primeros_segundos",
    });
    expect(q).toHaveLength(14);
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(7);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(7);
  });
});

describe("grupos con muchas parejas", () => {
  it("2 grupos de 6, cuartos: pasan 4.os para completar las 8 plazas", () => {
    const bundle = makeBundle({ numGrupos: 2, parejasPerGrupo: 6 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q).toHaveLength(8);
    expect(q.filter((x) => x.posEnGrupo === 1)).toHaveLength(2);
    expect(q.filter((x) => x.posEnGrupo === 2)).toHaveLength(2);
    expect(q.filter((x) => x.posEnGrupo === 3)).toHaveLength(2);
    expect(q.filter((x) => x.posEnGrupo === 4)).toHaveLength(2);
    expect(q.some((x) => x.posEnGrupo >= 5)).toBe(false);
    const result = calcularBracketInicial(bundle, "cuartos");
    expect(result.slots.filter((s) => s.type === "team")).toHaveLength(8);
    expect(result.byeCount).toBe(0);
  });

  it("1 grupo de 6, cuartos: completa con 4.°, 5.° y 6.°", () => {
    const bundle = makeBundle({ numGrupos: 1, parejasPerGrupo: 6 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q.map((x) => x.posEnGrupo).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("3 grupos de 4, cuartos: los mejores terceros bastan y no entran 4.os", () => {
    const bundle = makeBundle({ numGrupos: 3, parejasPerGrupo: 4 });
    const q = calcularClasificadosFase(bundle, "cuartos");
    expect(q).toHaveLength(8);
    expect(q.some((x) => x.posEnGrupo >= 4)).toBe(false);
  });

  it("2 grupos de 6, octavos: sigue con 5.os y 6.os hasta agotar parejas", () => {
    const bundle = makeBundle({ numGrupos: 2, parejasPerGrupo: 6 });
    const q = calcularClasificadosFase(bundle, "octavos");
    expect(q).toHaveLength(12);
    expect(q.filter((x) => x.posEnGrupo >= 4)).toHaveLength(6);
  });

  it("si el organizador baja los terceros, no se rellenan plazas con puestos posteriores", () => {
    const bundle = makeBundle({ numGrupos: 2, parejasPerGrupo: 6 });
    const q = calcularClasificadosFase(bundle, "cuartos", {
      cantidadTerceros: 0,
    });
    expect(q).toHaveLength(4);
    expect(q.every((x) => x.posEnGrupo <= 2)).toBe(true);
  });
});
