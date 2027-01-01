/**
 * @jest-environment jsdom
 */
/* eslint-disable testing-library/no-unnecessary-act */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LigaDetalle, LigaJugadorPoolItem } from "../../lib/liga/types";
import * as ligaFlexService from "../../services/ligaFlexService";
import { LigaFlexAdmin, resolveFlexJornadaVisualState } from "./LigaFlexAdmin";
import { resolveFlexJornadaCupo } from "../../lib/liga/flex/cupo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../club-experience", () => ({
  useBranding: () => ({ nombre: "Hack Pádel" }),
  useClubModeEyebrow: () => "Hack Pádel",
}));

const mockDetalle: LigaDetalle = {
  id: "liga-flex-1",
  nombre: "Test Flex",
  estado: "in_progress",
  modalidad: "flex_league",
  vueltas: 1,
  organizador_id: "org-1",
  canchas_disponibles: 3,
  fecha_inicio: "2026-11-01",
  fecha_fin: null,
  created_at: "2026-11-01T00:00:00Z",
  inscripciones: [],
  equipos: [],
  jugadores: [
    {
      id: "p1",
      nombre: "Carlos Jugador",
      email: "carlos@club.com",
      telefono: null,
      genero: "M",
      nivel: null,
      estado: "activo",
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "p2",
      nombre: "Ana Jugadora",
      email: "ana@club.com",
      telefono: null,
      genero: "F",
      nivel: null,
      estado: "activo",
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
    },
  ],
  jornadas: [
    {
      id: "jor-1",
      liga_id: "liga-flex-1",
      numero: 1,
      estado: "completed",
      fecha: "2026-11-10",
      puntos_aplicados: true,
      parejas: [],
      partidos: [],
    } as unknown as LigaDetalle["jornadas"][number],
    {
      id: "jor-2",
      liga_id: "liga-flex-1",
      numero: 2,
      estado: "upcoming",
      fecha: "2026-11-24",
      puntos_aplicados: false,
      parejas: [],
      partidos: [],
    } as unknown as LigaDetalle["jornadas"][number],
  ],
};

const mockPool: LigaJugadorPoolItem[] = [
  {
    id: "p1",
    nombre: "Carlos Jugador",
    email: "carlos@club.com",
    telefono: null,
    genero: "M",
    nivel: null,
    estado: "activo",
    organizador_id: "org-1",
    created_at: "2026-11-01T00:00:00Z",
    categoria: "4ta_fuerza",
    riviera_id: "RIV-00000101",
    foto_url: "https://example.com/carlos.jpg",
  },
  {
    id: "p2",
    nombre: "Ana Jugadora",
    email: "ana@club.com",
    telefono: null,
    genero: "F",
    nivel: null,
    estado: "activo",
    organizador_id: "org-1",
    created_at: "2026-11-01T00:00:00Z",
    categoria: "5ta_fuerza",
    riviera_id: "RIV-00000102",
    foto_url: null,
  },
];

const mockBundle: ligaFlexService.FlexBundle = {
  config: {
    ligaId: "liga-flex-1",
    jornadasPlaneadas: 12,
    jugadoresMin: 12,
    jugadoresMax: 16,
    rondasSugeridas: 5,
    duracionRondaMin: 20,
    descansoMin: 3,
    categoria: "5ta fuerza",
    horarioSugerido: "19:00",
    inscripcionTemporadaMxn: 200,
    participacionJornadaMxn: 300,
    premioCampeon: "$3,000 MXN",
    premioSubcampeon: "2 clases gratuitas",
    premioTercer: "Kit Riviera Open",
    jornadaFinalId: null,
    cerradoAt: null,
  },
  jornadas: [
    {
      jornadaId: "jor-1",
      ligaId: "liga-flex-1",
      canchas: 3,
      rondas: 5,
      duracionRondaMin: 20,
      descansoMin: 3,
      horaInicio: "19:00",
      horaFin: "21:00",
      seed: 123,
      programacionEstado: "confirmada",
      advertencia: null,
      esFinal: false,
      calidad: null,
    },
    {
      jornadaId: "jor-2",
      ligaId: "liga-flex-1",
      canchas: 3,
      rondas: 5,
      duracionRondaMin: 20,
      descansoMin: 3,
      horaInicio: "19:00",
      horaFin: "21:00",
      seed: null,
      programacionEstado: "vacia",
      advertencia: null,
      esFinal: false,
      calidad: null,
    },
  ],
  participantes: {
    "jor-1": ["p1", "p2"],
    "jor-2": ["p1"],
  },
  posiciones: [
    {
      jornadaId: "jor-1",
      jugadorId: "p1",
      posicion: 1,
      puntos: 100,
      partidos: 5,
      gamesFavor: 30,
      gamesContra: 15,
    },
    {
      jornadaId: "jor-1",
      jugadorId: "p2",
      posicion: 2,
      puntos: 90,
      partidos: 5,
      gamesFavor: 25,
      gamesContra: 20,
    },
  ],
  honores: null,
};

