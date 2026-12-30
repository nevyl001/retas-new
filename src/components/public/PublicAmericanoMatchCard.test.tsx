/**
 * @jest-environment jsdom
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { PublicAmericanoMatchCard } from "./PublicAmericanoMatchCard";
import { PublicDuelMatchBoard } from "./PublicDuelMatchBoard";
import type { AmericanoSnapshotMatch } from "../../lib/americanoDinamicoStorage";

const match = {
  id: "m1",
  court: 1,
  teamA: [
    { id: "a", name: "Ana" },
    { id: "b", name: "Beto" },
  ],
  teamB: [
    { id: "c", name: "Carla" },
    { id: "d", name: "Diego" },
  ],
} as unknown as AmericanoSnapshotMatch;

it("identifica a cada pareja con su etiqueta", () => {
  render(<PublicAmericanoMatchCard match={match} live index={0} />);
  const left = screen.getByLabelText("Pareja 1: Ana y Beto");
  const right = screen.getByLabelText("Pareja 2: Carla y Diego");
  expect(left.textContent).toContain("Pareja 1");
  expect(left.textContent).toContain("Beto");
  expect(right.textContent).toContain("Pareja 2");
  expect(right.textContent).toContain("Diego");
});

it("conserva las etiquetas y la ganadora con marcador", () => {
  render(
    <PublicAmericanoMatchCard
      match={{ ...match, scoreA: 3, scoreB: 6 }}
      live={false}
      index={0}
    />
  );
  expect(screen.getByLabelText("Pareja 2: Carla y Diego (ganadora)")).toBeTruthy();
});

it("no agrega etiquetas en otros usos del tablero", () => {
  render(
    <PublicDuelMatchBoard
      sideA={match.teamA}
      sideB={match.teamB}
      labelA="A"
      labelB="B"
      scoreA={null}
      scoreB={null}
      hasResult={false}
    />
  );
  expect(screen.queryByText("Pareja 1")).toBeNull();
  expect(screen.getByLabelText("Ana y Beto")).toBeTruthy();
});
