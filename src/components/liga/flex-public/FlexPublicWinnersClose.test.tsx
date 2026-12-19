/* eslint-disable testing-library/no-container, testing-library/no-node-access */
import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  FlexPublicWinnersClose,
  type FlexWinnersPodiumPlayer,
} from "./FlexPublicWinnersClose";

function buildPlayers(): FlexWinnersPodiumPlayer[] {
  return [
    {
      jugadorId: "p1",
      posicion: 1,
      nombre: "Daniel Zepeda",
      puntos: 100,
      fotoUrl: "https://cdn.example.com/daniel.jpg",
      partidos: 5,
      ganados: 5,
      perdidos: 0,
      gamesFavor: 26,
      gamesContra: 12,
      diferencia: 14,
      rating: 4.12,
    },
    {
      jugadorId: "p2",
      posicion: 2,
      nombre: "Juan José Jaramillo",
      puntos: 90,
      fotoUrl: "https://cdn.example.com/juan.jpg",
      partidos: 5,
      ganados: 4,
      perdidos: 1,
      diferencia: 7,
      rating: 3.85,
    },
    {
      jugadorId: "p3",
      posicion: 3,
      nombre: "Alejandro M",
      puntos: 80,
      fotoUrl: null,
      partidos: 5,
      ganados: 3,
      perdidos: 2,
      diferencia: 2,
      rating: null,
    },
  ];
}

describe("FlexPublicWinnersClose", () => {
  it("no renderiza nada cuando no hay jugadores en el podio", () => {
    const { container } = render(
      <FlexPublicWinnersClose
        leagueName="Riviera League Flex"
        jornadaNumero={3}
        fecha="18 dic"
        club="Padelito Warehouse"
        categoria="5ª Fuerza"
        podium={[]}
        totalPlayers={12}
        scoredMatches={15}
        completedRounds={5}
      />
    );
    expect(container.querySelector(".flex-pub-jornada-close")).toBeNull();
  });

  it("separa encabezado y pie fuera de las fotos y muestra Official Club Card ante falta o error de imagen", () => {
    const { container } = render(
      <FlexPublicWinnersClose
        leagueName="Riviera League Flex"
        jornadaNumero={3}
        fecha="18 dic"
        club="Padelito Warehouse"
        categoria="5ª Fuerza"
        podium={buildPlayers()}
        totalPlayers={12}
        scoredMatches={15}
        completedRounds={5}
      />
    );

    const section = container.querySelector(".flex-pub-jornada-close");
    expect(section).not.toBeNull();
    expect(screen.queryByRole("button", { name: /compartir|copiar|descargar/i })).toBeNull();

    const cards = Array.from(
      container.querySelectorAll(".flex-pub-jornada-close__card")
    );
    expect(cards).toHaveLength(3);
    expect(section!.textContent).toContain("#1 · Primer lugar");
    expect(section!.textContent).toContain("#2 · Segundo lugar");
    expect(section!.textContent).toContain("#3 · Tercer lugar");
    expect(section!.textContent).not.toMatch(/campeón|subcampeón/i);

    // Ninguna etiqueta de posición, nombre ni puntaje está dentro del contenedor multimedia
    for (const card of cards) {
      const media = card.querySelector(".flex-pub-jornada-close__media");
      expect(media).not.toBeNull();
      expect(media!.querySelector(".flex-pub-jornada-close__place")).toBeNull();
      expect(media!.querySelector(".flex-pub-jornada-close__pts")).toBeNull();
      expect(media!.querySelector(".flex-pub-jornada-close__name")).toBeNull();
    }

    // #3 sin foto muestra Official Club Card con isotipo oficial e iniciales "AM"
    const thirdCard = cards[2]!;
    const clubCard = within(thirdCard as HTMLElement).getByTestId(
      "flex-winners-club-card"
    );
    expect(
      within(clubCard).getByTestId("flex-winners-club-mark")
    ).toHaveAttribute("src", "/riviera-open-isotipo-white.png");
    expect(clubCard.textContent).toContain("AM");

    // #2 con onError cae limpiamente a Official Club Card con "JJ"
    const secondCard = cards[1]!;
    const p2Photo = within(secondCard as HTMLElement).getByAltText(
      "Retrato de Juan José Jaramillo"
    );
    fireEvent.error(p2Photo);
    const secondFallback = within(secondCard as HTMLElement).getByTestId(
      "flex-winners-club-card"
    );
    expect(
      within(secondFallback).getByTestId("flex-winners-club-mark")
    ).toHaveAttribute("src", "/riviera-open-isotipo-white.png");
    expect(secondFallback.textContent).toContain("JJ");

    // Encabezado, resumen real y cierre editorial completos sin NaN ni datos inventados
    expect(section!.textContent).toContain("18 dic · Padelito Warehouse · 5ª Fuerza");
    expect(section!.textContent).toContain("Daniel Zepeda");
    expect(section!.textContent).not.toContain("Ventaja líder");
    expect(section!.textContent).toContain("12");
    expect(section!.textContent).toContain("15");
    expect(section!.textContent).toContain("26 GF · 12 GC · Dif. +14 · 5 PJ · 5 PG · Nivel 4.12");
    expect(section!.textContent).not.toContain("NaN");
  });

  it("maneja empate en puntos y menos de 3 jugadores sin placeholders vacíos ni ceros falsos", () => {
    const tied: FlexWinnersPodiumPlayer[] = [
      {
        jugadorId: "p1",
        posicion: 1,
        nombre: "Sofía Reyes",
        puntos: 95,
        fotoUrl: null,
        partidos: null,
        ganados: null,
        perdidos: null,
        diferencia: null,
        rating: null,
      },
      {
        jugadorId: "p2",
        posicion: 2,
        nombre: "Camila Vega",
        puntos: 95,
        fotoUrl: null,
        partidos: null,
        ganados: null,
        perdidos: null,
        diferencia: null,
        rating: null,
      },
    ];

    const { container, rerender } = render(
      <FlexPublicWinnersClose
        leagueName="Riviera League Flex"
        jornadaNumero={4}
        fecha={null}
        club={null}
        categoria={null}
        podium={tied}
        totalPlayers={null}
        scoredMatches={null}
        completedRounds={null}
      />
    );

    expect(
      container.querySelector(".flex-pub-jornada-close__podium--pair")
    ).not.toBeNull();
    expect(
      container.querySelectorAll(".flex-pub-jornada-close__card")
    ).toHaveLength(2);
    expect(
      screen.getByText(/criterio de desempate oficial/i)
    ).toBeInTheDocument();
    expect(container.querySelector(".flex-pub-jornada-close__stats")).toBeNull();
    expect(container.textContent).not.toContain("NaN");

    // Caso con 1 solo jugador en el podio: centrado sin métricas artificiales
    rerender(
      <FlexPublicWinnersClose
        leagueName="Riviera League Flex"
        jornadaNumero={4}
        fecha={null}
        club={null}
        categoria={null}
        podium={[tied[0]!]}
        totalPlayers={null}
        scoredMatches={null}
        completedRounds={null}
      />
    );

    expect(
      container.querySelector(".flex-pub-jornada-close__podium--single")
    ).not.toBeNull();
    expect(
      container.querySelectorAll(".flex-pub-jornada-close__card")
    ).toHaveLength(1);
    expect(container.querySelector(".flex-pub-jornada-close__summary")).toHaveClass(
      "is-message-only"
    );
    expect(container.querySelector(".flex-pub-jornada-close__metrics")).toBeNull();
  });
});