describe("LigaFlexAdmin — Rediseño Integral Premium", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    jest.spyOn(ligaFlexService, "loadFlexLeague").mockResolvedValue(mockBundle);
    jest.spyOn(ligaFlexService, "loadFlexConfirmedRounds").mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    jest.restoreAllMocks();
  });

  it("mantiene el importe siempre visible y editable con precio base, propio o gratuito", async () => {
    const detalle = { ...mockDetalle, jornadas: [mockDetalle.jornadas[1]] };
    const save = jest.spyOn(ligaFlexService, "saveFlexJornadaSetup").mockResolvedValue();
    await act(async () => {
      root.render(<LigaFlexAdmin detalle={detalle} pool={mockPool} onReload={jest.fn()} />);
    });
    const find = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
    await act(async () => { find(".liga-flex-subtab").click(); });
    const costSection = () => container.querySelector(".liga-flex-cost")!;
    const submit = () => find(".liga-flex-config-save-btn");
    const input = () => container.querySelector<HTMLInputElement>(".liga-flex-cost input")!;
    const change = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input(), value);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveAndReload = async (costoMxn: number | null) => {
      (ligaFlexService.loadFlexLeague as jest.Mock).mockResolvedValueOnce({
        ...mockBundle, jornadas: [{ ...mockBundle.jornadas[1], costoMxn }],
      });
      await act(async () => { submit().click(); });
      expect(save).toHaveBeenLastCalledWith("jor-2", expect.objectContaining({ costoMxn }));
    };
    expect(costSection().querySelector('[role="switch"]')).toBeNull();
    expect(input().disabled).toBe(false);
    expect(costSection().textContent).toContain("Precio base de la liga · $300 MXN");
    expect(input().value).toBe("");
    for (const amount of ["-200", "10.999", "1e3", "100000000"]) {
      change(amount);
      expect(submit().disabled).toBe(true);
    }
    change("250,50");
    expect(submit().disabled).toBe(false);
    await saveAndReload(250.5);
    expect(input().value).toBe("250.5");
    change("275");
    await saveAndReload(275);
    change("");
    await saveAndReload(null);
    expect(costSection().textContent).toContain("$300 MXN");
    change("0");
    await saveAndReload(0);
    expect(costSection().textContent).toContain("Gratis");
    expect(input().value).toBe("0");
    expect(input().disabled).toBe(false);
    change("250");
    await saveAndReload(250);
    expect(input().value).toBe("250");
    change("");
    await saveAndReload(null);
    expect(costSection().textContent).toContain("$300 MXN");
    expect(save).toHaveBeenCalledTimes(6);
  });

  it("resuelve estados reales de jornada (Pendiente, Configurada, En curso, Finalizada)", () => {
    expect(
      resolveFlexJornadaVisualState(
        { estado: "completed", fecha: null } as any,
        null,
        0
      )
    ).toEqual({ key: "finalizada", label: "Finalizada" });

    expect(
      resolveFlexJornadaVisualState(
        { estado: "in_progress", fecha: null } as any,
        null,
        12
      )
    ).toEqual({ key: "en_curso", label: "En curso" });

    expect(
      resolveFlexJornadaVisualState(
        { estado: "upcoming", fecha: "2026-11-24" } as any,
        null,
        0
      )
    ).toEqual({ key: "configurada", label: "Configurada" });

    expect(
      resolveFlexJornadaVisualState(
        { estado: "upcoming", fecha: null } as any,
        null,
        0
      )
    ).toEqual({ key: "pendiente", label: "Pendiente" });
  });

  it("renderiza el Header limpio, KPIs reales, 3 sub-pestañas de jornada, sidebar 2 bloques y pestañas principales", async () => {
    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={mockDetalle} pool={mockPool} onReload={jest.fn()} />
      );
    });

    // Header y 4 KPIs compactos
    expect(container.textContent).toContain("Volver");
    expect(container.textContent).toContain("Riviera League Flex");
    expect(container.textContent).toContain("Test Flex");
    expect(container.textContent).toContain("Hack Pádel");
    expect(container.textContent).toContain("5ta fuerza");
    expect(container.textContent).toContain("En curso");
    expect(container.textContent).toContain("Jugadores inscritos");
    expect(container.textContent).toContain("Jornada actual");
    expect(container.textContent).toContain("Partidos de jornada");
    expect(container.textContent).toContain("Estado de cupo");

    // Pestañas principales (Jornadas por defecto, Clasificación, Jugadores, Resumen)
    const tabs = Array.from(container.querySelectorAll(".liga-flex-tab"));
    expect(tabs.map((t) => t.textContent)).toEqual([
      expect.stringContaining("Jornadas"),
      expect.stringContaining("Clasificación"),
      expect.stringContaining("Jugadores"),
      expect.stringContaining("Resumen"),
    ]);

    // Sub-pestañas internas dentro de la jornada seleccionada (orden: Configuración -> Convocatoria -> Partidos)
    const subtabs = Array.from(container.querySelectorAll(".liga-flex-subtab"));
    expect(subtabs.map((t) => t.textContent)).toEqual([
      expect.stringContaining("Configuración de Jornada"),
      expect.stringContaining("Convocatoria"),
      expect.stringContaining("Partidos"),
    ]);
    expect(container.textContent).toContain("Partidos de la jornada");

    // Sidebar derecha simplificada con 2 bloques esenciales
    const sideCards = Array.from(
      container.querySelectorAll(".liga-flex-workspace__side .liga-flex-card")
    );
    expect(sideCards).toHaveLength(2);
    expect(container.textContent).toContain("Resumen de Jornada");
    expect(container.textContent).toContain("Inscritos");
    expect(container.textContent).toContain("Pendientes");
    expect(container.textContent).toContain("Acciones Rápidas");
    expect(container.textContent).toContain("Generar enfrentamientos");
    expect(container.textContent).toContain("Cerrar jornada");

    // Cambiar a sub-pestaña Convocatoria: sin fila horizontal duplicada de chips
    const convocatoriaSubtab = subtabs.find((t) =>
      t.textContent?.includes("Convocatoria")
    ) as HTMLButtonElement;
    await act(async () => {
      convocatoriaSubtab.click();
    });
    expect(container.querySelector(".liga-flex-selected-chips")).toBeNull();
    expect(container.textContent).toContain("Confirmado");
    expect(container.textContent).toContain("Quitar");
    expect(container.textContent).toContain("Jugadores del club");
    expect(container.textContent).toContain("¿No encuentras al jugador?");
    expect(container.textContent).toContain("Ir al registro único");
    const convocatoriaPanel = container.querySelector(
      '[aria-label="Convocatoria de jugadores"]'
    );
    const addPlayers = convocatoriaPanel?.textContent?.indexOf(
      "Jugadores del club"
    ) ?? -1;
    const whatsapp = convocatoriaPanel?.textContent?.indexOf("Convocatoria WhatsApp") ?? -1;
    expect(whatsapp).toBeGreaterThanOrEqual(0);
    expect(addPlayers).toBeGreaterThan(whatsapp);
    expect(
      convocatoriaPanel?.querySelector("details.liga-flex-wa")?.hasAttribute("open")
    ).toBe(true);

    // Cambiar a sub-pestaña Configuración de Jornada
    const configSubtab = subtabs.find((t) =>
      t.textContent?.includes("Configuración de Jornada")
    ) as HTMLButtonElement;
    await act(async () => {
      configSubtab.click();
    });
    expect(container.textContent).toContain("Nombre de jornada");
    expect(container.textContent).toContain("Cupo máximo");
    expect(container.textContent).toContain("Guardar configuración");
    expect(container.textContent).not.toContain("Duración por ronda");
    expect(container.textContent).not.toContain("Descanso entre rondas");

    // Pestaña Resumen (control de temporada; sin premios/costos)
    const resumenTab = tabs.find((t) => t.textContent?.includes("Resumen")) as HTMLButtonElement;
    await act(async () => {
      resumenTab.click();
    });
    expect(container.querySelector("#flex-inscripcion")).toBeNull();
    expect(container.querySelector("#flex-premio-campeon")).toBeNull();
    expect(container.textContent).not.toContain("Guardar premios y costos");
    expect(container.textContent).not.toContain("Inscripción temporada");
    expect(container.textContent).toContain("Jornadas de la temporada");
    expect(container.textContent).toContain("Agregar jornada");
    expect(container.textContent).toContain("Quitar jornada");
    expect(container.textContent).toContain("Estado general y progreso");
    expect(container.textContent).toContain("Líderes de la temporada");

    // Cambiar a Clasificación
    const clasificacionTab = tabs.find((t) =>
      t.textContent?.includes("Clasificación")
    ) as HTMLButtonElement;
    await act(async () => {
      clasificacionTab.click();
    });

    expect(container.textContent).toContain("Clasificación General");
    expect(container.textContent).toContain("Carlos Jugador");
    expect(container.textContent).toContain("RIV-00000101");
    expect(container.textContent).toContain("100 pts");

    // Cambiar a Jugadores
    const jugadoresTab = tabs.find((t) =>
      t.textContent?.includes("Jugadores")
    ) as HTMLButtonElement;
    await act(async () => {
      jugadoresTab.click();
    });

    expect(container.textContent).toContain("Directorio de Jugadores");
    expect(container.textContent).not.toContain("Dar de alta nuevo jugador");
    expect(container.textContent).toContain("Ana Jugadora");
    expect(container.textContent).toContain("RIV-00000102");
  });

  it("conserva el motivo tras un fallo y actualiza R05 · C4 aun con jornada y temporada cerradas", async () => {
    const detalle: LigaDetalle = {
      ...mockDetalle,
      estado: "completed",
      jornadas: [{
        ...mockDetalle.jornadas[0],
        partidos: [{
          id: "partido-5-4", jornada_id: "jor-1", ronda: 5, cancha: 4,
          pareja1_id: "par-1", pareja2_id: "par-2", estado: "completed",
          score_pareja1: 6, score_pareja2: 0, created_at: "2026-11-10T00:00:00Z",
        }],
      }],
    };
    const reload = jest.fn();
    const correct = jest.spyOn(ligaFlexService, "correctFlexMatch")
      .mockRejectedValueOnce(new Error("Comprueba tu conexión."))
      .mockResolvedValueOnce({});
    await act(async () => {
      root.render(<LigaFlexAdmin detalle={detalle} pool={mockPool} onReload={reload} />);
    });
    const click = async (name: string) => {
      const button = Array.from(document.querySelectorAll("button")).find(
        (el) => el.getAttribute("aria-label") === name || el.textContent?.trim() === name
      );
      expect(button).toBeDefined();
      await act(async () => { button?.click(); });
    };
    const change = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const score = (pair: number) =>
      container.querySelector<HTMLInputElement>(`[aria-label="Marcador pareja ${pair} ronda 5 cancha 4"]`)!;
    await click("Editar partido ronda 5 cancha 4");
    act(() => {
      change(score(1), "0");
      change(score(2), "6");
    });
    await click("Guardar cambios");
    const reason = document.querySelector<HTMLInputElement>(".liga-flex-correction-modal input")!;
    act(() => { change(reason, "error captura"); });
    await click("Confirmar corrección");
    expect(document.body.textContent).toContain("Comprueba tu conexión.");
    expect(reason.value).toBe("error captura");
    expect(reload).not.toHaveBeenCalled();

    await click("Confirmar corrección");
    expect(correct).toHaveBeenLastCalledWith({
      partidoId: "partido-5-4", scoreA: 0, scoreB: 6, motivo: "error captura",
    });
    expect(document.querySelector(".liga-flex-correction-modal")).toBeNull();
    expect([score(1).value, score(2).value]).toEqual(["0", "6"]);
    expect(score(1).disabled).toBe(true);
    expect(ligaFlexService.loadFlexLeague).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("filtra partidos por Todos / Pendientes / Jugados en la sub-pestaña Partidos", async () => {
    const detalleConPartidos: LigaDetalle = {
      ...mockDetalle,
      jornadas: [
        {
          id: "jor-2",
          liga_id: "liga-flex-1",
          numero: 2,
          estado: "in_progress",
          fecha: "2026-11-24",
          puntos_aplicados: false,
          parejas: [
            { id: "par-1", jugador1_id: "p1", jugador2_id: "p2" },
            { id: "par-2", jugador1_id: "p2", jugador2_id: "p1" },
          ],
          partidos: [
            {
              id: "mat-played",
              jornada_id: "jor-2",
              pareja1_id: "par-1",
              pareja2_id: "par-2",
              score_pareja1: 6,
              score_pareja2: 4,
              cancha: 1,
              ronda: 1,
              estado: "completed",
            },
            {
              id: "mat-pending",
              jornada_id: "jor-2",
              pareja1_id: "par-1",
              pareja2_id: "par-2",
              score_pareja1: null,
              score_pareja2: null,
              cancha: 2,
              ronda: 1,
              estado: "upcoming",
            },
          ],
        } as unknown as LigaDetalle["jornadas"][number],
      ],
    };

    await act(async () => {
      root.render(
        <LigaFlexAdmin
          detalle={detalleConPartidos}
          pool={mockPool}
          onReload={jest.fn()}
        />
      );
    });

    expect(container.querySelectorAll(".liga-flex-match-row")).toHaveLength(2);
    const filterButtons = Array.from(
      container.querySelectorAll(".liga-flex-match-filters button")
    ) as HTMLButtonElement[];
    expect(filterButtons.map((b) => b.textContent)).toEqual([
      "Todos (2)",
      "Pendientes (1)",
      "Jugados (1)",
    ]);

    await act(async () => {
      filterButtons[1].click();
    });
    expect(container.querySelectorAll(".liga-flex-match-row")).toHaveLength(1);
    expect(container.textContent).toContain("C2");

    await act(async () => {
      filterButtons[2].click();
    });
    expect(container.querySelectorAll(".liga-flex-match-row")).toHaveLength(1);
    expect(container.textContent).toContain("C1");

    await act(async () => {
      filterButtons[0].click();
    });
    expect(container.querySelectorAll(".liga-flex-match-row")).toHaveLength(2);
  });

  it("muestra acciones claras para abrir y copiar la vista pública de la jornada", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={mockDetalle} pool={mockPool} onReload={jest.fn()} />
      );
    });

    const leagueLink = container.querySelector(".liga-flex-header__top-actions .liga-flex-public-btn");
    expect(leagueLink?.getAttribute("href")).toBe(window.location.origin + "/public/liga/liga-flex-1");
    const leagueCopy = container.querySelector<HTMLButtonElement>('[aria-label="Copiar enlace público de la liga"]');
    await act(async () => { leagueCopy?.click(); });
    expect(writeText).toHaveBeenLastCalledWith(window.location.origin + "/public/liga/liga-flex-1?v=flex2");

    const headerLink = container.querySelector(
      ".liga-flex-workspace__main .liga-flex-public-btn"
    ) as HTMLAnchorElement | null;
    expect(headerLink).not.toBeNull();
    expect(headerLink?.textContent).toContain("Vista pública");
    expect(headerLink?.getAttribute("href")).toContain("/public/liga/liga-flex-1/jornada/1");
    expect(headerLink?.getAttribute("target")).toBe("_blank");

    const sidebarLink = container.querySelector(
      ".liga-flex-ops__links-row a"
    ) as HTMLAnchorElement | null;
    expect(sidebarLink?.textContent).toContain("Ver jornada pública");
    expect(sidebarLink?.getAttribute("href")).toContain("/public/liga/liga-flex-1/jornada/1");

    const copyBtn = container.querySelector(
      ".liga-flex-workspace__main .liga-flex-copy-btn"
    ) as HTMLButtonElement | null;
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn?.click();
    });
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("/public/liga/liga-flex-1/jornada/1")
    );
    expect(copyBtn?.textContent).toContain("Copiado");
  });

  it("deja añadir un jugador a la convocatoria de la jornada abierta", async () => {
    const saveRoster = jest
      .spyOn(ligaFlexService, "setFlexParticipantes")
      .mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={mockDetalle} pool={mockPool} onReload={jest.fn()} />
      );
    });

    const jornada2 = container.querySelector(
      '[aria-label^="J2"]'
    ) as HTMLButtonElement;
    await act(async () => {
      jornada2.click();
    });

    const convocatoriaSubtab = Array.from(
      container.querySelectorAll(".liga-flex-subtab")
    ).find((tab) => tab.textContent?.includes("Convocatoria")) as HTMLButtonElement;
    await act(async () => {
      convocatoriaSubtab.click();
    });

    const add = Array.from(container.querySelectorAll("button")).find(
      (button) =>
        button.textContent === "Añadir" &&
        button.closest("li")?.textContent?.includes("Ana Jugadora")
    ) as HTMLButtonElement;
    expect(add).toBeTruthy();
    expect(add.disabled).toBe(false);

    await act(async () => {
      add.click();
    });
    expect(saveRoster).toHaveBeenCalledWith("jor-2", ["p1", "p2"]);
  });

  it("deja poner cuántos jugadores quiere en la convocatoria", async () => {
    const saveCupo = jest
      .spyOn(ligaFlexService, "updateFlexConvocatoriaCupo")
      .mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={mockDetalle} pool={mockPool} onReload={jest.fn()} />
      );
    });

    const jornada2 = container.querySelector(
      '[aria-label^="J2"]'
    ) as HTMLButtonElement;
    await act(async () => {
      jornada2.click();
    });

    const convocatoriaSubtab = Array.from(
      container.querySelectorAll(".liga-flex-subtab")
    ).find((tab) => tab.textContent?.includes("Convocatoria")) as HTMLButtonElement;
    await act(async () => {
      convocatoriaSubtab.click();
    });

    const input = container.querySelector(
      ".liga-flex-cupo-field input"
    ) as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe("16");
    expect(container.textContent).toContain("Jugadores de la convocatoria");
    expect(container.textContent).toContain("Guardar cupo");
    expect(container.textContent).not.toContain("Mínimo");
    expect(container.textContent).not.toContain("Máximo");
    expect(container.textContent).not.toContain("Abrir WhatsApp");

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set;
      setter?.call(input, "12");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      input.blur();
    });
    expect(saveCupo).toHaveBeenCalledWith("jor-2", 12);
  });

  it("aísla el cupo por jornada: guardar 12 en J5 no contamina el 16 de J4", async () => {
    const detalle: LigaDetalle = {
      ...mockDetalle,
      jornadas: [4, 5].map(
        (numero) =>
          ({
            id: `jor-${numero}`,
            liga_id: "liga-flex-1",
            numero,
            estado: "upcoming",
            fecha: numero === 4 ? "2026-12-21" : "2026-12-23",
            puntos_aplicados: false,
            parejas: [],
            partidos: [],
          }) as unknown as LigaDetalle["jornadas"][number]
      ),
    };
    const jornadaBase = { ...mockBundle.jornadas[1] };
    const bundleWith = (cupoJ5: number): ligaFlexService.FlexBundle => ({
      ...mockBundle,
      jornadas: [
        { ...jornadaBase, jornadaId: "jor-4", cupoMax: 16 },
        { ...jornadaBase, jornadaId: "jor-5", cupoMax: cupoJ5 },
      ],
      participantes: { "jor-4": ["p1", "p2"], "jor-5": [] },
      posiciones: [],
    });
    const load = jest
      .spyOn(ligaFlexService, "loadFlexLeague")
      .mockResolvedValue(bundleWith(16));
    const saveCupo = jest
      .spyOn(ligaFlexService, "updateFlexConvocatoriaCupo")
      .mockImplementation(async () => {
        load.mockResolvedValue(bundleWith(12));
      });

    await act(async () => {
      root.render(<LigaFlexAdmin detalle={detalle} pool={mockPool} onReload={jest.fn()} />);
    });

    const select = async (label: string) => {
      const chip = container.querySelector(`[aria-label^="${label}"]`) as HTMLButtonElement;
      await act(async () => {
        chip.click();
      });
      const tab = Array.from(container.querySelectorAll(".liga-flex-subtab")).find((t) =>
        t.textContent?.includes("Convocatoria")
      ) as HTMLButtonElement;
      await act(async () => {
        tab.click();
      });
      return {
        input: container.querySelector(".liga-flex-cupo-field input") as HTMLInputElement,
        badge: tab.querySelector(".liga-flex-subtab__badge")?.textContent,
      };
    };

    let j4 = await select("J4");
    expect(j4.input.value).toBe("16");
    expect(j4.badge).toBe("2/16");

    const j5 = await select("J5");
    expect(j5.input.value).toBe("16");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(j5.input, "12");
      j5.input.dispatchEvent(new Event("input", { bubbles: true }));
      j5.input.focus();
      j5.input.blur();
    });
    expect(saveCupo).toHaveBeenCalledTimes(1);
    expect(saveCupo).toHaveBeenCalledWith("jor-5", 12);

    const j5After = await select("J5");
    expect(j5After.input.value).toBe("12");
    expect(j5After.badge).toBe("0/12");

    j4 = await select("J4");
    expect(j4.input.value).toBe("16");
    expect(j4.badge).toBe("2/16");
  });

  it("resuelve el cupo con prioridad jornada > liga > canchas", () => {
    expect(resolveFlexJornadaCupo({ jornadaCupo: 12, ligaCupo: 16, canchas: 3 })).toBe(12);
    expect(resolveFlexJornadaCupo({ jornadaCupo: null, ligaCupo: 16, canchas: 3 })).toBe(16);
    expect(resolveFlexJornadaCupo({ jornadaCupo: undefined, ligaCupo: null, canchas: 4 })).toBe(16);
    expect(resolveFlexJornadaCupo({ jornadaCupo: 30, ligaCupo: 2, canchas: 2 })).toBe(12);
  });

  it("muestra acciones rápidas en header, barra de progreso en KPI y filtro por cancha con estado de partido", async () => {
    const detalleWithCourts: LigaDetalle = {
      ...mockDetalle,
      jornadas: [
        {
          ...mockDetalle.jornadas[0],
          estado: "in_progress",
          puntos_aplicados: false,
          parejas: [
            { id: "par-a", jugador1_id: "p1", jugador2_id: "p2" },
            { id: "par-b", jugador1_id: "p2", jugador2_id: "p1" },
          ],
          partidos: [
            {
              id: "m1",
              liga_id: "liga-flex-1",
              jornada_id: "jor-1",
              ronda: 1,
              cancha: 1,
              pareja1_id: "par-a",
              pareja2_id: "par-b",
              score_pareja1: 6,
              score_pareja2: 2,
              ganador_pareja_id: "par-a",
            },
            {
              id: "m2",
              liga_id: "liga-flex-1",
              jornada_id: "jor-1",
              ronda: 1,
              cancha: 2,
              pareja1_id: "par-a",
              pareja2_id: "par-b",
              score_pareja1: null,
              score_pareja2: null,
              ganador_pareja_id: null,
            },
          ],
        } as unknown as LigaDetalle["jornadas"][number],
        mockDetalle.jornadas[1],
      ],
    };

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={detalleWithCourts} pool={mockPool} onReload={jest.fn()} />
      );
    });

    const headerActions = container.querySelector(".liga-flex-header__top-actions");
    expect(headerActions?.textContent).toContain("Vista pública");
    expect(headerActions?.textContent).toContain("Copiar enlace");
    expect(headerActions?.textContent).toContain("Agregar jornada");
    expect(headerActions?.textContent).toContain("En curso");

    const progressFill = container.querySelector(
      ".liga-flex-kpi__progress-fill"
    ) as HTMLElement | null;
    expect(progressFill?.style.width).toBe("50%");

    const statuses = Array.from(
      container.querySelectorAll(".liga-flex-match-row__status")
    ).map((el) => el.textContent);
    expect(statuses).toEqual(["Finalizado", "Pendiente"]);

    const courtSelect = container.querySelector(
      'select[aria-label="Filtrar por cancha"]'
    ) as HTMLSelectElement | null;
    expect(courtSelect).not.toBeNull();
    expect(Array.from(courtSelect!.options).map((o) => o.textContent)).toEqual([
      "Todas",
      "Cancha 1",
      "Cancha 2",
    ]);

    await act(async () => {
      const selectSetter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value"
      )?.set;
      selectSetter?.call(courtSelect, "2");
      courtSelect?.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const filteredRows = container.querySelectorAll(".liga-flex-match-row");
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0].textContent).toContain("R01 · C2");
    expect(filteredRows[0].textContent).toContain("Pendiente");
  });

  it("muestra avatares de pareja y cambia al isotipo oficial de Riviera Open si no hay foto o falla la carga", async () => {
    const detalleMatchAvatars: LigaDetalle = {
      ...mockDetalle,
      jornadas: [
        {
          ...mockDetalle.jornadas[0],
          estado: "in_progress",
          puntos_aplicados: false,
          parejas: [
            { id: "par-a", jugador1_id: "p1", jugador2_id: "p2" },
            { id: "par-b", jugador1_id: "p2", jugador2_id: "p1" },
          ],
          partidos: [
            {
              id: "m1",
              liga_id: "liga-flex-1",
              jornada_id: "jor-1",
              ronda: 1,
              cancha: 1,
              pareja1_id: "par-a",
              pareja2_id: "par-b",
              score_pareja1: null,
              score_pareja2: null,
              ganador_pareja_id: null,
            },
          ],
        } as unknown as LigaDetalle["jornadas"][number],
        mockDetalle.jornadas[1],
      ],
    };

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={detalleMatchAvatars} pool={mockPool} onReload={jest.fn()} />
      );
    });

    const carlosImgs = Array.from(
      container.querySelectorAll(
        '.liga-flex-match-row img[src="https://example.com/carlos.jpg"]'
      )
    ) as HTMLImageElement[];
    expect(carlosImgs).toHaveLength(2);

    const fallbackImgsBefore = container.querySelectorAll(
      '.liga-flex-match-row img[src="/riviera-open-isotipo-white.png"]'
    );
    expect(fallbackImgsBefore).toHaveLength(2);

    await act(async () => {
      carlosImgs.forEach((img) => {
        img.dispatchEvent(new Event("error", { bubbles: false }));
      });
    });

    expect(
      container.querySelectorAll('.liga-flex-match-row img[src="https://example.com/carlos.jpg"]')
    ).toHaveLength(0);
    expect(
      container.querySelectorAll(
        '.liga-flex-match-row img[src="/riviera-open-isotipo-white.png"]'
      )
    ).toHaveLength(4);
  });

  it("exige iniciar la jornada antes de generar enfrentamientos y evita botones duplicados", async () => {
    const startSpy = jest
      .spyOn(ligaFlexService, "startFlexJornada")
      .mockResolvedValue(undefined);
    const saveRoundSpy = jest
      .spyOn(ligaFlexService, "saveFlexRound")
      .mockResolvedValue(undefined);

    const twelveIds = Array.from({ length: 12 }, (_, i) => `px-${i + 1}`);
    const twelvePlayers = twelveIds.map((id, i) => ({
      id,
      nombre: `Jugador ${i + 1}`,
      email: `j${i + 1}@club.com`,
      telefono: null,
      genero: "M" as const,
      nivel: null,
      estado: "activo" as const,
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
      categoria: "5ta_fuerza" as const,
      riviera_id: `RIV-000002${String(i).padStart(2, "0")}`,
      foto_url: null,
    }));

    const upcomingDetalle: LigaDetalle = {
      ...mockDetalle,
      jugadores: twelvePlayers,
      jornadas: [
        {
          ...mockDetalle.jornadas[0],
          estado: "upcoming",
          puntos_aplicados: false,
          parejas: [],
          partidos: [],
        } as unknown as LigaDetalle["jornadas"][number],
      ],
    };

    const upcomingBundle: ligaFlexService.FlexBundle = {
      ...mockBundle,
      jornadas: [
        {
          ...mockBundle.jornadas[0],
          programacionEstado: "vacia",
        },
      ],
      participantes: {
        "jor-1": twelveIds,
      },
    };

    jest.spyOn(ligaFlexService, "loadFlexLeague").mockResolvedValue(upcomingBundle);

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={upcomingDetalle} pool={twelvePlayers} onReload={jest.fn()} />
      );
    });

    // Con jornada "upcoming", no debe ofrecer botón "Generar enfrentamientos" ni "Generar ronda 1"
    const genButtonsWhileUpcoming = Array.from(
      container.querySelectorAll("button")
    ).filter((btn) =>
      /Generar enfrentamientos|Generar ronda/i.test(btn.textContent || "")
    );
    expect(genButtonsWhileUpcoming).toHaveLength(0);

    const startButtons = Array.from(container.querySelectorAll("button")).filter((btn) =>
      btn.textContent?.includes("Iniciar jornada")
    );
    expect(startButtons).toHaveLength(1);
    expect(container.textContent).toContain("Inicia la jornada para generar encuentros");

    await act(async () => {
      (startButtons[0] as HTMLButtonElement).click();
    });
    expect(startSpy).toHaveBeenCalledWith("jor-1", "liga-flex-1");

    // Una vez iniciada ("in_progress") y sin partidos, debe mostrar UN SOLO botón "Generar enfrentamientos"
    const inProgressDetalle: LigaDetalle = {
      ...upcomingDetalle,
      jornadas: [
        {
          ...upcomingDetalle.jornadas[0],
          estado: "in_progress",
        } as unknown as LigaDetalle["jornadas"][number],
      ],
    };

    await act(async () => {
      root.render(
        <LigaFlexAdmin detalle={inProgressDetalle} pool={twelvePlayers} onReload={jest.fn()} />
      );
    });

    const genButtonsWhenStarted = Array.from(
      container.querySelectorAll("button")
    ).filter((btn) =>
      /Generar enfrentamientos|Generar ronda/i.test(btn.textContent || "")
    );
    expect(genButtonsWhenStarted).toHaveLength(1);
    expect(genButtonsWhenStarted[0].textContent).toContain("Generar enfrentamientos");

    await act(async () => {
      (genButtonsWhenStarted[0] as HTMLButtonElement).click();
    });
    expect(saveRoundSpy).toHaveBeenCalledTimes(1);
  });

  it("al quitar un titular en administración sube automáticamente al primer reserva en orden FIFO", async () => {
    const fourteenPlayers = Array.from({ length: 14 }, (_, idx) => ({
      id: `p${idx + 1}`,
      nombre: idx === 12 ? "Luis Colombia" : idx === 13 ? "Fernando Bazán" : `Jugador ${idx + 1}`,
      email: `j${idx + 1}@club.com`,
      telefono: null,
      genero: "M" as const,
      nivel: null,
      estado: "activo" as const,
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
      categoria: "5ta_fuerza" as const,
      foto_url: null,
      riviera_id: `RIV-${String(idx + 1).padStart(8, "0")}`,
    }));
    const confirmedIds = fourteenPlayers.slice(0, 12).map((p) => p.id);
    const reserveIds = ["p13", "p14"];
    const saveRoster = jest
      .spyOn(ligaFlexService, "setFlexParticipantes")
      .mockResolvedValue(undefined);
    const removeReserve = jest
      .spyOn(ligaFlexService, "removeFlexReserva")
      .mockResolvedValue(undefined);

    const upcomingDetalle: LigaDetalle = {
      ...mockDetalle,
      jornadas: [
        {
          id: "jor-4",
          liga_id: "liga-flex-1",
          numero: 4,
          fecha: "2026-12-21",
          estado: "upcoming",
          parejas: [],
          partidos: [],
        } as unknown as LigaDetalle["jornadas"][number],
      ],
      jugadores: fourteenPlayers as unknown as LigaDetalle["jugadores"],
    };

    jest.spyOn(ligaFlexService, "loadFlexLeague").mockResolvedValue({
      ...mockBundle,
      config: { ...mockBundle.config, jugadoresMax: 12 },
      jornadas: [
        {
          jornadaId: "jor-4",
          ligaId: "liga-flex-1",
          canchas: 3,
          rondas: 5,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "19:00",
          horaFin: "21:00",
          seed: null,
          programacionEstado: "vacia",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: { "jor-4": confirmedIds },
      reservas: { "jor-4": reserveIds },
    });

    await act(async () => {
      root.render(
        <LigaFlexAdmin
          detalle={upcomingDetalle}
          pool={fourteenPlayers}
          onReload={jest.fn()}
        />
      );
    });

    const convocatoriaSubtab = Array.from(
      container.querySelectorAll(".liga-flex-subtab")
    ).find((tab) =>
      tab.textContent?.includes("Convocatoria")
    ) as HTMLButtonElement;
    await act(async () => {
      convocatoriaSubtab.click();
    });

    const quitarBtn = container.querySelector(
      'button[aria-label="Quitar a Jugador 1"]'
    ) as HTMLButtonElement | null;
    expect(quitarBtn).not.toBeNull();

    await act(async () => {
      quitarBtn?.click();
    });

    expect(saveRoster).toHaveBeenCalledWith("jor-4", [
      ...confirmedIds.slice(1),
      "p13",
    ]);
    expect(removeReserve).toHaveBeenCalledWith("jor-4", "p13");
    expect(container.textContent).toContain(
      "Luis Colombia subió automáticamente de reserva a confirmado."
    );
  });
});
