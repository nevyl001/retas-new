import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { FlexPublicConvocatoria } from "./FlexPublicConvocatoria";
import {
  joinFlexConvocatoria,
  leaveFlexConvocatoria,
  previewFlexConvocatoriaRivieraId,
} from "../../../lib/ligaFlex/flexPublicConvocatoria";

jest.mock("../../../lib/ligaFlex/flexPublicConvocatoria", () => ({
  previewFlexConvocatoriaRivieraId: jest.fn(),
  joinFlexConvocatoria: jest.fn(),
  leaveFlexConvocatoria: jest.fn(),
  flexConvocatoriaErrorMessage: (error: string) => error,
}));

const preview = previewFlexConvocatoriaRivieraId as jest.Mock;
const join = joinFlexConvocatoria as jest.Mock;
const leave = leaveFlexConvocatoria as jest.Mock;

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
    leave.mockReset();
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

    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    render(
      <FlexPublicConvocatoria
        {...base}
        jornadaHref="https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/3"
      />
    );
    expect(screen.queryByRole("button", { name: /compartir|copiar/i })).toBeNull();
    expect(screen.getAllByText("0 jugadores").length).toBeGreaterThan(0);
    expect(screen.queryByText(/mínimo|máximo|disponibles|mín\./i)).toBeNull();

    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "00000630" } });
    expect(input).toHaveValue("RIV-00000630");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByRole("button", { name: "Confirmar asistencia" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar asistencia" }));

    expect(await screen.findByText(/ya tiene lugar en esta jornada/i)).toBeInTheDocument();
    expect(screen.getByText("¡Ya estás apuntado!")).toBeInTheDocument();
    expect(
      screen.getByText(/copia este link en el grupo para confirmar tu asistencia/i)
    ).toBeInTheDocument();
    const updatedLinkInput = screen.getByLabelText(
      "Link actualizado de la convocatoria"
    ) as HTMLInputElement;
    expect(updatedLinkInput.value).toBe(
      "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/3?confirmados=1"
    );
    expect(screen.getByText("1 confirmado")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copiar link" }));
    expect(writeText).toHaveBeenCalledWith(
      "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/3?confirmados=1"
    );
    expect(
      await screen.findByRole("button", {
        name: /link copiado — pégalo en el grupo/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByText("Oswaldo M")).toBeInTheDocument();
    expect(screen.getAllByText("1 jugador").length).toBeGreaterThan(0);
    expect(screen.queryByText(/disponibles|1 \/ 12|mín\./i)).toBeNull();
    expect(screen.queryByText(/aún no hay confirmados/i)).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Apuntar a otro jugador" })
    );
    expect(screen.getByLabelText("Riviera ID")).toBeInTheDocument();
  });

  it("muestra ¡Ya estás apuntado! y el link actualizado incluso cuando el jugador ocupa el último lugar", async () => {
    const elevenPlayers = Array.from({ length: 11 }, (_, index) => ({
      id: `p${index + 1}`,
      nombre: `Jugador ${index + 1}`,
      rivieraId: `RIV-${String(index + 1).padStart(8, "0")}`,
      fotoUrl: null,
      rating: 3.1,
    }));
    preview.mockResolvedValue({
      ok: true,
      card: {
        jugadorId: "p12",
        rivieraId: "RIV-00000012",
        nombre: "Jugador 12",
        fotoUrl: null,
        rating: 3.4,
      },
    });
    join.mockResolvedValue({
      ok: true,
      card: {
        jugadorId: "p12",
        rivieraId: "RIV-00000012",
        nombre: "Jugador 12",
        fotoUrl: null,
        rating: 3.4,
      },
    });

    render(
      <FlexPublicConvocatoria
        {...base}
        jornadaHref="https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4"
        confirmados={elevenPlayers}
      />
    );

    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "00000012" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmar asistencia" })
    );

    expect(await screen.findByText("¡Ya estás apuntado!")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Link actualizado de la convocatoria")
    ).toHaveValue(
      "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4?confirmados=12"
    );
    expect(
      screen.getByText(/con tu lugar quedó completo el cupo de la jornada/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Apuntar a otro jugador" })
    ).toBeNull();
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

  it("muestra solo la cantidad de jugadores, sin mínimo ni máximo", () => {
    render(<FlexPublicConvocatoria {...base} minJugadores={12} maxJugadores={16} />);
    expect(screen.getAllByText("0 jugadores").length).toBeGreaterThan(0);
    expect(screen.queryByText(/mínimo|máximo|mín\.|máx\.|disponibles|\/ 16/i)).toBeNull();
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

  it("permite dar de baja a un jugador confirmado incluso con cupo lleno (12/12) y oculta Quitar cuando cierra", async () => {
    const fullRoster = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index + 1}`,
      nombre: `Jugador ${index + 1}`,
      rivieraId: `RIV-${String(index + 1).padStart(8, "0")}`,
      fotoUrl: null,
      rating: 3.1,
    }));
    const onJoined = jest.fn();
    leave.mockResolvedValueOnce({
      ok: false,
      error: "riviera_id_mismatch",
    });
    leave.mockResolvedValueOnce({
      ok: true,
      card: {
        jugadorId: "p12",
        rivieraId: "RIV-00000012",
        nombre: "Jugador 12",
        fotoUrl: null,
        rating: 3.1,
      },
    });

    const { rerender } = render(
      <FlexPublicConvocatoria
        {...base}
        confirmados={fullRoster}
        onJoined={onJoined}
        brandIdentity={<span>Padelito Warehouse · by Riviera Open</span>}
      />
    );

    expect(
      screen.getByText("Padelito Warehouse · by Riviera Open")
    ).toBeInTheDocument();
    expect(screen.getByText(/toca Cancelar mi asistencia/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cancelar mi asistencia" })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Quitar a Jugador 12" }));
    expect(screen.getByText("Cancelar asistencia")).toBeInTheDocument();

    const leaveInput = screen.getByLabelText("Confirmar Riviera ID");
    fireEvent.change(leaveInput, { target: { value: "00000001" } });
    expect(leaveInput).toHaveValue("RIV-00000001");
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baja" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "riviera_id_mismatch"
    );

    fireEvent.change(leaveInput, { target: { value: "00000012" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baja" }));

    expect(leave).toHaveBeenLastCalledWith(
      "jornada-3",
      "RIV-00000012",
      "p12"
    );
    expect(
      await screen.findByText(/se dio de baja y su lugar quedó disponible/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Lugar liberado")).toBeInTheDocument();
    expect(screen.queryByText("Jugador 12")).toBeNull();
    expect(screen.getAllByText("11 jugadores").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Riviera ID")).toBeInTheDocument();
    expect(onJoined).toHaveBeenCalledTimes(1);

    rerender(
      <FlexPublicConvocatoria
        {...base}
        confirmados={fullRoster.slice(0, 11)}
        closed
      />
    );
    expect(screen.queryByRole("button", { name: /^Quitar a / })).toBeNull();
  });

  it("deja que el jugador cancele su propia asistencia con su Riviera ID", async () => {
    leave.mockResolvedValueOnce({
      ok: true,
      card: {
        jugadorId: "p1",
        rivieraId: "RIV-00000001",
        nombre: "Local Uno",
        fotoUrl: null,
        rating: 3,
      },
    });
    const onJoined = jest.fn();
    render(
      <FlexPublicConvocatoria
        {...base}
        confirmados={[
          {
            id: "p1",
            nombre: "Local Uno",
            rivieraId: "RIV-00000001",
            fotoUrl: null,
            rating: 3,
          },
        ]}
        onJoined={onJoined}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancelar mi asistencia" }));
    expect(
      screen.getByText(/cancelar tu asistencia y liberar el lugar/i)
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Confirmar Riviera ID"), {
      target: { value: "00000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baja" }));

    expect(leave).toHaveBeenCalledWith("jornada-3", "RIV-00000001", null);
    expect(
      await screen.findByText(/se dio de baja y su lugar quedó disponible/i)
    ).toBeInTheDocument();
    expect(onJoined).toHaveBeenCalledTimes(1);
  });
});
