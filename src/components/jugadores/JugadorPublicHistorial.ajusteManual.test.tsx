import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { JugadorPublicHistorial } from "./JugadorPublicHistorial";
import {
  computePublicProfileStats,
  participacionToHistorialItem,
} from "../../lib/rivieraJugadores/historialDisplay";
import type { JugadorParticipacion } from "../../lib/rivieraJugadores/types";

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

describe("Clasificación de ajustes manuales en historial de carrera", () => {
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
    fecha: "2026-11-28",
    puntos_obtenidos: -1000,
    metadata: {
      subtipo: "ajuste_manual",
      delta: -1000,
      motivo: "Corrección de captura",
      club_name: "Riviera Open",
    },
  });

  const ligaReal = makeParticipacion({
    id: "liga-real-1",
    tipo_evento: "liga",
    evento_nombre: "Riviera League Flex · Jornada 1",
    fecha: "2026-11-20",
    puntos_obtenidos: 100,
    metadata: {
      club_name: "Riviera Open",
      liga_nombre: "Riviera League Flex",
      jornada_numero: 1,
      posicion: 1,
    },
  });

  it("clasifica ajustes manuales como Ajuste de puntos (no Liga) y los excluye del filtro, contador y estadísticas de Liga", () => {
    const itemPos = participacionToHistorialItem(ajustePositivo, {
      categoriaFallback: "5ta_fuerza",
    });
    const itemNeg = participacionToHistorialItem(ajusteNegativo, {
      categoriaFallback: "5ta_fuerza",
    });
    const itemLiga = participacionToHistorialItem(ligaReal, {
      categoriaFallback: "5ta_fuerza",
    });

    expect(itemPos.modalidadId).toBe("ajuste_manual");
    expect(itemPos.modalidadLabel).toBe("Ajuste de puntos");
    expect(itemPos.esAjusteManual).toBe(true);
    expect(itemPos.eventoDescripcion).toBe("Ajuste");

    expect(itemNeg.modalidadId).toBe("ajuste_manual");
    expect(itemNeg.esAjusteManual).toBe(true);
    expect(itemNeg.eventoDescripcion).toBe("Corrección de captura");

    expect(itemLiga.modalidadId).toBe("liga");
    expect(itemLiga.modalidadLabel).toBe("Liga");
    expect(itemLiga.esAjusteManual).toBe(false);

    // Estadísticas deportivas excluyen ambos ajustes manuales
    const stats = computePublicProfileStats([
      ajustePositivo,
      ajusteNegativo,
      ligaReal,
    ]);
    expect(stats.ligas).toBe(1);
    expect(stats.eventosJugados).toBe(1);

    render(
      <JugadorPublicHistorial
        participaciones={[ajustePositivo, ajusteNegativo, ligaReal]}
        categoriaFallback="5ta_fuerza"
      />
    );

    // Todos cuenta los 3; Liga cuenta solo la participación real (1)
    expect(screen.getByRole("tab", { name: "Todos (3)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Liga (1)" })).toBeInTheDocument();

    // En Todos se muestran ambos ajustes con formato compacto, motivo y signo real
    expect(screen.getAllByText("Ajuste de puntos")).toHaveLength(2);
    expect(screen.getByText("+400 pts")).toBeInTheDocument();
    expect(screen.getByText("-1,000 pts")).toBeInTheDocument();
    expect(screen.getByText("Motivo: Ajuste")).toBeInTheDocument();
    expect(screen.getByText("Motivo: Corrección de captura")).toBeInTheDocument();

    // Al pulsar Liga (1), solo aparece la participación real de liga (ningún ajuste manual)
    fireEvent.click(screen.getByRole("tab", { name: "Liga (1)" }));
    expect(
      screen.getByText("Riviera League Flex · Jornada 1")
    ).toBeInTheDocument();
    expect(screen.queryByText("Ajuste de puntos")).not.toBeInTheDocument();
    expect(screen.queryByText("Motivo: Ajuste")).not.toBeInTheDocument();
  });
});
