import {
  flexConvocatoriaFileName,
  planFlexConvocatoriaCard,
  renderFlexConvocatoriaPng,
  selectFlexCardLeaders,
} from "./flexConvocatoriaCard";
import type { FlexCardInput } from "./flexConvocatoriaCard";

function input(patch: Partial<FlexCardInput> = {}): FlexCardInput {
  return {
    format: "convocatoria",
    jornadaNumero: 4,
    categoria: "5ta fuerza",
    sede: "Hack Pádel",
    fecha: "2026-12-18",
    horaInicio: "19:00",
    horaFin: "21:00",
    minJugadores: 8,
    maxJugadores: 12,
    domain: "appriviera.rivieraopen.com",
    standings: [
      { nombre: "Ana López", puntos: 180, fotoUrl: "https://cdn.example/a.jpg", jornadasJugadas: 3 },
      { nombre: "Luis Pérez", puntos: 160, fotoUrl: "https://cdn.example/b.jpg", jornadasJugadas: 3 },
      { nombre: "María Ruiz", puntos: 140, fotoUrl: "https://cdn.example/c.jpg", jornadasJugadas: 2 },
      { nombre: "Extra", puntos: 90, fotoUrl: "https://cdn.example/d.jpg" },
    ],
    ...patch,
  };
}

function stubContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => undefined };
  return new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === "canvas") return null;
        return (..._args: unknown[]) => {
          if (prop === "createRadialGradient" || prop === "createLinearGradient") return gradient;
          if (prop === "measureText") return { width: 12 };
          return undefined;
        };
      },
      set: () => true,
    }
  ) as CanvasRenderingContext2D;
}

function stubCanvas(failures: number): HTMLCanvasElement & { exports: number } {
  const canvas = {
    width: 0,
    height: 0,
    exports: 0,
    getContext: () => stubContext(),
    toBlob(callback: (blob: Blob | null) => void) {
      canvas.exports += 1;
      if (canvas.exports <= failures) {
        throw new DOMException("The canvas has been tainted by cross-origin data.", "SecurityError");
      }
      callback(new Blob([Uint8Array.from([1, 2, 3])], { type: "image/png" }));
    },
    toDataURL() {
      return "data:image/png;base64,AA==";
    },
  };
  return canvas as unknown as HTMLCanvasElement & { exports: number };
}

describe("flex convocatoria card", () => {
  it("keeps only the first three standings that already have points", () => {
    const selected = selectFlexCardLeaders([
      { nombre: "Ana", puntos: 10 },
      { nombre: "Luis", puntos: 8 },
      { nombre: "María", puntos: 4 },
      { nombre: "Extra", puntos: 1 },
    ]);
    expect(selected.leaders.map((row) => row.nombre)).toEqual(["Ana", "Luis", "María"]);
    expect(selected.notice).toBeNull();
  });

  it("does not invent a top 3 when the table is still at zero", () => {
    const plan = planFlexConvocatoriaCard(
      input({
        standings: [
          { nombre: "Ana", puntos: 0 },
          { nombre: "Luis", puntos: 0 },
        ],
      })
    );
    expect(plan.leaders).toEqual([]);
    expect(plan.notice).toBe("Aún no hay Top 3 definido en la tabla general");
    expect(plan.width).toBe(1080);
    expect(plan.height).toBe(1350);
    expect(plan.fileName).toBe("riviera-flex-j4-convocatoria.png");
  });

  it("uses a square file name for the standings-only card", () => {
    expect(flexConvocatoriaFileName(2, "top3")).toBe("riviera-flex-j2-top3.png");
    const plan = planFlexConvocatoriaCard(input({ format: "top3" }));
    expect(plan.height).toBe(1080);
    expect(plan.showLogistics).toBe(false);
  });

  it("keeps the players who already scored when there are fewer than three", () => {
    const selected = selectFlexCardLeaders([
      { nombre: "Ana", puntos: 20 },
      { nombre: "Luis", puntos: 0 },
    ]);
    expect(selected.leaders.map((row) => row.nombre)).toEqual(["Ana"]);
  });

  it("falls back to the club card when a photo fails and when the canvas is tainted", async () => {
    const requested: string[] = [];
    const canvas = stubCanvas(1);
    const view = await renderFlexConvocatoriaPng(input(), {
      canvas,
      fontsReady: Promise.resolve(),
      loadImage: async (src) => {
        requested.push(src);
        if (src.includes("cdn.example")) return null;
        return { width: 64, height: 64 } as CanvasImageSource & { width: number; height: number };
      },
    });
    expect(view.type).toBe("image/png");
    expect(requested.filter((src) => src.includes("cdn.example"))).toEqual([
      "https://cdn.example/a.jpg",
      "https://cdn.example/b.jpg",
      "https://cdn.example/c.jpg",
    ]);
    expect(requested.some((src) => src.endsWith("riviera-open-isotipo-white.png"))).toBe(true);
    expect(canvas.exports).toBe(2);
  });
});
