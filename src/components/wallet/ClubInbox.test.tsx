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
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.change(screen.getByLabelText("Invitación para Alex"), {
    target: { value: "Nos vemos en la cancha" },
  });
  fireEvent.click(screen.getByText("Revisar invitación"));
  fireEvent.click(screen.getByText("Enviar a Riviera Card · 1"));
  expect(
    await screen.findByText(/RIV-00000002 · En Riviera Card/),
  ).toBeVisible();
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

test("Conserva la selección al buscar y separa el resultado de cada entrega", async () => {
  api
    .mockResolvedValueOnce({
      minimum: 1,
      players: [{ rid: "RIV-00000001", name: "Ana", visits: 1 }],
    })
    .mockResolvedValueOnce({
      minimum: 1,
      players: [{ rid: "RIV-00000002", name: "Eva", visits: 2 }],
    })
    .mockResolvedValueOnce({ ok: true, push: "failed" })
    .mockResolvedValueOnce({ limited: true });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.change(screen.getByLabelText("Riviera ID"), {
    target: { value: "RIV-00000002" },
  });
  fireEvent.click(screen.getByText("Buscar"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Eva/ }));
  fireEvent.change(screen.getByRole("textbox", { name: /Invitación para/ }), {
    target: { value: "Hola {nombre}" },
  });
  fireEvent.click(screen.getByText("Revisar invitación"));
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("Enviar a Riviera Card · 2"));
  expect(
    await screen.findByText(/RIV-00000002 · Límite semanal/),
  ).toBeVisible();
  expect(
    screen.getByText(/RIV-00000001 · En Riviera Card · Falló/),
  ).toBeVisible();
  expect(api.mock.calls.slice(2).map(([x]) => [x.rid, x.body])).toEqual([
    ["RIV-00000001", "Hola Ana"],
    ["RIV-00000002", "Hola Eva"],
  ]);
});

test("La alerta abre solo la invitación indicada en la bandeja verificada", async () => {
  const id = "11111111-2222-4444-aaaa-123456789abc";
  window.history.replaceState(null, "", "#mensajes/" + id);
  const inbox = {
    clubs: [],
    messages: [
      {
        id,
        name: "Club",
        body: "Oferta privada",
        promo_minimum: 3,
        sent_at: new Date().toISOString(),
      },
    ],
  };
  api
    .mockResolvedValueOnce(inbox)
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({
      ...inbox,
      messages: [{ ...inbox.messages[0], read_at: "now" }],
    });
  render(<PlayerInbox rid="RIV-00000002" />);
  await waitFor(() => expect(screen.getByText("Oferta privada")).toBeVisible());
  expect(
    screen.getByText(/Promoción del club · Desde 3 check-ins/),
  ).toBeVisible();
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "read", id }),
    ),
  );
  window.history.replaceState(null, "", "/");
});

test("Guarda la regla por sede y revisa el beneficio antes de enviar", async () => {
  const rule = {
    minimum: 3,
    promo_title: "Bebida de cortesía",
    promo_active: true,
    eligibility: "BLACK",
  };
  const players = [
    { name: "Eva", rid: "RIV-00000002", visits: 3, eligible: true },
    { name: "Alex", rid: "RIV-00000003", visits: 5, eligible: false },
  ];
  api
    .mockResolvedValueOnce({ minimum: null, players: [] })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ...rule, players, promo_version: "v1" })
    .mockResolvedValueOnce({ ok: true, push: "off" });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.change(
    await screen.findByLabelText("Mínimo de check-ins en el club"),
    { target: { value: "3" } },
  );
  fireEvent.change(screen.getByLabelText("Promoción o beneficio"), {
    target: { value: rule.promo_title },
  });
  fireEvent.change(screen.getByLabelText("Estado"), {
    target: { value: "active" },
  });
  fireEvent.change(screen.getByLabelText("Promoción para"), {
    target: { value: "BLACK" },
  });
  fireEvent.click(screen.getByText("Guardar regla"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Eva/ }));
  expect(api.mock.calls[1][0]).toMatchObject({ ...rule, command: "rule" });
  fireEvent.click(screen.getByText("Insertar promoción"));
  const other = screen.getByRole("checkbox", { name: /Alex/ });
  fireEvent.click(other);
  expect(screen.getByText("Revisar invitación")).toBeDisabled();
  fireEvent.click(other);
  fireEvent.click(screen.getByText("Revisar invitación"));
  expect(
    screen.getByText(/Hola Eva, disfruta de Bebida de cortesía/),
  ).toBeVisible();
  fireEvent.click(screen.getByText("Enviar a Riviera Card · 1"));
  expect(
    await screen.findByText(/RIV-00000002 · En Riviera Card/),
  ).toBeVisible();
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({
      command: "send",
      minimum: 3,
      promo_version: "v1",
      body: "Hola Eva, disfruta de {promocion}.",
    }),
  );
});

test("Lista visitas por sede y conserva la selección al paginar, sin habilitar bajas", async () => {
  const eva = { rid: "RIV-00000011", name: "Eva", visits: 2, blocked: null };
  api
    .mockResolvedValueOnce({
      minimum: 1,
      players: [
        eva,
        { rid: "RIV-00000012", name: "Alex", visits: 2, blocked: "paused" },
      ],
      more: true,
    })
    .mockResolvedValueOnce({
      minimum: 1,
      players: [{ rid: "RIV-00000013", name: "Ana", visits: 3 }],
    });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  expect(await screen.findByRole("checkbox", { name: /Alex/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Eva/ }));
  fireEvent.click(screen.getByText("Siguiente"));
  expect(await screen.findByRole("checkbox", { name: /Ana/ })).toBeEnabled();
  expect(screen.getByLabelText("Quitar RIV-00000011")).toBeVisible();
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({ command: "audience", offset: 20 }),
  );
});
