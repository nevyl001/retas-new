import "@testing-library/jest-dom";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClubInvitations, PlayerInbox } from "./ClubInbox";
import { request } from "./client";
jest.mock("./client", () => ({ request: jest.fn() }));
const api = request as jest.Mock;
beforeEach(() => {
  api.mockReset();
});
test("La recepción no consulta el padrón al abrir check-in", async () => {
  api
    .mockResolvedValueOnce({
      minimum: 2,
      players: [{ name: "Alex", rid: "RIV-00000002", visits: 3 }],
    })
    .mockResolvedValueOnce({ ok: true });
  render(<ClubInvitations />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.change(await screen.findByRole("combobox"), {
    target: { value: "RIV-00000002" },
  });
  fireEvent.change(screen.getByLabelText("Invitación para Alex"), {
    target: { value: "Nos vemos en la cancha" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Enviar a Riviera Card" }),
  );
  expect(await screen.findByText("Entregada en Riviera Card.")).toBeVisible();
  expect(api).toHaveBeenLastCalledWith({
    action: "network",
    operation: "inbox",
    command: "send",
    rid: "RIV-00000002",
    body: "Nos vemos en la cancha",
  });
});
test("El jugador acepta invitaciones sin compartir correo ni teléfono", async () => {
  const club = {
    club: "a",
    name: "Club Uno",
    invitations: false,
    email: false,
    phone: false,
  };
  api
    .mockResolvedValueOnce({ clubs: [club], messages: [] })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({
      clubs: [{ ...club, invitations: true }],
      messages: [],
    });
  render(<PlayerInbox rid="RIV-00000002" />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Mensajes de clubes"));
  fireEvent.click(await screen.findByText("Preferencias de invitaciones"));
  fireEvent.click(
    screen.getByLabelText("Recibir invitaciones en Riviera Card"),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Compartir mi teléfono")).not.toBeChecked(),
  );
  expect(api.mock.calls[1][0]).toMatchObject({
    action: "clubInbox",
    operation: "preferences",
    club: "a",
    invitations: true,
    email: false,
    phone: false,
  });
});
