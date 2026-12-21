import React from "react";
import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import { JugadorPublicHistorial } from "./JugadorPublicHistorial";
import type { JugadorParticipacion } from "../../lib/rivieraJugadores/types";

function makeFlexParticipacion(
  posicion: number,
  rankingPts: number,
  jornadaPts: number
): JugadorParticipacion {
  return {
    id: `jp-flex-${posicion}`,
    jugador_id: `rj-${posicion}`,
    tipo_evento: "liga",
    evento_id: "liga-flex-1",
    evento_nombre: "Riviera League Flex · Jornada 3",
    fecha: "2026-12-12",
    resultado: posicion === 1 ? "victoria" : "derrota",
    sets_favor: 0,
    sets_contra: 0,
    puntos_obtenidos: rankingPts,
    metadata: {
      subtipo: "liga_jornada",
      modalidad: "flex_league",
      modalidad_label: "Liga Flex",
      organizador_id: "org-padelito",
      club_name: "Padelito Warehouse",
      posicion_jornada: posicion,
      total_participantes: 16,
      lugar: `${posicion}º de 16`,
      flex_puntos_jornada: jornadaPts,
      puntos_evento: rankingPts,
      puntos_aplicados: true,
    },
    created_at: "2026-12-12T23:00:00.000Z",
  } as JugadorParticipacion;
}

describe("JugadorPublicHistorial — Liga Flex «En Riviera Open todo cuenta»", () => {
  it("muestra los pts de Ranking (100/75/50/25) separados de los pts internos de jornada", () => {
    const rows = [
      makeFlexParticipacion(1, 100, 9),
      makeFlexParticipacion(2, 75, 7),
      makeFlexParticipacion(3, 50, 6),
      makeFlexParticipacion(9, 25, 2),
    ];
    render(<JugadorPublicHistorial participaciones={rows} />);
    const panel = screen.getByRole("tabpanel");

    for (const pts of ["+100 pts", "+75 pts", "+50 pts", "+25 pts"]) {
      expect(within(panel).getByText(pts)).toBeInTheDocument();
    }
    expect(within(panel).getByText("9 pts de jornada")).toBeInTheDocument();
    expect(within(panel).getByText("2 pts de jornada")).toBeInTheDocument();
    expect(within(panel).queryByText(/No aplica/i)).not.toBeInTheDocument();
    expect(within(panel).queryByText("0 pts")).not.toBeInTheDocument();
  });
});
