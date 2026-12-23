/**
 * @jest-environment jsdom
 */
import React from "react";
import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JugadorClubRankingsDirectory } from "./JugadorClubRankingsDirectory";
import type { PlayerClubRankingEntry } from "../../lib/rivieraJugadores/playerClubRankings";

function makeAccount(
  overrides: Partial<PlayerClubRankingEntry>
): PlayerClubRankingEntry {
  return {
    organizadorId: "org-x",
    clubName: "Club X",
    points: 100,
    posicion: 5,
    posicionLoading: false,
    rankingUrl: "/ranking/o/org-x/varonil",
    isContextClub: false,
    isRegistrationClub: false,
    ...overrides,
  };
}

describe("JugadorClubRankingsDirectory", () => {
  it("muestra siempre primero el club de registro con badge 'Club de registro' y luego los demás clubes con Ver ranking", async () => {
    const onSelectClub = jest.fn();
    const accounts: PlayerClubRankingEntry[] = [
      makeAccount({
        organizadorId: "org-padelito",
        clubName: "Padelito Warehouse",
        points: 885,
        posicion: 1,
        rankingUrl: "/ranking/o/org-padelito/varonil",
        isContextClub: true,
        isRegistrationClub: false,
      }),
      makeAccount({
        organizadorId: "org-hack",
        clubName: "Hack Pádel",
        points: 715,
        posicion: 6,
        rankingUrl: "/ranking/o/org-hack/varonil",
        isContextClub: false,
        isRegistrationClub: false,
      }),
      makeAccount({
        organizadorId: "org-ro",
        clubName: "Riviera Open",
        points: -570,
        posicion: 136,
        rankingUrl: "/ranking/o/org-ro/varonil",
        isContextClub: false,
        isRegistrationClub: true,
      }),
    ];

    render(
      <JugadorClubRankingsDirectory
        accounts={accounts}
        onSelectClub={onSelectClub}
      />
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);

    // 1. Primer lugar obligatorio: club de registro con badge "Club de registro"
    expect(within(buttons[0]).getByText("Ranking Riviera Open")).toBeInTheDocument();
    expect(within(buttons[0]).getByText("Club de registro")).toBeInTheDocument();
    expect(within(buttons[0]).getByText("#136")).toBeInTheDocument();
    expect(within(buttons[0]).getByText("-570 pts")).toBeInTheDocument();
    expect(within(buttons[0]).getByText("Ver ranking")).toBeInTheDocument();

    // 2. Después los demás clubes ordenados por puntos sin badge de registro
    expect(
      within(buttons[1]).getByText("Ranking Padelito Warehouse")
    ).toBeInTheDocument();
    expect(within(buttons[1]).queryByText("Club de registro")).toBeNull();
    expect(within(buttons[1]).getByText("#1")).toBeInTheDocument();
    expect(within(buttons[1]).getByText("885 pts")).toBeInTheDocument();

    expect(within(buttons[2]).getByText("Ranking Hack Pádel")).toBeInTheDocument();
    expect(within(buttons[2]).queryByText("Club de registro")).toBeNull();
    expect(within(buttons[2]).getByText("#6")).toBeInTheDocument();
    expect(within(buttons[2]).getByText("715 pts")).toBeInTheDocument();

    // Solo navega si el jugador hace clic explícitamente
    expect(onSelectClub).not.toHaveBeenCalled();
    await userEvent.click(buttons[2]);
    expect(onSelectClub).toHaveBeenCalledTimes(1);
    expect(onSelectClub).toHaveBeenCalledWith(
      expect.objectContaining({
        organizadorId: "org-hack",
        rankingUrl: "/ranking/o/org-hack/varonil",
      })
    );
  });

  it("muestra estado limpio cuando ningún club tiene puntos ni posición", () => {
    render(
      <JugadorClubRankingsDirectory
        accounts={[
          makeAccount({
            organizadorId: "org-ro",
            clubName: "Riviera Open",
            points: 0,
            posicion: null,
            isRegistrationClub: true,
          }),
        ]}
        onSelectClub={jest.fn()}
      />
    );

    expect(screen.getByText("Sin clasificación activa aún")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
