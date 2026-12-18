import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { FlexPublicConvocatoria } from "./FlexPublicConvocatoria";
import {
  joinFlexConvocatoria,
  previewFlexConvocatoriaRivieraId,
} from "../../../lib/ligaFlex/flexPublicConvocatoria";

jest.mock("../../../lib/ligaFlex/flexPublicConvocatoria", () => ({
  previewFlexConvocatoriaRivieraId: jest.fn(),
  joinFlexConvocatoria: jest.fn(),
  flexConvocatoriaErrorMessage: (error: string) => error,
}));

const preview = previewFlexConvocatoriaRivieraId as jest.Mock;
const join = joinFlexConvocatoria as jest.Mock;

const base = {
  ligaNombre: "Riviera League Flex",
  club: "Padelito Warehouse",
  categoria: "6ª alta",
  jornadaNumero: 3,
  jornadaId: "jornada-3",
  whenLabel: "21 dic · 7:00 – 9:00 p.m.",
  minJugadores: 12,
  maxJugadores: 16,
  closed: false,
  ligaHref: "/public/liga/liga-1",
  shareUrl: "https://example.com/public/liga/liga-1/jornada/3",
  confirmados: [],
  onJoined: jest.fn(),
};

describe("FlexPublicConvocatoria", () => {
  beforeEach(() => {
    preview.mockReset();
    join.mockReset();
  });

  it("normaliza el Riviera ID, confirma y lo suma a la lista", async () => {
    preview.mockResolvedValue({
      ok: true,
      card: {
        jugadorId: "p1",
        rivieraId: "RIV-00000630",
        nombre: "Oswaldo M",
        fotoUrl: null,
        rating: 4.2,
      },
    });
    join.mockResolvedValue({
      ok: true,
      card: {
        jugadorId: "p1",
        rivieraId: "RIV-00000630",
        nombre: "Oswaldo M",
        fotoUrl: null,
        rating: 4.2,
      },
    });

    render(<FlexPublicConvocatoria {...base} />);
    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "00000630" } });
    expect(input).toHaveValue("RIV-00000630");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByRole("button", { name: "Confirmar asistencia" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar asistencia" }));

    expect(await screen.findByText(/ya tiene lugar en esta jornada/i)).toBeInTheDocument();
    expect(screen.getByText("Oswaldo M")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "SPAN" && element.textContent === "1 / 16"
      )
    ).toBeInTheDocument();
    expect(screen.getByText("15 disponibles")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /copiar|compartir/i })).toBeInTheDocument();
    expect(screen.queryByText(/aún no hay confirmados/i)).toBeNull();
  });

  it("muestra estado vacío editorial, chip de categoría completo y validación inline con input vacío", async () => {
    render(<FlexPublicConvocatoria {...base} categoria="6ª alta / 5ª baja" />);
    expect(screen.getByText("Sé el primero en abrir la lista")).toBeInTheDocument();
    expect(screen.getByText("6ª alta / 5ª baja")).toBeInTheDocument();
    expect(screen.getByText("16 disponibles")).toBeInTheDocument();
    expect(screen.queryByText(/clasificación general/i)).toBeNull();

    const cta = screen.getByRole("button", { name: "Continuar" });
    expect(cta).not.toBeDisabled();
    fireEvent.click(cta);
    expect(await screen.findByRole("alert")).toHaveTextContent(/escribe tu riviera id/i);
    expect(preview).not.toHaveBeenCalled();
  });

  it("muestra el error cuando el Riviera ID no existe y no duplica un confirmado", async () => {
    preview.mockResolvedValueOnce({ ok: false, error: "riviera_id_not_found" });
    render(<FlexPublicConvocatoria {...base} />);
    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "RIV-00000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("riviera_id_not_found");
    expect(screen.queryByRole("link", { name: /riviera id/i })).toBeNull();
    expect(screen.queryByText(/whatsapp/i)).toBeNull();

    preview.mockResolvedValueOnce({ ok: false, error: "already_registered" });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already_registered");
  });

  it("bloquea el formulario cuando el cupo está lleno o la convocatoria cerró", async () => {
    preview.mockResolvedValue({ ok: false, error: "full" });
    const { rerender } = render(<FlexPublicConvocatoria {...base} />);
    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "RIV-00000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText(/ya está lleno/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();

    rerender(<FlexPublicConvocatoria {...base} closed />);
    expect(screen.getByText(/ya cerró/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();
  });
});
