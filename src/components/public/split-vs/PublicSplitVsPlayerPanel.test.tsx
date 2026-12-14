import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { PublicSplitVsPlayerPanel } from "./PublicSplitVsPlayerPanel";

describe("PublicSplitVsPlayerPanel — Retrato con isotipo Riviera Open y fallback", () => {
  it("sin fotografía muestra isotipo de Riviera Open, iniciales centradas, nombre y rating", () => {
    render(<PublicSplitVsPlayerPanel name="Roberto A" foto={null} rating={2.95} />);

    expect(screen.getByText("RA")).toBeInTheDocument();
    expect(screen.getByText("Roberto")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByText("2.95")).toBeInTheDocument();

    const mark = screen.getByTestId("pub-split-vs-club-mark");
    expect(mark).toHaveAttribute("src", "/riviera-open-isotipo-white.png");
    expect(screen.queryByTestId("pub-split-vs-photo")).toBeNull();
  });

  it("cuando la foto falla (onError), cambia al fallback oficial con isotipo e iniciales", () => {
    render(
      <PublicSplitVsPlayerPanel
        name="Daniel Ludlow"
        foto="https://cdn.example.com/broken.jpg"
        rating={2.95}
      />
    );

    const photo = screen.getByTestId("pub-split-vs-photo");
    expect(photo).toHaveAttribute("src", "https://cdn.example.com/broken.jpg");

    fireEvent.error(photo);

    expect(screen.queryByTestId("pub-split-vs-photo")).toBeNull();
    expect(screen.getByTestId("pub-split-vs-club-mark")).toHaveAttribute(
      "src",
      "/riviera-open-isotipo-white.png"
    );
    expect(screen.getByText("DL")).toBeInTheDocument();
    expect(screen.getByText("2.95")).toBeInTheDocument();
  });
});
