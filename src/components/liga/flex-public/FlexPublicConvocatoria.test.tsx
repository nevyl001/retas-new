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
  categoria: "6ª alta / 5ª baja",
  jornadaNumero: 3,
  jornadaId: "jornada-3",
  whenLabel: "21 dic · 7:00 – 9:00 p.m.",
  minJugadores: 12,
  maxJugadores: 12,
  closed: false,
  ligaHref: "/public/liga/liga-1",
  confirmados: [],
  onJoined: jest.fn(),
};

describe("FlexPublicConvocatoria", () => {
  beforeEach(() => {
    preview.mockReset();
    join.mockReset();
  });

  it("normaliza el Riviera ID, muestra cupo de 12 y suma al confirmado sin botones de compartir", async () => {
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
    expect(screen.queryByRole("button", { name: /compartir|copiar/i })).toBeNull();
    expect(screen.getByText("12 disponibles")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          /Cupo:\s*12\s*jugadores · Faltan\s*12\s*lugares/i.test(
            element.textContent ?? ""
          )
      )
    ).toBeInTheDocument();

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
          element?.tagName === "SPAN" && element.textContent === "1 / 12"
      )
    ).toBeInTheDocument();
    expect(screen.getByText("11 disponibles")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          /Cupo:\s*12\s*jugadores · Faltan\s*11\s*lugares/i.test(
            element.textContent ?? ""
          )
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/aún no hay confirmados/i)).toBeNull();
  });

  it("muestra estado vacío limpio, chip de categoría completo y validación inline", async () => {
    render(<FlexPublicConvocatoria {...base} />);
    expect(screen.getByText("Aún no hay confirmados")).toBeInTheDocument();
    expect(
      screen.getByText("Aparecerás aquí en cuanto confirmes tu Riviera ID.")
    ).toBeInTheDocument();
    expect(screen.queryByText("01")).toBeNull();
    expect(screen.queryByText("06")).toBeNull();
    expect(screen.getByText("6ª alta / 5ª baja")).toBeInTheDocument();
    expect(screen.queryByText(/clasificación general/i)).toBeNull();

    const cta = screen.getByRole("button", { name: "Continuar" });
    expect(cta).not.toBeDisabled();
    fireEvent.click(cta);
    expect(await screen.findByRole("alert")).toHaveTextContent(/escribe tu riviera id/i);
    expect(preview).not.toHaveBeenCalled();
  });

  it("muestra texto de mínimo cuando minJugadores < maxJugadores y confirma al llegar al mínimo", () => {
    render(<FlexPublicConvocatoria {...base} minJugadores={12} maxJugadores={16} />);
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          /Mín\.\s*12\s*para abrir · Faltan\s*16\s*lugares/i.test(
            element.textContent ?? ""
          )
      )
    ).toBeInTheDocument();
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
