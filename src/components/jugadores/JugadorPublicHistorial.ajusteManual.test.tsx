import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { JugadorPublicHistorial } from "./JugadorPublicHistorial";
import { JugadorPublicFichaAside } from "./JugadorPublicFichaAside";
import { RatingNivel, formatRatingVariation } from "./RatingNivel";
import {
  computePublicProfileStats,
  participacionToHistorialItem,
} from "../../lib/rivieraJugadores/historialDisplay";
import type {
  JugadorParticipacion,
  RatingHistorialEntry,
} from "../../lib/rivieraJugadores/types";

function makeParticipacion(
  patch: Partial<JugadorParticipacion>
): JugadorParticipacion {
  return {
    id: "p-1",
    jugador_id: "jug-1",
    tipo_evento: "liga",
    evento_id: "ev-1",
    evento_nombre: "Evento",
    fecha: "2026-11-28",
    pareja_con: null,
    resultado: "participación",
    sets_favor: 0,
    sets_contra: 0,
    puntos_obtenidos: 0,
    metadata: {},
    created_at: "2026-11-28T12:00:00Z",
    ...patch,
  };
}

describe("Clasificación de ajustes manuales, Flex League, filtros y paginación en historial de carrera", () => {
  const ajustePositivo = makeParticipacion({
    id: "adj-pos",
    tipo_evento: "liga",
    evento_nombre: "Ajuste manual (+400 pts): Ajuste",
    fecha: "2026-11-28",
    puntos_obtenidos: 400,
    metadata: {
      subtipo: "ajuste_manual",
      delta: 400,
      motivo: "Ajuste",
      club_name: "Riviera Open",
    },
  });

  const ajusteNegativo = makeParticipacion({
    id: "adj-neg",
    tipo_evento: "liga",
    evento_nombre: "Ajuste manual (-1000 pts): Corrección de captura",
    fecha: "2026-11-27",
    puntos_obtenidos: -1000,
    metadata: {
      subtipo: "ajuste_manual",
      delta: -1000,
      motivo: "Corrección de captura",
      club_name: "Riviera Open",
    },
  });

  const ajusteDeLiga = makeParticipacion({
    id: "adj-liga",
    tipo_evento: "liga",
    evento_nombre: "Ajuste manual (+50 pts): Bono de jornada",
    fecha: "2026-11-26",
    puntos_obtenidos: 50,
    metadata: {
      subtipo: "ajuste_manual",
      delta: 50,
      motivo: "Bono de jornada",
      liga_id: "liga-1",
      liga_nombre: "Liga Nocturna",
      club_name: "Riviera Open",
    },
  });

  const flexLeagueRow = makeParticipacion({
    id: "flex-1",
    tipo_evento: "liga",
    evento_nombre: "Riviera League Flex · Jornada 1",
    fecha: "2026-11-20",
    puntos_obtenidos: 100,
    metadata: {
      modalidad: "flex_league",
      modalidad_label: "Liga Flex",
      club_name: "Riviera Open",
      liga_nombre: "Riviera League Flex",
      jornada_numero: 1,
      posicion_jornada: 1,
      partidos_ganados: 3,
      partidos_perdidos: 1,
      flex_puntos_jornada: 12,
      puntos_evento: 100,
    },
  });

  it("clasifica ajustes manuales, omite motivos redundantes y distingue Flex League (pts de jornada + ranking del club)", () => {
    const itemPos = participacionToHistorialItem(ajustePositivo, {
      categoriaFallback: "5ta_fuerza",
    });
    expect(itemPos.modalidadId).toBe("ajuste_manual");
    expect(itemPos.esAjusteManual).toBe(true);

    // Estadísticas deportivas excluyen todos los ajustes manuales
    const stats = computePublicProfileStats([
      ajustePositivo,
      ajusteNegativo,
      ajusteDeLiga,
      flexLeagueRow,
    ]);
    expect(stats.ligas).toBe(1);
    expect(stats.eventosJugados).toBe(1);

    render(
      <JugadorPublicHistorial
        participaciones={[
          ajustePositivo,
          ajusteNegativo,
          ajusteDeLiga,
          flexLeagueRow,
        ]}
        categoriaFallback="5ta_fuerza"
      />
    );

    // Toda la actividad cuenta los 4; Liga cuenta solo la participación real (1)
    expect(
      screen.getByRole("tab", { name: "Toda la actividad (4)" })
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Liga (1)" })).toBeInTheDocument();

    // Ajustes sin relación explícita con liga muestran "Ajuste de puntos"; con liga_id muestran "Ajuste de liga"
    expect(screen.getAllByText("Ajuste de puntos")).toHaveLength(2);
    expect(screen.getByText("Ajuste de liga")).toBeInTheDocument();
    expect(screen.getByText("+400 pts")).toBeInTheDocument();
    expect(screen.getByText("−1,000 pts")).toBeInTheDocument();

    // Omite textos redundantes como "Motivo: Ajuste" pero conserva motivos informativos
    expect(screen.queryByText(/Motivo: Ajuste/i)).not.toBeInTheDocument();
    expect(screen.getByText("Corrección de captura")).toBeInTheDocument();
    expect(screen.getByText("Bono de jornada")).toBeInTheDocument();

    // Flex League conserva pts de jornada internos y acredita Ranking del Club
    expect(screen.getByText("12 pts de jornada")).toBeInTheDocument();
    expect(screen.getByText("+100 pts")).toBeInTheDocument();
    expect(screen.queryByText("No aplica")).not.toBeInTheDocument();

    // Al pulsar Liga (1), solo aparece la participación real de liga (ningún ajuste manual)
    fireEvent.click(screen.getByRole("tab", { name: "Liga (1)" }));
    expect(
      screen.getByText("Riviera League Flex · Jornada 1")
    ).toBeInTheDocument();
    expect(screen.queryByText("Ajuste de puntos")).not.toBeInTheDocument();

    // Al pulsar un filtro vacío muestra mensaje claro
    fireEvent.click(screen.getByRole("tab", { name: "Torneos" }));
    expect(
      screen.getByText("No hay actividades registradas en Torneos.")
    ).toBeInTheDocument();
  });

  it("mantiene orden estable al cargar más, evita duplicados con fechas repetidas y actualiza contadores del filtro activo", () => {
    jest.useFakeTimers();
    try {
      // 11 retas (varias en la misma fecha) + 2 torneos + 1 duplicado intencional en otrosClubes
      const retas: JugadorParticipacion[] = Array.from({ length: 11 }, (_, idx) => {
        const num = String(idx + 1).padStart(2, "0");
        return makeParticipacion({
          id: `reta-${num}`,
          tipo_evento: "reta",
          evento_id: `ev-reta-${num}`,
          evento_nombre: `Reta Empatada ${num}`,
          // Todas comparten la misma fecha para probar orden determinista
          fecha: "2026-11-18",
          created_at: `2026-11-18T12:${num}:00Z`,
          puntos_obtenidos: 50,
          metadata: {
            formato: "round_robin",
            club_name: "Hack Pádel",
            posicion: 1,
            partidos_ganados: 3,
            partidos_perdidos: 1,
          },
        });
      });

      const torneos: JugadorParticipacion[] = [
        makeParticipacion({
          id: "torneo-01",
          tipo_evento: "torneo_express",
          evento_id: "ev-t1",
          evento_nombre: "Torneo Primavera",
          fecha: "2026-11-19",
          created_at: "2026-11-19T10:00:00Z",
          puntos_obtenidos: 150,
          metadata: { placement: "campeon", club_name: "Riviera Open" },
        }),
        makeParticipacion({
          id: "torneo-02",
          tipo_evento: "torneo_express",
          evento_id: "ev-t2",
          evento_nombre: "Torneo Verano",
          fecha: "2026-11-17",
          created_at: "2026-11-17T10:00:00Z",
          puntos_obtenidos: 100,
          metadata: { placement: "subcampeon", club_name: "Riviera Open" },
        }),
      ];

      render(
        <JugadorPublicHistorial
          participaciones={[...retas, ...torneos]}
          otrosClubesParticipaciones={[retas[0], retas[5]]}
          categoriaFallback="5ta_fuerza"
        />
      );

      // Deduplicado: 11 + 2 = 13 en Toda la actividad (no 15)
      expect(
        screen.getByRole("tab", { name: "Toda la actividad (13)" })
      ).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Retas (11)" })).toBeInTheDocument();
      expect(
        screen.getByRole("tab", { name: "Torneos (2)" })
      ).toBeInTheDocument();

      // Primera página: 8 filas visibles, 5 restantes
      const list = screen.getByRole("list");
      expect(within(list).getAllByRole("listitem")).toHaveLength(8);
      const moreBtn = screen.getByRole("button", {
        name: "Ver más (5 restantes)",
      });

      fireEvent.click(moreBtn);
      act(() => {
        jest.runAllTimers();
      });

      // Tras cargar más: 13 filas totales, sin duplicados y en orden determinista
      const allItems = within(screen.getByRole("list")).getAllByRole("listitem");
      expect(allItems).toHaveLength(13);
      const titles = allItems.map(
        (li) => within(li).getByText(/^(Torneo (Primavera|Verano)|Reta Empatada \d{2})$/).textContent
      );
      expect(new Set(titles).size).toBe(13);
      expect(titles[0]).toBe("Torneo Primavera");
      expect(titles[1]).toBe("Reta Empatada 11");
      expect(titles[11]).toBe("Reta Empatada 01");
      expect(titles[12]).toBe("Torneo Verano");

      // Al cambiar al filtro Retas (11), reinicia paginación a 8 y muestra 3 restantes
      fireEvent.click(screen.getByRole("tab", { name: "Retas (11)" }));
      expect(
        within(screen.getByRole("list")).getAllByRole("listitem")
      ).toHaveLength(8);
      expect(
        screen.getByRole("button", { name: "Ver más (3 restantes)" })
      ).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Resumen deportivo y Nivel de juego (casos borde)", () => {
  it("muestra Sin partidos en perfiles sin encuentros y Sin datos cuando falta la fuente", () => {
    const { rerender } = render(
      <JugadorPublicFichaAside
        puntosRanking={400}
        puntosScopeLabel="Ranking Riviera Open"
        retas={0}
        torneosExpress={0}
        victorias={0}
        partidosPerdidos={0}
        winRate={null}
        statsAvailable={true}
      />
    );

    expect(screen.getByText("400")).toBeInTheDocument();
    expect(screen.getAllByText("Sin partidos").length).toBeGreaterThanOrEqual(2);

    rerender(
      <JugadorPublicFichaAside
        puntosRanking={null}
        puntosScopeLabel="Ranking Riviera Open"
        retas={0}
        torneosExpress={0}
        victorias={0}
        partidosPerdidos={0}
        winRate={null}
        statsAvailable={false}
      />
    );

    expect(screen.getAllByText("Sin datos").length).toBeGreaterThanOrEqual(3);
  });

  it("inicia evolución plegada y formatea variaciones reales y Sin cambio (nunca +0.00 ni -0.00)", () => {
    const moves: RatingHistorialEntry[] = [
      {
        id: "m1",
        fecha: "2026-11-25T10:00:00Z",
        rating_antes: 3.56,
        rating_despues: 3.56,
        delta: 0.002,
        modo_juego: "reta_rr",
        descripcion: "",
      },
      {
        id: "m2",
        fecha: "2026-11-23T10:00:00Z",
        rating_antes: 3.5,
        rating_despues: 3.57,
        delta: 0.07,
        modo_juego: "reta_rr",
        descripcion: "",
      },
      {
        id: "m3",
        fecha: "2026-11-21T10:00:00Z",
        rating_antes: 3.49,
        rating_despues: 3.43,
        delta: -0.06,
        modo_juego: "americano",
        descripcion: "",
      },
    ];

    expect(formatRatingVariation(moves[0])).toEqual({
      tone: "neutral",
      deltaText: "Sin cambio",
      transitionText: "3.56 → 3.56",
    });
    expect(formatRatingVariation(moves[1])).toEqual({
      tone: "up",
      deltaText: "+0.07",
      transitionText: "3.50 → 3.57",
    });
    expect(formatRatingVariation(moves[2])).toEqual({
      tone: "down",
      deltaText: "−0.06",
      transitionText: "3.49 → 3.43",
    });

    render(
      <RatingNivel
        layout="standalone"
        density="compact"
        rating={3.56}
        fiabilidad={1}
        partidosJugados={128}
        historial={moves}
      />
    );

    // Inicia plegado
    expect(screen.queryByText("3.50 → 3.57")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /Ver evolución/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("3.50 → 3.57")).toBeInTheDocument();
    expect(screen.getByText("(+0.07)")).toBeInTheDocument();
    expect(screen.getByText("Sin cambio")).toBeInTheDocument();
    expect(screen.queryByText(/\+0\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText(/-0\.00|−0\.00/)).not.toBeInTheDocument();
  });
});
