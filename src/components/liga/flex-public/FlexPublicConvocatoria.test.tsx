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
  it("muestra un único importe por jugador y distingue gratis de pendiente", () => {
    const { rerender } = render(<FlexPublicConvocatoria {...base} costoMxn={250.5} />);
    expect(screen.getAllByText("$250.50 MXN")).toHaveLength(1);
    rerender(<FlexPublicConvocatoria {...base} costoMxn={0} />);
    expect(screen.getByText("Gratis")).toBeInTheDocument();
    rerender(<FlexPublicConvocatoria {...base} costoMxn={null} />);
    expect(screen.getByText("Por confirmar")).toBeInTheDocument();
    expect(screen.queryByText(/MXN/)).not.toBeInTheDocument();
  });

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

    const writeText = jest.fn<Promise<void>, [string]>(async () => undefined);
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
      screen.getByText(
        /copia la lista actualizada y pégala en el grupo para confirmar tu asistencia/i
      )
    ).toBeInTheDocument();
    // Sin caja de texto crudo en pantalla: solo el botón limpio de copiar
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("1 confirmado")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Copiar lista actualizada" })
    );
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("🎾 *RIVIERA LEAGUE FLEX · JORNADA 3*");
    expect(copied).toContain("6ª alta / 5ª baja");
    expect(copied).toContain("🗓️ 21 dic · 7:00 – 9:00 p.m.");
    expect(copied).toContain("📍 Padelito Warehouse");
    expect(copied).toContain("Confirma tu lugar:\n1. Oswaldo M\n2.");
    expect(copied).toContain("\n12.");
    expect(copied).toContain("Reserva:\n1.-\n2.-");
    expect(copied).not.toContain("Reserva 1.");
    expect(copied).toContain(
      "Convocatoria:\n\nhttps://appriviera.rivieraopen.com/public/liga/liga-1/jornada/3?confirmados=1"
    );
    expect(
      await screen.findByRole("button", {
        name: /lista copiada — pégala en el grupo/i,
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

    const writeText = jest.fn<Promise<void>, [string]>(async () => undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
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
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Copiar lista actualizada" })
    );
    expect(await screen.findByText(/Lista copiada/)).toBeInTheDocument();
    const msg = writeText.mock.calls[0][0] as string;
    expect(msg).toContain("1. Jugador 1");
    expect(msg).toContain("11. Jugador 11");
    expect(msg).toContain("12. Jugador 12");
    expect(msg).toContain("Reserva:\n1.-\n2.-");
    expect(msg).toContain(
      "Convocatoria:\n\nhttps://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4?confirmados=12"
    );
    expect(
      screen.getByText(/cupo titular completo \(12\)\. quedan 2 lugares en reserva\./i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apuntar a otro jugador" })
    ).toBeInTheDocument();
  });

  it("permite apuntar hasta 2 jugadores en reserva y promueve al primero si se baja un titular", async () => {
    const fullRoster = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index + 1}`,
      nombre: `Jugador ${index + 1}`,
      rivieraId: `RIV-${String(index + 1).padStart(8, "0")}`,
      fotoUrl: null,
      rating: 3.1,
    }));

    preview
      .mockResolvedValueOnce({
        ok: true,
        slot: "reserve",
        reservePosition: 1,
        card: {
          jugadorId: "r1",
          rivieraId: "RIV-00000013",
          nombre: "Reserva Uno",
          fotoUrl: null,
          rating: 3.3,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        slot: "reserve",
        reservePosition: 2,
        card: {
          jugadorId: "r2",
          rivieraId: "RIV-00000014",
          nombre: "Reserva Dos",
          fotoUrl: null,
          rating: 3.2,
        },
      });

    join
      .mockResolvedValueOnce({
        ok: true,
        slot: "reserve",
        reservePosition: 1,
        card: {
          jugadorId: "r1",
          rivieraId: "RIV-00000013",
          nombre: "Reserva Uno",
          fotoUrl: null,
          rating: 3.3,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        slot: "reserve",
        reservePosition: 2,
        card: {
          jugadorId: "r2",
          rivieraId: "RIV-00000014",
          nombre: "Reserva Dos",
          fotoUrl: null,
          rating: 3.2,
        },
      });

    leave.mockResolvedValueOnce({
      ok: true,
      slot: "confirmed",
      card: {
        jugadorId: "p12",
        rivieraId: "RIV-00000012",
        nombre: "Jugador 12",
        fotoUrl: null,
        rating: 3.1,
      },
      promotedCard: {
        jugadorId: "r1",
        rivieraId: "RIV-00000013",
        nombre: "Reserva Uno",
        fotoUrl: null,
        rating: 3.3,
      },
    });

    const writeText = jest.fn<Promise<void>, [string]>(async () => undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    render(
      <FlexPublicConvocatoria
        {...base}
        jornadaHref="https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4"
        confirmados={fullRoster}
      />
    );

    expect(screen.getByText(/cupos en reserva/i)).toBeInTheDocument();
    expect(screen.getByText("12 jugadores · 0/2 reserva")).toBeInTheDocument();
    expect(
      screen.getByText(/quedan 2 lugares en reserva\./i)
    ).toBeInTheDocument();
    expect(screen.getByText("En reserva")).toBeInTheDocument();
    expect(screen.getByText("0 de 2")).toBeInTheDocument();
    expect(screen.getByText("Reserva 1")).toBeInTheDocument();
    expect(screen.getByText("Reserva 2")).toBeInTheDocument();
    expect(screen.getAllByText("Lugar libre en reserva")).toHaveLength(2);

    // Reserva #1
    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "00000013" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Reserva #1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar reserva" }));

    expect(await screen.findByText("¡Quedaste en reserva!")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Copiar lista actualizada" })
    );
    expect(await screen.findByText(/Lista copiada/)).toBeInTheDocument();
    const msgReserve1 = writeText.mock.calls[0][0] as string;
    expect(msgReserve1).toContain("12. Jugador 12");
    expect(msgReserve1).toContain("Reserva:\n1.- Reserva Uno\n2.-");
    expect(msgReserve1).toContain(
      "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4?confirmados=12&reservas=1"
    );
    expect(screen.getByText("En reserva")).toBeInTheDocument();
    expect(screen.getByText("Reserva Uno")).toBeInTheDocument();
    expect(screen.getByText("1 de 2")).toBeInTheDocument();

    // Reserva #2
    fireEvent.click(
      screen.getByRole("button", { name: "Apuntar a otro jugador" })
    );
    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "00000014" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Reserva #2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar reserva" }));

    expect(await screen.findByText("¡Quedaste en reserva!")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Copiar lista actualizada" })
    );
    expect(await screen.findByText(/Lista copiada/)).toBeInTheDocument();
    const msgReserve2 = writeText.mock.calls[1][0] as string;
    expect(msgReserve2).toContain("1. Jugador 1");
    expect(msgReserve2).toContain("12. Jugador 12");
    expect(msgReserve2).toContain(
      "Reserva:\n1.- Reserva Uno\n2.- Reserva Dos"
    );
    expect(msgReserve2).toContain(
      "https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4?confirmados=12&reservas=2"
    );
    expect(
      screen.getByText(/quedaron cubiertos el cupo titular y las 2 reservas/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Apuntar a otro jugador" })
    ).toBeNull();
    expect(screen.getByText("Reserva Dos")).toBeInTheDocument();
    expect(screen.getByText("2 de 2")).toBeInTheDocument();

    // Baja de Jugador 12 -> promueve automáticamente a Reserva Uno
    fireEvent.click(screen.getByRole("button", { name: "Quitar a Jugador 12" }));
    fireEvent.change(screen.getByLabelText("Confirmar Riviera ID"), {
      target: { value: "00000012" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baja" }));

    expect(
      await screen.findByText(
        /reserva uno subió automáticamente de reserva a confirmado/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("Jugador 12")).toBeNull();
    expect(screen.getByText("Reserva Uno")).toBeInTheDocument();
    expect(screen.getByText("1 de 2")).toBeInTheDocument();

    // El botón limpio de copiar tras la baja ya refleja al reserva promovido en confirmados
    const copyAfterLeave = screen.getByRole("button", {
      name: "Copiar lista actualizada",
    });
    fireEvent.click(copyAfterLeave);
    expect(await screen.findByText(/Lista copiada/)).toBeInTheDocument();
    const msgAfterLeave = writeText.mock.calls[2][0] as string;
    expect(msgAfterLeave).toContain("12. Reserva Uno");
    expect(msgAfterLeave).toContain("Reserva:\n1.- Reserva Dos\n2.-");
    expect(msgAfterLeave).toContain("confirmados=12&reservas=1");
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

  it("reabre el formulario si estaba marcado lleno pero al recargar ya hay cupo disponible", async () => {
    const fullRoster = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index + 1}`,
      nombre: `Jugador ${index + 1}`,
      rivieraId: `RIV-${String(index + 1).padStart(8, "0")}`,
      fotoUrl: null,
      rating: 3.1,
    }));
    preview.mockResolvedValue({ ok: false, error: "full" });
    const { rerender } = render(
      <FlexPublicConvocatoria
        {...base}
        confirmados={fullRoster.slice(0, 11)}
        reservas={[
          { id: "r1", nombre: "Reserva Uno", rivieraId: "RIV-00000013", fotoUrl: null, rating: 3.1 },
          { id: "r2", nombre: "Reserva Dos", rivieraId: "RIV-00000014", fotoUrl: null, rating: 3.0 },
        ]}
      />
    );
    fireEvent.change(screen.getByLabelText("Riviera ID"), {
      target: { value: "RIV-00000001" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText(/ya está lleno/i)).toBeInTheDocument();

    // Al bajar a 1 reserva (p. ej. tras actualización), ya no debe quedar atorado en CUPO LLENO
    rerender(
      <FlexPublicConvocatoria
        {...base}
        confirmados={fullRoster}
        reservas={[
          { id: "r2", nombre: "Reserva Dos", rivieraId: "RIV-00000014", fotoUrl: null, rating: 3.0 },
        ]}
      />
    );
    expect(screen.getByLabelText("Riviera ID")).toBeInTheDocument();
  });

  it("permite dar de baja a un jugador confirmado incluso con cupo y reservas llenos (12+2) y oculta Quitar cuando cierra", async () => {
    const fullRoster = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index + 1}`,
      nombre: `Jugador ${index + 1}`,
      rivieraId: `RIV-${String(index + 1).padStart(8, "0")}`,
      fotoUrl: null,
      rating: 3.1,
    }));
    const fullReserves = [
      {
        id: "r1",
        nombre: "Reserva Uno",
        rivieraId: "RIV-00000013",
        fotoUrl: null,
        rating: 3.1,
      },
      {
        id: "r2",
        nombre: "Reserva Dos",
        rivieraId: "RIV-00000014",
        fotoUrl: null,
        rating: 3.0,
      },
    ];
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
        reservas={fullReserves}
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
