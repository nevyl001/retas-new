import React from "react";
import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JugadorPublicHistorial } from "./JugadorPublicHistorial";
import type { JugadorParticipacion } from "../../lib/rivieraJugadores/types";

function makeDueloParticipacion(
  overrides: Partial<JugadorParticipacion> = {}
): JugadorParticipacion {
  return {
    id: "jp-duelo-1",
    jugador_id: "rj-nevyl",
    tipo_evento: "duelo_2v2",
    evento_id: "b89a44aa-a339-4742-b83b-c1316adf6d52",
    evento_nombre: "Duelo 2 Vs 2",
    fecha: "2026-12-14",
    pareja_con: "Charly Rodríguez",
    resultado: "victoria",
    sets_favor: 12,
    sets_contra: 2,
    puntos_obtenidos: 50,
    metadata: {
      subtipo: "duelo_2v2_cierre",
      modalidad: "duelo_2v2",
      modalidad_label: "Duelo 2 vs 2",
      organizador_id: "org-padelito",
      club_name: "Padelito Warehouse",
      rival: "Kevin perez / Brandon perez",
      sets_favor_duelo: 2,
      sets_contra_duelo: 0,
      partidos_ganados: 1,
      partidos_perdidos: 0,
      partidos_jugados: 1,
      partidos_detalle: [
        {
          id: "b89a44aa-a339-4742-b83b-c1316adf6d52",
          ronda: 1,
          fase: "Duelo",
          rival: "Kevin perez / Brandon perez",
          games_favor: 12,
          games_contra: 2,
          resultado: "win",
          fecha: "2026-12-14T23:53:57.989Z",
        },
      ],
    },
    created_at: "2026-12-14T23:54:00.000Z",
    ...overrides,
  };
}

describe("JugadorPublicHistorial — Duelo 2 vs 2", () => {
  it("muestra Duelo 2 vs 2 en Toda la actividad y en Retas con fecha, club, rival y +50 pts / +20 pts", async () => {
    const winRow = makeDueloParticipacion();
    const lossRow = makeDueloParticipacion({
      id: "jp-duelo-2",
      jugador_id: "rj-kevin",
      resultado: "derrota",
      sets_favor: 2,
      sets_contra: 12,
      puntos_obtenidos: 20,
      metadata: {
        subtipo: "duelo_2v2_cierre",
        modalidad: "duelo_2v2",
        organizador_id: "org-padelito",
        club_name: "Padelito Warehouse",
        rival: "Nevyl / Charly Rodríguez",
        sets_favor_duelo: 0,
        sets_contra_duelo: 2,
        partidos_ganados: 0,
        partidos_perdidos: 1,
        partidos_jugados: 1,
      },
    });

    render(<JugadorPublicHistorial participaciones={[winRow, lossRow]} />);

    // Toda la actividad (2) y Retas (2)
    expect(
      screen.getByRole("tab", { name: /Toda la actividad.*2/i })
    ).toBeInTheDocument();
    const retasTab = screen.getByRole("tab", { name: /Retas.*2/i });
    expect(retasTab).toBeInTheDocument();

    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getAllByText("Duelo 2 vs 2")).toHaveLength(2);
    expect(
      within(panel).getAllByText("Pareja fija · Padelito Warehouse")
    ).toHaveLength(2);
    expect(
      within(panel).getByText("Victoria 2–0 vs Kevin perez / Brandon perez")
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("Derrota 0–2 vs Nevyl / Charly Rodríguez")
    ).toBeInTheDocument();
    expect(within(panel).getByText("+50 pts")).toBeInTheDocument();
    expect(within(panel).getByText("+20 pts")).toBeInTheDocument();
    expect(within(panel).queryByText(/No aplica/i)).not.toBeInTheDocument();

    await userEvent.click(retasTab);
    expect(
      within(screen.getByRole("tabpanel")).getByText(
        "Victoria 2–0 vs Kevin perez / Brandon perez"
      )
    ).toBeInTheDocument();
  });
});
