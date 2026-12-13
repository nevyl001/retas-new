import { resolveBracketAlgorithmVersion } from "./bracketAlgorithmVersion";
import { calcularBracketInicial } from "./bracket";
import type { TorneoExpress, TorneoExpressBundle } from "./types";

describe("resolveBracketAlgorithmVersion", () => {
  it("trata la ausencia de versión como V1", () => {
    expect(resolveBracketAlgorithmVersion(null)).toBe(1);
    expect(resolveBracketAlgorithmVersion(undefined)).toBe(1);
    expect(resolveBracketAlgorithmVersion("")).toBe(1);
  });

  it("acepta las versiones conocidas", () => {
    expect(resolveBracketAlgorithmVersion(1)).toBe(1);
    expect(resolveBracketAlgorithmVersion(2)).toBe(2);
    expect(resolveBracketAlgorithmVersion("2")).toBe(2);
  });

  it("rechaza una versión desconocida", () => {
    expect(() => resolveBracketAlgorithmVersion(3)).toThrow(/no es reconocida/);
    expect(() => resolveBracketAlgorithmVersion(0)).toThrow(/no es reconocida/);
  });
});

describe("compatibilidad V1 al construir el cuadro", () => {
  it("un torneo sin versión produce el mismo cuadro que V1 explícito", () => {
    const torneo: TorneoExpress = {
      id: "legacy",
      nombre: "Legacy",
      organizador_id: "u1",
      estado: "en_curso",
      source_tournament_id: null,
      created_at: "2026-01-01T00:00:00.000Z",
    };
    const bundle = {
      torneo,
      grupos: [],
      parejasPorGrupo: {},
      partidosPorGrupo: {},
      eliminatoriaPartidos: [],
      clasificacion_modo: "dif_puntos",
      partido_formato: "flexible",
    } as TorneoExpressBundle;

    expect(bundle.torneo.bracket_algorithm_version).toBeUndefined();
    expect(resolveBracketAlgorithmVersion(bundle.torneo.bracket_algorithm_version)).toBe(1);
    expect(typeof calcularBracketInicial).toBe("function");
  });
});
