import "@testing-library/jest-dom";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { RankingComoFuncionaPage } from "./RankingComoFuncionaPage";

const mockNavigateHome = jest.fn();

jest.mock("../../lib/appRouting", () => ({
  navigateToAppHome: () => mockNavigateHome(),
}));

describe("RankingComoFuncionaPage (/ranking/como-funciona)", () => {
  beforeEach(() => {
    mockNavigateHome.mockReset();
  });

  it("renderiza los 6 formatos oficiales de puntuación y permite volver al inicio", () => {
    render(<RankingComoFuncionaPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Ranking Riviera Open" })
    ).toBeInTheDocument();
    expect(screen.getByText("Liga Riviera Open")).toBeInTheDocument();
    expect(screen.getByText("Torneo Express")).toBeInTheDocument();
    expect(screen.getByText("Reta / Round Robin")).toBeInTheDocument();
    expect(screen.getByText("Reta por equipos")).toBeInTheDocument();
    expect(screen.getByText("Americano")).toBeInTheDocument();
    expect(screen.getByText("Duelo 2 vs 2")).toBeInTheDocument();

    const backButtons = screen.getAllByRole("button", { name: /Volver al inicio/i });
    expect(backButtons.length).toBe(2);
    fireEvent.click(backButtons[0]);
    expect(mockNavigateHome).toHaveBeenCalledTimes(1);
  });

  it("centra a ancho completo (1680px) en .rjp-public--rules sin quedarse pegado a la izquierda", () => {
    const css = readFileSync(
      join(__dirname, "ranking-como-funciona.css"),
      "utf8"
    );
    expect(css).toContain(".rjp-public.rjp-public--rules .rjp-public__inner");
    expect(css).toContain("max-width: var(--ops-shell-max, 1680px)");
    expect(css).toContain("margin: 0 auto");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
  });
});
