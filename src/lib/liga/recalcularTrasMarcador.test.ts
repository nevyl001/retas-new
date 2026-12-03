import { shouldRecalcularPuntosTrasMarcador } from "./recalcularTrasMarcador";

describe("shouldRecalcularPuntosTrasMarcador", () => {
  it("al cerrar la última ronda de la jornada recalcula", () => {
    expect(
      shouldRecalcularPuntosTrasMarcador({
        rondaCompleta: true,
        jornadaCompleta: true,
        jornadaYaConsolidada: false,
      })
    ).toBe(true);
  });

  it("al editar ronda intermedia de jornada ya cerrada recalcula (regresión Eddie 85→80)", () => {
    expect(
      shouldRecalcularPuntosTrasMarcador({
        rondaCompleta: true,
        jornadaCompleta: true,
        jornadaYaConsolidada: true,
      })
    ).toBe(true);
  });

  it("antes: early-return con nextRonda no debe impedir el recálculo si la jornada ya consolidó", () => {
    // Misma señal que «hay nextRonda»: ronda completa, jornada completa, ya consolidada.
    expect(
      shouldRecalcularPuntosTrasMarcador({
        rondaCompleta: true,
        jornadaCompleta: true,
        jornadaYaConsolidada: true,
      })
    ).toBe(true);
  });

  it("en jornada abierta, ronda incompleta no recalcula (la tabla usa marcadores en vivo)", () => {
    expect(
      shouldRecalcularPuntosTrasMarcador({
        rondaCompleta: false,
        jornadaCompleta: false,
        jornadaYaConsolidada: false,
      })
    ).toBe(false);
  });

  it("si se reabre un marcador tras consolidar, recalcula aunque la ronda quede incompleta", () => {
    expect(
      shouldRecalcularPuntosTrasMarcador({
        rondaCompleta: false,
        jornadaCompleta: false,
        jornadaYaConsolidada: true,
      })
    ).toBe(true);
  });
});
