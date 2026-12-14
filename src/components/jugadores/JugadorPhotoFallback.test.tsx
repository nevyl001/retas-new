/**
 * @jest-environment jsdom
 */
import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { JugadorAvatar } from "./JugadorAvatar";
import { JugadorPhotoFallback, RIVIERA_ISOTIPO_SRC } from "./JugadorPhotoFallback";
import { RankingPodio } from "./RankingPodio";

describe("JugadorPhotoFallback", () => {
  it("usa el isotipo oficial sin iniciales ni texto de ausencia", () => {
    render(<JugadorPhotoFallback variant="portrait" />);
    expect(screen.getByTestId("jugador-photo-fallback-mark")).toHaveAttribute(
      "src",
      RIVIERA_ISOTIPO_SRC
    );
    expect(screen.getByTestId("jugador-photo-fallback")).toHaveTextContent("");
    expect(screen.getByTestId("jugador-photo-fallback")).toHaveClass(
      "rj-photo-fallback--portrait"
    );
  });

  it("en avatar ausente, vacío o indefinido muestra el isotipo", () => {
    for (const fotoUrl of [null, undefined, "", "   "]) {
      const view = render(
        <JugadorAvatar fotoUrl={fotoUrl} nombre="Ignacio Ceron" />
      );
      expect(screen.getByTestId("jugador-photo-fallback-mark")).toHaveAttribute(
        "src",
        RIVIERA_ISOTIPO_SRC
      );
      expect(screen.queryByText("IC")).not.toBeInTheDocument();
      expect(screen.queryByText("Sin fotografía")).not.toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it("con fotografía válida muestra la imagen actual", () => {
    render(
      <JugadorAvatar
        fotoUrl="https://example.com/foto.jpg"
        nombre="Ignacio Ceron"
        alt="Ignacio"
      />
    );
    expect(screen.getByRole("img", { name: "Ignacio" })).toHaveAttribute(
      "src",
      "https://example.com/foto.jpg"
    );
    expect(screen.queryByTestId("jugador-photo-fallback")).not.toBeInTheDocument();
  });

  it("si la imagen falla, sustituye por el isotipo y no reintenta en bucle", () => {
    jest.useFakeTimers();
    render(
      <JugadorAvatar
        fotoUrl="https://example.com/rota.jpg"
        nombre="Ignacio Ceron"
        alt="Ignacio"
      />
    );

    for (let i = 0; i < 3; i += 1) {
      fireEvent.error(screen.getByRole("img", { name: "Ignacio" }));
      act(() => {
        jest.advanceTimersByTime(600);
      });
    }

    expect(screen.queryByRole("img", { name: "Ignacio" })).not.toBeInTheDocument();
    expect(screen.getByTestId("jugador-photo-fallback-mark")).toHaveAttribute(
      "src",
      RIVIERA_ISOTIPO_SRC
    );
    fireEvent.error(screen.getByTestId("jugador-photo-fallback-mark"));
    expect(screen.getByTestId("jugador-photo-fallback-mark")).toBeInTheDocument();
    jest.useRealTimers();
  });

  it("el podio sin fotografía usa el retrato con isotipo", () => {
    render(
      <RankingPodio
        jugadores={[
          {
            id: "1",
            nombre: "Ana López",
            foto_url: null,
            pais_codigo: "MX",
            slug: "ana",
            riviera_id: "RIV-00000001",
            stats: undefined,
          },
        ]}
        onSelect={() => undefined}
      />
    );
    expect(screen.getByTestId("jugador-photo-fallback")).toHaveClass(
      "rj-photo-fallback--portrait"
    );
    expect(screen.queryByText("AL")).not.toBeInTheDocument();
  });
});
