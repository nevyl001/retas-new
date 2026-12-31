import {
  buildFlexConvocatoriaMessage,
  buildFlexPublicShareMessage,
  flexConvocatoriaStatus,
  flexWhatsAppHref,
  formatFlexTimeRange,
  validateFlexConvocatoria,
} from "./flexConvocatoriaMessage";
import type { FlexConvocatoriaInput } from "./flexConvocatoriaMessage";

function input(
  patch: Partial<FlexConvocatoriaInput> = {}
): FlexConvocatoriaInput {
  return {
    jornadaNumero: 4,
    totalJornadas: 12,
    categoria: "5ta fuerza",
    sede: "Hack Pádel",
    fecha: "2026-12-18",
    horaInicio: "19:00",
    horaFin: "21:00",
    minJugadores: 8,
    maxJugadores: 12,
    confirmados: ["Ana López", "Luis Pérez"],
    standings: [
      { nombre: "Ana López", puntos: 180 },
      { nombre: "Luis Pérez", puntos: 160 },
      { nombre: "María Ruiz", puntos: 140 },
      { nombre: "Extra", puntos: 90 },
    ],
    includeNumberedList: true,
    preloadConfirmed: true,
    includeTop3: true,
    includeLink: true,
    publicUrl: "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4",
    template: "editorial",
    ...patch,
  };
}

describe("flex convocatoria message", () => {
  it("ofrece 15 aperturas por tono antes de repetir, sin alterar los datos de la jornada", () => {
    const all = new Set<string>();
    for (const template of ["editorial", "competitiva", "corta"] as const) {
      const create = (variation: number) => buildFlexConvocatoriaMessage(input({
        template, variation, costoMxn: 250, reservas: ["Luz"],
      }));
      const first = create(0);
      for (let i = 0; i < 15; i += 1) {
        const text = create(i);
        all.add(text.split("\n").filter(Boolean)[2]);
        expect(text).toContain("JORNADA 4 DE 12");
        expect(text).toContain("7:00 – 9:00 p.m.");
        expect(text).toContain("📍 Hack Pádel");
        expect(text.match(/Costo: \$250 MXN por jugador/g)).toHaveLength(1);
        expect(text).toContain("1. Ana López\n2. Luis Pérez");
        expect(text).toContain("Reserva:\n1.- Luz");
        expect(text).toContain("/liga/liga-1/jornada/4");
      }
      expect(create(15)).toBe(first);
    }
    expect(all.size).toBe(45);
  });

  it("cada fecha empieza con otra apertura y respeta los datos opcionales", () => {
    const openings = Array.from({ length: 15 }, (_, index) => buildFlexConvocatoriaMessage(
      input({ jornadaNumero: index + 1, totalJornadas: 15 })
    ).split("\n").filter(Boolean)[2]);
    expect(new Set(openings).size).toBe(15);
    const hidden = buildFlexConvocatoriaMessage(input({
      template: "competitiva", variation: 3, includeTop3: false,
      includeLink: false, includeNumberedList: false,
    }));
    expect(hidden).not.toMatch(/Ana López|Luis Pérez|María Ruiz|https:|Reserva:|Top 3/);
  });

  it("comparte el costo solo si está publicado para la jornada", () => {
    for (const template of ["editorial", "corta", "competitiva"] as const) {
      expect(buildFlexConvocatoriaMessage(input({ template, costoMxn: 250 })))
        .toContain("Costo: $250 MXN por jugador");
      expect(buildFlexConvocatoriaMessage(input({ template, costoMxn: 0 }))).toContain("Costo: Gratis");
      expect(buildFlexConvocatoriaMessage(input({ template, costoMxn: null }))).not.toContain("Costo:");
    }
    const share = { ligaNombre: "Flex", jornadaNumero: 8, maxJugadores: 16, confirmados: [], publicUrl: "" };
    expect(buildFlexPublicShareMessage({ ...share, costoMxn: 250.5 })).toContain("$250.50 MXN por jugador");
    expect(buildFlexPublicShareMessage(share)).not.toContain("Costo:");
  });

  it("formats the evening range in Spanish", () => {
    expect(formatFlexTimeRange("19:00", "21:00")).toBe("7:00 – 9:00 p.m.");
    expect(formatFlexTimeRange("19:00:00", "21:00:00")).toBe("7:00 – 9:00 p.m.");
  });

  it("acepta la hora con segundos que devuelve la jornada", () => {
    const withSeconds = validateFlexConvocatoria({
      minJugadores: 8,
      maxJugadores: 12,
      horaInicio: "19:00:00",
      horaFin: "21:00:00",
      confirmados: [],
    });
    expect(withSeconds.ok).toBe(true);
  });

  it("builds the editorial template with the real top 3, list and link", () => {
    const message = buildFlexConvocatoriaMessage(input());
    expect(message).toContain("*RIVIERA LEAGUE FLEX · JORNADA 4 DE 12*");
    expect(message).toContain("5ta fuerza");
    expect(message).toContain("En Hack Pádel nos reúne el gusto por competir.");
    expect(message).toContain("1. Ana López — 180 pts");
    expect(message).toContain("3. María Ruiz — 140 pts");
    expect(message).not.toContain("Extra");
    expect(message).toContain("7:00 – 9:00 p.m.");
    expect(message).toContain("📍 Hack Pádel");
    expect(message).not.toContain("Mín.");
    expect(message).not.toContain("Máx.");
    expect(message).toContain("Confirma tu lugar:\n1. Ana López\n2. Luis Pérez\n3.\n");
    expect(message).toContain("\n12.\n");
    expect(message).not.toContain("\n13.");
    expect(message).toContain("Reserva:\n1.-\n2.-");
    expect(message).toContain("Convocatoria:\n\nhttps://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4");
  });

  it("shows empty numbered slots for the cupo and 2 reserve spots even when nobody is confirmed", () => {
    const message = buildFlexConvocatoriaMessage(
      input({
        confirmados: [],
        maxJugadores: 16,
        includeTop3: false,
        includeLink: false,
      })
    );
    expect(message).toContain("Confirma tu lugar:\n1.\n2.\n");
    expect(message).toContain("\n16.");
    expect(message).not.toContain("\n17.");
    expect(message).toContain("Reserva:\n1.-\n2.-");
  });

  it("precarga nombres de reserva cuando preloadConfirmed está activo", () => {
    const message = buildFlexConvocatoriaMessage(
      input({
        confirmados: ["Ana López"],
        reservas: ["Yusuke"],
        maxJugadores: 2,
        includeTop3: false,
        includeLink: false,
      })
    );
    expect(message).toContain(
      "Confirma tu lugar:\n1. Ana López\n2.\n\nReserva:\n1.- Yusuke\n2.-"
    );
  });

  it("leaves confirmed names out when they are not preloaded, but keeps the empty slots", () => {
    const message = buildFlexConvocatoriaMessage(
      input({ preloadConfirmed: false, maxJugadores: 2, includeTop3: false, includeLink: false })
    );
    expect(message).toContain("Confirma tu lugar:\n1.\n2.");
    expect(message).not.toContain("Ana López");
  });

  it("uses the real point gap in the competitive template", () => {
    const message = buildFlexConvocatoriaMessage(input({ template: "competitiva" }));
    expect(message).toContain("Ana López lidera con 180 pts, a 20 del segundo");
    expect(message).toContain("Luis Pérez, 160 pts");
    expect(message).toContain("María Ruiz sigue a 20 pts (140)");
    expect(message).not.toMatch(/a 5 |a 10 /);
  });

  it("does not invent a gap when only one player has points", () => {
    const message = buildFlexConvocatoriaMessage(
      input({
        template: "competitiva",
        includeTop3: true,
        standings: [
          { nombre: "Ana López", puntos: 40 },
          { nombre: "Luis Pérez", puntos: 0 },
        ],
      })
    );
    expect(message).toContain("Ana López abre la tabla con 40 pts");
    expect(message).toContain("1. Ana López — 40 pts");
    expect(message).not.toContain("Luis Pérez —");
  });

  it("omits the top 3 when nobody has points", () => {
    const message = buildFlexConvocatoriaMessage(
      input({
        standings: [
          { nombre: "Ana López", puntos: 0 },
          { nombre: "Luis Pérez", puntos: 0 },
        ],
      })
    );
    expect(message).not.toContain("Así va el Top 3:");
    expect(message).not.toContain("0 pts");
  });

  it("builds the short template without the editorial paragraph", () => {
    const message = buildFlexConvocatoriaMessage(
      input({ template: "corta", includeNumberedList: false, includeLink: false })
    );
    expect(message).toContain("Confirmados: 2.");
    expect(message).not.toContain("Máx.");
    expect(message).not.toContain("La temporada avanza");
    expect(message).not.toContain("Así va el Top 3:");
  });

  it("reports the confirmed player count and blocks an invalid window", () => {
    expect(flexConvocatoriaStatus(5)).toBe("5 jugadores confirmados");
    expect(flexConvocatoriaStatus(1)).toBe("1 jugador confirmado");
    const low = validateFlexConvocatoria({
      minJugadores: 0,
      maxJugadores: 12,
      horaInicio: "19:00",
      horaFin: "21:00",
      confirmados: [],
    });
    expect(low.ok).toBe(true);
    const hours = validateFlexConvocatoria({
      minJugadores: 8,
      maxJugadores: 12,
      horaInicio: "21:00",
      horaFin: "19:00",
      confirmados: ["Ana"],
    });
    expect(hours.ok).toBe(false);
    expect(hours.errors.join(" ")).toMatch(/posterior/);
  });

  it("encodes the WhatsApp link", () => {
    const href = flexWhatsAppHref("Hola & jornada");
    expect(href.startsWith("https://api.whatsapp.com/send?text=")).toBe(true);
    expect(decodeURIComponent(href.split("text=")[1] ?? "")).toBe("Hola & jornada");
  });
});
