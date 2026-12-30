import "@testing-library/jest-dom";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClubInvitations, HomeInvitations, PlayerInbox } from "./ClubInbox";
import { request } from "./client";
jest.mock("./client", () => ({ request: jest.fn() }));
const api = request as jest.Mock;
function inboxQueue(responses: unknown[]) {
  let index = 0;
  api.mockImplementation(async (body: { command?: string }) => {
    if (body?.command === "steps") return { steps: [] };
    if (body?.command === "claims") return { claims: [] };
    const next = responses[index++];
    if (next instanceof Error) throw next;
    return next;
  });
}
beforeEach(() => {
  api.mockReset();
});
test.each(["inicio", "actividad"])("una consulta anterior no repone un envío retirado en %s", async panel => {
  let finish!: (reply: unknown) => void;
  api.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ messages: [] });
  render(panel === "inicio"
    ? <HomeInvitations rid="RIV-00000002" plan="ID" onInbox={jest.fn()} />
    : <PlayerInbox rid="RIV-00000002" />);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(api).toHaveBeenCalledTimes(2);
  await act(async () => {
    finish({ messages: [{ id: "old", name: "Club retirado", body: "Oferta antigua", sent_at: "2026-01-01" }] });
  });
  expect(screen.queryByText(/Club retirado|Oferta antigua/)).toBeNull();
});

test("la bandeja pausa la carga oculta y retira el aviso de error cuando vuelve a consultar", async () => {
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(true);
  try {
    api.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ messages: [] });
    render(<PlayerInbox rid="RIV-00000002" />);
    expect(api).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByText(/No se pudieron cargar tus mensajes/)).toBeVisible();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByText(/Aún no tienes invitaciones/)).toBeVisible();
    expect(screen.queryByText(/No se pudieron cargar tus mensajes/)).toBeNull();
  } finally {
    hidden.mockRestore();
  }
});

test("La recepción no consulta el padrón al abrir check-in", async () => {
  inboxQueue([
    {
      minimum: 2,
      players: [{ name: "Alex", rid: "RIV-00000002", visits: 3 }],
    },
    { ok: true, push: "accepted" },
  ]);
  render(<ClubInvitations />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.click(await screen.findByRole("checkbox"));
  expect(screen.queryByText("Consultar contacto autorizado")).toBeNull();
  fireEvent.change(screen.getByLabelText("Invitación para Alex"), {
    target: { value: "Nos vemos en la cancha" },
  });
  fireEvent.click(screen.getByText("Revisar invitación"));
  fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 1"));
  expect(
    await screen.findByText(/RIV-00000002 · En bandeja · Push enviada/),
  ).toBeVisible();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(
    screen.queryByLabelText("Invitación para Alex"),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Mínimo de check-ins en el club")).toHaveValue(
    2,
  );
  expect(api).toHaveBeenLastCalledWith({
    action: "network",
    operation: "inbox",
    command: "send",
    rid: "RIV-00000002",
    body: "Nos vemos en la cancha",
  });
});
test("La bandeja del jugador no muestra pantallas de consentimiento por club y conserva alertas móviles limpias", async () => {
  api
    .mockResolvedValueOnce({
      clubs: [
        {
          club: "a",
          name: "Club Uno",
          invitations: true,
          email: false,
          phone: false,
        },
      ],
      messages: [],
      push: true,
      publicKey: "BElTestKey",
    })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({
      clubs: [],
      messages: [],
      push: false,
      publicKey: "BElTestKey",
    });
  render(<PlayerInbox rid="RIV-00000002" />);

  expect(
    await screen.findByText(/Aún no tienes invitaciones/),
  ).toBeVisible();
  expect(screen.queryByText(/Preferencias de invitaciones/i)).toBeNull();
  expect(screen.queryByText(/Canal de correo/i)).toBeNull();
  expect(screen.queryByText(/Canal de teléfono/i)).toBeNull();
  expect(screen.queryByText(/Solo en Riviera Privileges/i)).toBeNull();
  expect(screen.queryByText(/Compartir mi correo/i)).toBeNull();
  expect(screen.queryByText(/Compartir mi teléfono/i)).toBeNull();
  const alerts = screen.getByRole("switch", { name: "Alertas" });
  expect(alerts).toHaveAttribute("aria-checked", "true");
  fireEvent.click(alerts);
  await waitFor(() => expect(alerts).toHaveAttribute("aria-checked", "false"));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "clubInbox",
        rivieraId: "RIV-00000002",
        operation: "push",
      }),
    ),
  );
});

test("Conserva la selección al buscar y separa el resultado de cada entrega", async () => {
  inboxQueue([
    {
      minimum: 1,
      players: [{ rid: "RIV-00000001", name: "Ana", visits: 1 }],
    },
    {
      minimum: 1,
      players: [{ rid: "RIV-00000002", name: "Eva", visits: 2 }],
    },
    { ok: true, push: "failed" },
    { unavailable: true },
  ]);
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
  expect(
    api.mock.calls.filter(([body]) => body.command === "audience"),
  ).toHaveLength(2);
  fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 2"));
  expect(
    await screen.findByText(/RIV-00000002 · Destinatario o promoción no disponible/),
  ).toBeVisible();
  expect(
    screen.getByText(/RIV-00000001 · En bandeja · Falló/),
  ).toBeVisible();
  expect(screen.getByLabelText("Invitación para Eva")).toHaveValue("Hola {nombre}");
  expect(
    api.mock.calls
      .filter(([body]) => body.command === "send")
      .map(([x]) => [x.rid, x.body]),
  ).toEqual([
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
  expect(screen.getByText(/Desde 3 check-ins/)).toBeVisible();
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
  inboxQueue([
    { ...rule, minimum: null, players: [] },
    { ok: true },
    { ...rule, players, promo_version: "v1" },
    { ok: true, push: "off" },
  ]);
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.change(
    await screen.findByLabelText("Mínimo de check-ins en el club"),
    { target: { value: "3" } },
  );
  fireEvent.click(screen.getByText("Guardar regla"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Eva/ }));
  expect(
    api.mock.calls.find(([body]) => body.command === "rule")?.[0],
  ).toMatchObject({ ...rule, command: "rule" });
  fireEvent.click(screen.getByText("Insertar promoción"));
  const other = screen.getByRole("checkbox", { name: /Alex/ });
  fireEvent.click(other);
  expect(screen.getByText("Revisar invitación")).toBeDisabled();
  fireEvent.click(other);
  fireEvent.click(screen.getByText("Revisar invitación"));
  expect(
    screen.getByText(/Hola Eva, disfruta de Bebida de cortesía/),
  ).toBeVisible();
  fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 1"));
  expect(
    await screen.findByText(/RIV-00000002 · En bandeja · Sin suscripción/),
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
  inboxQueue([
    {
      minimum: 1,
      players: [
        eva,
        { rid: "RIV-00000012", name: "Alex", visits: 2, blocked: "paused" },
      ],
      more: true,
    },
    {
      minimum: 1,
      players: [{ rid: "RIV-00000013", name: "Ana", visits: 3 }],
    },
  ]);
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

test("Recepción adjunta un perk configurable (tipo, etiqueta, vigencia y elegibilidad) respetando revisión", async () => {
  inboxQueue([
    {
      minimum: 2,
      players: [{ name: "Alex", rid: "RIV-00000002", visits: 4 }],
    },
    { ok: true, push: "off" },
  ]);

  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Alex/ }));
  fireEvent.click(
    screen.getByLabelText("Adjuntar perk de sede o comunidad"),
  );
  fireEvent.change(screen.getByLabelText("Tipo de perk"), {
    target: { value: "waitlist_priority" },
  });
  fireEvent.change(screen.getByLabelText("Etiqueta corta del perk"), {
    target: { value: "Prioridad en lista viernes" },
  });
  fireEvent.change(screen.getByLabelText("Vigencia del perk"), {
    target: { value: "2099-12-31" },
  });
  fireEvent.change(screen.getByLabelText("Elegibilidad del perk"), {
    target: { value: "BLACK" },
  });
  fireEvent.change(screen.getByLabelText("Invitación para Alex"), {
    target: { value: "Hola {nombre}, disfruta de {promocion}." },
  });
  fireEvent.click(screen.getByText("Revisar invitación"));
  expect(screen.getByText("Hola Alex, disfruta de Prioridad en lista viernes.")).toBeVisible();
  expect(screen.getByText("Prioridad en lista viernes")).toBeVisible();
  expect(screen.getByText(/Vigente hasta 31 dic 2099/)).toBeVisible();
  expect(screen.getByText("Solo BLACK")).toBeVisible();

  fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 1"));
  expect(
    await screen.findByText(/RIV-00000002 · En bandeja/),
  ).toBeVisible();
  expect(api).toHaveBeenLastCalledWith({
    action: "network",
    operation: "inbox",
    command: "send",
    rid: "RIV-00000002",
    body: "Hola Alex, disfruta de {promocion}.",
    perk: {
      type: "waitlist_priority",
      label: "Prioridad en lista viernes",
      eligibility: "BLACK",
      until: "2099-12-31",
    },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /Alex/ }));
  expect(screen.getByLabelText("Adjuntar perk de sede o comunidad")).not.toBeChecked();
  expect(screen.getByLabelText("Invitación para Alex")).toHaveValue("");
});

test("Mensajes de clubes nombra la elegibilidad abierta como Para ti", async () => {
  api.mockResolvedValueOnce({
    clubs: [],
    messages: [{
      id: "m-all",
      name: "Padelito Warehouse",
      body: "Hola Nevyl tiene un descuento por ser cliente frecuente usalo!",
      sent_at: "2026-12-25T12:00:00Z",
      read_at: null,
      perk: {
        type: "courtesy",
        typeLabel: "Cortesía",
        label: "1 Hora Cancha antes de las 5pm",
        eligibility: "ALL",
        eligibilityLabel: "Todos · ESSENTIAL y BLACK",
        until: "2027-01-26",
        expired: false,
        unlocked: true,
      },
    }],
  });
  render(<PlayerInbox rid="RIV-00000002" plan="ID" defaultOpen />);
  expect(await screen.findByText("Para ti")).toBeInTheDocument();
  expect(screen.queryByText("Todos")).toBeNull();
});

test.each(["ID", "BLACK"] as const)("Mensajes de clubes conserva el candado del servidor con plan local %s", async plan => {
  api.mockResolvedValueOnce({
    clubs: [],
    messages: [
      {
        id: "m-perk",
        name: "Padelito Warehouse",
        body: "Presenta tu tarjeta en recepción.",
        sent_at: "2026-12-24T12:00:00Z",
        read_at: "2026-12-24T12:05:00Z",
        perk: {
          type: "early_access",
          typeLabel: "Acceso anticipado",
          label: "Inscripción 24h antes",
          eligibility: "BLACK",
          eligibilityLabel: "Solo RIVIERA BLACK",
          until: "2099-12-31",
          expired: false,
          unlocked: false,
        },
      },
    ],
  });

  render(<PlayerInbox rid="RIV-00000002" plan={plan} defaultOpen />);
  expect(await screen.findByText("Acceso anticipado")).toBeInTheDocument();
  expect(screen.getAllByText("Inscripción 24h antes").length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText("Solo BLACK")).toBeInTheDocument();
  expect(screen.getByText(/Exclusivo RIVIERA BLACK/)).toBeInTheDocument();
});

test("Historial por sede bajo demanda y borrador solo para pendientes", async () => {
  const players = [
    { rid: "RIV-00000001", name: "Eva", visits: 2 },
    { rid: "RIV-00000002", name: "Luis", visits: 3 },
  ];
  const item = {
    ...players[0],
    id: "abc",
    sent_at: "2026-12-24T17:00:00Z",
    body: "Hola Eva",
    opened: true,
  };
  inboxQueue([
    { minimum: 2, players },
    { ok: true },
    Error(),
    { items: [item], more: true },
    { items: [], more: false },
  ]);
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  for (const input of await screen.findAllByRole("checkbox"))
    fireEvent.click(input);
  fireEvent.change(screen.getByRole("textbox", { name: /Invitación para/ }), {
    target: { value: "Hola {nombre}" },
  });
  fireEvent.click(screen.getByText("Revisar invitación"));
  fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 2"));
  expect(await screen.findByLabelText("Invitación para Luis")).toHaveValue(
    "Hola {nombre}",
  );
  expect(screen.getByRole("checkbox", { name: /Eva/ })).not.toBeChecked();
  expect(
    api.mock.calls.filter(([body]) =>
      ["audience", "send"].includes(body.command),
    ),
  ).toHaveLength(3);
  fireEvent.click(screen.getByText("Historial de envíos"));
  expect(await screen.findByText("Hola Eva")).toBeVisible();
  expect(screen.getByText("Leída")).toBeVisible();
  fireEvent.click(screen.getByText("Siguiente"));
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: "history", before: "abc" }),
    ),
  );
  fireEvent.click(screen.getByText("Nueva invitación"));
  expect(screen.getByLabelText("Invitación para Luis")).toHaveValue(
    "Hola {nombre}",
  );
});

test("Muestra indicador de no leídos y acceso directo al último mensaje recibido", async () => {
  api
    .mockResolvedValueOnce({
      clubs: [
        {
          club: "c1",
          name: "Riviera Open",
          invitations: true,
          email: false,
          phone: false,
        },
      ],
      messages: [
        {
          id: "msg-latest",
          name: "Riviera Open",
          body: "Hola Nevyl, disfruta de 10 % Hora de cancha.",
          promo_minimum: 2,
          sent_at: "2026-12-24T12:00:00Z",
          read_at: null,
        },
      ],
    })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({
      clubs: [
        {
          club: "c1",
          name: "Riviera Open",
          invitations: true,
          email: false,
          phone: false,
        },
      ],
      messages: [
        {
          id: "msg-latest",
          name: "Riviera Open",
          body: "Hola Nevyl, disfruta de 10 % Hora de cancha.",
          promo_minimum: 2,
          sent_at: "2026-12-24T12:00:00Z",
          read_at: "2026-12-24T12:01:00Z",
        },
      ],
    });

  render(<PlayerInbox rid="RIV-00000011" defaultOpen />);
  expect(await screen.findByText("1 sin leer")).toBeInTheDocument();
  expect(screen.getAllByText("Riviera Open")).toHaveLength(1);
  expect(screen.queryByText("Cerrar")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
  expect(screen.getByText("Hola Nevyl, disfruta de 10 % Hora de cancha.")).toBeVisible();
  expect(screen.getByText(/Desde 2 check-ins/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Descartar" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Preferencias" })).toBeVisible();
  expect(screen.queryByText("Cerrar")).toBeNull();
});

test("Inicio muestra acceso compacto a mensajes, permite navegar entre invitaciones y abrir directo en bandeja", async () => {
  const m1 = { id: "a", name: "Club Norte", body: "Cancha al 10 %", sent_at: "2026-12-25T10:00:00Z", read_at: null };
  const m2 = { id: "b", name: "Padelito Warehouse", body: "Reta nocturna viernes", sent_at: "2026-12-24T10:00:00Z", read_at: null };
  const onInbox = jest.fn();
  api.mockResolvedValueOnce({ messages: [m1, m2] });
  render(<HomeInvitations rid="RIV-00000002" plan="ID" onInbox={onInbox} />);
  const strip = await screen.findByRole("button", { name: /Mensajes de clubes · 2 sin leer/ });
  expect(strip).toBeVisible();
  expect(screen.queryByText(m1.body)).toBeNull();
  expect(screen.queryByText("Me interesa")).toBeNull();
  expect(screen.queryByText("Descartar")).toBeNull();
  expect(screen.queryByRole("region", { name: "Invitaciones de clubes" })).toBeNull();
  fireEvent.click(strip);
  expect(onInbox).toHaveBeenCalledWith("a", true);
});

test("PlayerInbox abre directamente focusMessageId, agrupa acciones y enlaza a Promociones sin perder foco", async () => {
  const m1 = { id: "m-1", name: "Riviera Open", body: "Mensaje uno", sent_at: "2026-12-25T12:00:00Z", read_at: "2026-12-25T12:05:00Z" };
  const m2 = { id: "m-2", name: "Hack Pádel", body: "Mensaje dos", sent_at: "2026-12-24T12:00:00Z", read_at: "2026-12-24T12:05:00Z" };
  const onPromotions = jest.fn();
  api.mockResolvedValueOnce({ messages: [m1, m2], push: false });
  render(
    <PlayerInbox
      rid="RIV-00000011"
      defaultOpen
      focusMessageId="m-1"
      focusNonce={1}
      onPromotions={onPromotions}
    />,
  );
  expect(await screen.findByText("Mensaje uno")).toBeVisible();
  expect(screen.queryByText("Cerrar")).toBeNull();
  expect(screen.getByRole("button", { name: "Ver menos" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Preferencias" })).toBeVisible();
  const promoBtn = screen.getByRole("button", { name: "Promociones" });
  expect(promoBtn).toBeVisible();
  expect(screen.queryByRole("group", { name: "Filtrar promociones" })).toBeNull();
  fireEvent.click(promoBtn);
  expect(onPromotions).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Siguiente →" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Siguiente →" }));
  expect(screen.getByText("Mensaje dos")).toBeInTheDocument();
});

test("Inicio deja solo la fila compacta de mensajes y no repite la invitación", async () => {
  const message = { id: "a", name: "Padelito Warehouse", body: "Cancha al 10 %", sent_at: "2026-12-25T18:00:00Z", read_at: null };
  const onInbox = jest.fn();
  api.mockResolvedValueOnce({ messages: [message] });
  render(<HomeInvitations rid="RIV-00000002" plan="ID" onInbox={onInbox} />);
  const strip = await screen.findByRole("button", { name: /Mensajes de clubes · 1 sin leer/ });
  expect(strip).toHaveTextContent("Padelito Warehouse");
  expect(strip).toHaveTextContent("Abrir");
  expect(screen.queryByText(message.body)).toBeNull();
  expect(screen.queryByRole("button", { name: "Me interesa" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Descartar" })).toBeNull();
  fireEvent.click(strip);
  expect(onInbox).toHaveBeenCalledWith("a", false);
});

test.each(["default", "denied", "granted"] as const)(
  "Alertas con permiso %s mantienen la bandeja y respetan la baja local",
  async (permission) => {
    const rid = "RIV-00000055";
    const ask = jest.fn().mockResolvedValue("granted");
    const subscribe = jest.fn().mockResolvedValue({
      endpoint: "test", toJSON: () => ({ endpoint: "test" }),
    });
    const notification = { permission, requestPermission: ask };
    const originals = [
      [window, "Notification", notification],
      [window, "PushManager", class {}],
      [navigator, "serviceWorker", {
        getRegistration: async () => ({
          active: true, pushManager: { getSubscription: async () => null, subscribe },
        }),
      }],
    ] as const;
    const restore = originals.map(([host, key, value]) => {
      const descriptor = Object.getOwnPropertyDescriptor(host, key);
      Object.defineProperty(host, key, { configurable: true, value });
      return () => {
        if (descriptor) Object.defineProperty(host, key, descriptor);
        else Reflect.deleteProperty(host, key);
      };
    });
    window.history.replaceState(null, "", "/mi-riviera-card/" + rid);
    localStorage.clear();
    try {
      api.mockResolvedValue({
        publicKey: "key", push: false,
        messages: [{ id: "one", name: "Club Sur", sent_at: "2026-12-24", body: "Oferta" }],
      });
      const { unmount } = render(<PlayerInbox rid={rid} />);
      expect(await screen.findByText("Club Sur")).toBeVisible();
      expect(ask).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText("Preferencias"));
      const expected = permission === "denied" ? 0 : 1;
      await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(expected));
      expect(api.mock.calls.filter(([body]) => body.operation === "push")
        .map(([body]) => body.subscription)).toEqual(expected ? [{ endpoint: "test" }] : []);
      expect(!!screen.queryByText(/Permite las notificaciones/)).toBe(!expected);
      expect(ask).toHaveBeenCalledTimes(permission === "default" ? 1 : 0);
      expect(screen.queryByText("Alertas activadas.")).toBeNull();
      const toggle = screen.getByRole("switch");
      await waitFor(() => expect(toggle).toBeEnabled());
      fireEvent.click(toggle);
      await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
      unmount();
      render(<PlayerInbox rid={rid} />);
      expect(await screen.findByRole("switch")).toHaveAttribute("aria-checked", "false");
      expect(screen.getByText("Club Sur")).toBeVisible();
      expect(subscribe).toHaveBeenCalledTimes(expected);
      const again = screen.getByRole("switch");
      fireEvent.click(again);
      await waitFor(() => expect(again).toBeEnabled());
      expect(again).toHaveAttribute("aria-checked", permission === "denied" ? "false" : "true");
      expect(subscribe).toHaveBeenCalledTimes(expected * 2);
    } finally {
      restore.forEach(fn => fn());
      window.history.replaceState(null, "", "/");
      localStorage.clear();
    }
  },
);

test("En iPhone sin instalar Riviera Privileges explica cómo recibir avisos y conserva la bandeja", async () => {
  const rid = "RIV-00000056";
  const agent = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  });
  window.history.replaceState(null, "", "/mi-riviera-card/" + rid);
  localStorage.clear();
  try {
    api.mockResolvedValue({
      publicKey: "key", push: false,
      messages: [{ id: "one", name: "Club Sur", sent_at: "2026-12-24", body: "Oferta" }],
    });
    render(<PlayerInbox rid={rid} />);
    expect(await screen.findByText("Club Sur")).toBeVisible();
    expect(screen.getByRole("switch", { name: "Alertas" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByText("Preferencias"));
    expect(screen.getByText(/Compartir → Agregar a inicio/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Activar en este celular" })).toBeNull();
  } finally {
    if (agent) Object.defineProperty(window.navigator, "userAgent", agent);
    else Reflect.deleteProperty(window.navigator, "userAgent");
    window.history.replaceState(null, "", "/");
    localStorage.clear();
  }
});

test("Recepción configura varios escalones de promoción y marca canjes en sede", async () => {
  let savedSteps: unknown[] | undefined;
  api.mockImplementation(async ({ command, steps }) => {
    if (command === "saveSteps") savedSteps = steps;
    if (command === "audience") return { minimum: 2, players: [] };
    if (command === "steps" && savedSteps) return { steps: savedSteps };
    if (command === "steps")
      return {
        redemption_whatsapp: "525559999999",
        steps: [
          { id: "11111111-1111-4111-8111-111111111111", min_checkins: 3, reward_label: "Bebida gratis", eligibility: "ALL", status: "active" },
        ],
      };
    if (command === "redeem") return { redeemed_at: "2026-12-25T18:00:00Z" };
    if (command === "claims")
      return {
        claims: [
          { id: "q1", step: "11111111-1111-4111-8111-111111111111", rid: "RIV-00000011", name: "Nevyl", reward_label: "Bebida gratis", min_checkins: 3, eligibility: "ALL", unlocked_at: "2026-12-20", redeemed_at: null },
        ],
      };
    return { ok: true };
  });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  expect(await screen.findByRole("region", { name: "Destinatarios" })).toBeVisible();

  expect(screen.getByRole("region", { name: "Redactar invitación" })).toBeInTheDocument();
  expect(api.mock.calls.map(([body]) => body.command)).toEqual(["audience"]);
  fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
  expect(screen.queryByRole("region", { name: "Destinatarios" })).toBeNull();
  expect(screen.getByRole("region", { name: "Reglas de promoción" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Canjes pendientes" })).toBeNull();
  expect(await screen.findByDisplayValue("Bebida gratis")).toBeInTheDocument();
  expect(screen.queryByLabelText(/Enlace de WhatsApp de canje|WhatsApp de invitaciones personalizadas/)).toBeNull();
  fireEvent.change(screen.getByLabelText("WhatsApp del club"), { target: { value: "https://wa.me/525551234567" } });
  fireEvent.click(screen.getByRole("button", { name: "Agregar promoción" }));
  const links = screen.getAllByLabelText("Link WhatsApp de esta promo");
  expect(links).toHaveLength(2);
  fireEvent.change(links[1], { target: { value: ["javascript", "alert(1)"].join(":") } });
  fireEvent.click(screen.getByRole("button", { name: /^Guardar$/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/HTTPS de WhatsApp/);
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ command: "saveSteps" }));
  fireEvent.change(links[1], { target: { value: "https://chat.whatsapp.com/CourtABC" } });
  const benefits = screen.getAllByLabelText("Beneficio");
  fireEvent.change(screen.getAllByLabelText("Check-ins")[1], { target: { value: "10" } });
  fireEvent.change(benefits[1], { target: { value: "Reta gratis" } });
  fireEvent.change(screen.getAllByLabelText("Plan")[1], { target: { value: "BLACK" } });
  fireEvent.click(screen.getByRole("button", { name: /^Guardar$/ }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "saveSteps", whatsapp: "https://wa.me/525551234567", redemption_whatsapp: "525559999999",
        steps: [
          expect.objectContaining({ min_checkins: 3, reward_label: "Bebida gratis" }),
          expect.objectContaining({ min_checkins: 10, reward_label: "Reta gratis", eligibility: "BLACK", redeem_whatsapp_url: "https://chat.whatsapp.com/CourtABC" }),
        ],
      }),
    ),
  );
  await screen.findByText("Promociones guardadas.");
  const reloaded = screen.getAllByLabelText("Link WhatsApp de esta promo");
  expect(reloaded[0]).toHaveValue("");
  expect(reloaded[1]).toHaveValue("https://chat.whatsapp.com/CourtABC");
  fireEvent.click(screen.getByRole("button", { name: "Canjes" }));
  expect(screen.queryByRole("region", { name: "Reglas de promoción" })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Marcar canje" }));
  expect(screen.getByText("Ciclo 1 · 3/3 check-ins")).toBeVisible();
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ command: "redeem" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  fireEvent.click(screen.getByRole("button", { name: "Marcar canje" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar canje" }));
  expect(await screen.findByText("Canjeado · RIV-00000011 · Bebida gratis")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Marcar canje" })).toBeNull();
  fireEvent.click(screen.getByText("Canjes realizados · 1"));
  expect(screen.getByText("RIV-00000011 · Bebida gratis")).toBeVisible();
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ command: "redeem", claim: "q1" })),
  );
});

test("Canjes consulta la vigencia sin cargar jugadores", async () => {
  api.mockImplementation(async ({ command }) => {
    if (command === "steps") return { steps: [] };
    return { claims: [], recent: [] };
  });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByRole("button", { name: "Canjes" }));
  expect(await screen.findByRole("region", { name: "Canjes pendientes" })).toBeVisible();
  expect(api.mock.calls.map(([body]) => body.command).sort()).toEqual(["claims", "steps"]);
  expect(screen.queryByText("Nueva invitación")).toBeNull();
  expect(screen.queryByText("Agregar promoción")).toBeNull();
});

test("Canjes pendientes oculta un beneficio cuya promoción ya no está activa y conserva el historial", async () => {
  api.mockImplementation(async ({ command }) => {
    if (command === "steps")
      return { steps: [{ id: "live", min_checkins: 2, reward_label: "Bebida", eligibility: "ALL", status: "active" }] };
    if (command === "claims")
      return {
        claims: [
          { id: "gone", step: "removed", rid: "RIV-00000011", reward_label: "10% Hora de cancha", min_checkins: 1, redeemed_at: null },
          { id: "paused", step: "paused", rid: "RIV-00000011", reward_label: "Gorra", min_checkins: 2, redeemed_at: null },
        ],
        recent: [
          { id: "done", step: "removed", rid: "RIV-00000011", reward_label: "10% Hora de cancha", min_checkins: 1, redeemed_at: "2026-12-24T19:00:00Z" },
        ],
      };
    return { ok: true };
  });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByRole("button", { name: "Canjes" }));
  expect(await screen.findByText("Sin canjes pendientes en esta sede.")).toBeVisible();
  await screen.findByText("Canjes realizados · 1");
  expect(screen.queryByRole("list", { name: "Beneficios desbloqueados" })).toBeNull();
  expect(screen.queryByText(/Gorra/)).toBeNull();
  fireEvent.click(screen.getByText("Canjes realizados · 1"));
  expect(screen.getByText("RIV-00000011 · 10% Hora de cancha")).toBeVisible();
});

test("Canjes pendientes se revalida al quitar o pausar una promoción", async () => {
  let paused = false;
  api.mockImplementation(async ({ command }) => {
    if (command === "steps")
      return {
        steps: [{
          id: "live",
          min_checkins: 1,
          reward_label: "10% Hora de cancha",
          eligibility: "ALL",
          status: paused ? "paused" : "active",
        }],
      };
    if (command === "claims")
      return {
        claims: [{
          id: "open",
          step: "live",
          rid: "RIV-00000011",
          reward_label: "10% Hora de cancha",
          min_checkins: 1,
          redeemed_at: null,
        }],
        recent: [],
      };
    return { ok: true };
  });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByRole("button", { name: "Canjes" }));
  expect(await screen.findByText("RIV-00000011 · 10% Hora de cancha")).toBeVisible();
  paused = true;
  fireEvent(window, new Event("riviera-promo-refresh"));
  expect(await screen.findByText("Sin canjes pendientes en esta sede.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Beneficios desbloqueados" })).toBeNull();
});

test("Eliminar envío exige confirmación y vuelve a consultar el historial", async () => {
  const item = { id: "abc", rid: "RIV-00000002", sent_at: "2026-12-12T00:00:00Z", body: "Hola Eva" };
  inboxQueue([{ minimum: 1, players: [] }, { items: [item] }, { ok: true }, { items: [] }]);
  render(<ClubInvitations />);
  fireEvent.click(screen.getByText("Invitaciones a jugadores"));
  fireEvent.click(await screen.findByText("Historial de envíos"));
  fireEvent.click(await screen.findByText("Eliminar envío"));
  fireEvent.click(screen.getByText("Cancelar"));
  expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ command: "revoke" }));
  fireEvent.click(screen.getByText("Eliminar envío"));
  fireEvent.click(screen.getByText("Confirmar eliminación"));
  expect(await screen.findByText("Envío eliminado de Riviera Privileges.")).toBeVisible();
  expect(api).toHaveBeenCalledWith(expect.objectContaining({ command: "revoke", id: item.id }));
  expect(screen.queryByText("Hola Eva")).toBeNull();
});

test.each(["pause", "remove"])("%s retira la última promoción sin guardar otros borradores", async action => {
  api.mockImplementation(async ({ command }) => {
    if (command === "steps") return { steps: [{ id: "1", min_checkins: 2, reward_label: "Bebida", eligibility: "ALL", status: "active" }] };
    if (command === "audience") return { minimum: 1, promo_active: true, promo_title: "Bebida", players: [] };
    return { ok: true };
  });
  render(<ClubInvitations />);
  fireEvent.click(screen.getByRole("button", { name: "Promociones" }));
  await screen.findByDisplayValue("Bebida");
  fireEvent.click(screen.getByRole("button", { name: "Agregar promoción" }));
  if (action === "pause") fireEvent.change(screen.getAllByLabelText("Estado")[0], { target: { value: "paused" } });
  else fireEvent.click(screen.getAllByRole("button", { name: "Quitar" })[0]);
  await screen.findByText(action === "pause" ? "Promoción pausada." : "Promoción eliminada.");
  expect(api).toHaveBeenCalledWith(expect.objectContaining({ command: "saveSteps", change: { id: "1", action } }));
  expect(api).toHaveBeenCalledWith(expect.objectContaining({ command: "rule", minimum: 1, promo_active: false, promo_title: "" }));
  expect(screen.getAllByLabelText("Beneficio")).toHaveLength(action === "pause" ? 2 : 1);
});

test("un reintento sin confirmación conserva el identificador y el borrador", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const randomUUID = jest.fn(() => "11111111-1111-4111-8111-111111111111");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { randomUUID } });
  try {
    inboxQueue([{ minimum: 1, players: [{ rid: "RIV-00000011", name: "Eva", visits: 1 }] },
      Error(), { ok: true, push: "replayed" }]);
    render(<ClubInvitations />);
    fireEvent.click(screen.getByText("Invitaciones a jugadores"));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Invitación para Eva"), { target: { value: "Hola" } });
    for (let i = 0; i < 2; i++) {
      fireEvent.click(await screen.findByText("Revisar invitación"));
      fireEvent.click(screen.getByText("Enviar a Riviera Privileges · 1"));
      if (!i) await screen.findByText(/Sin confirmar · Revisa/);
    }
    expect(await screen.findByText(/Entrega anterior confirmada/)).toBeVisible();
    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[1][0].request_id).toBe(api.mock.calls[2][0].request_id);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
    else Reflect.deleteProperty(globalThis, "crypto");
  }
});

test("La baja en servidor prevalece sin almacenamiento local y se reutiliza la suscripción al reactivar", async () => {
  const rid = "RIV-00000056";
  const subscribe = jest.fn();
  const requestPermission = jest.fn();
  const existing = { endpoint: "test", toJSON: () => ({endpoint: "test"}) };
  const restore = ([
    [window, "Notification", {permission:"granted", requestPermission}],
    [window, "PushManager", class {}],
    [navigator, "serviceWorker", {getRegistration: async () => ({
      active:true, pushManager:{getSubscription:async () => existing,subscribe},
    })}],
  ] as const).map(([host,key,value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(host,key);
    Object.defineProperty(host,key,{configurable:true,value});
    return () => descriptor ? Object.defineProperty(host,key,descriptor) : Reflect.deleteProperty(host,key);
  });
  window.history.replaceState(null, "", "/mi-riviera-card/"+rid);
  localStorage.clear();
  try {
    api.mockReset().mockResolvedValue({publicKey:"key",pushOff:true,push:false,messages:[]});
    render(<PlayerInbox rid={rid} />);
    fireEvent.click(await screen.findByText("Preferencias"));
    const toggle = screen.getByRole("switch");
    expect(toggle).toHaveAttribute("aria-checked","false");
    fireEvent.focus(window);
    expect(api.mock.calls.filter(([b]) => b.operation === "push")).toHaveLength(0);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked","true"));
    expect(api.mock.calls.filter(([b]) => b.operation === "push")).toHaveLength(1);
    expect(api).toHaveBeenCalledWith(expect.objectContaining({explicit:true,subscription:{endpoint:"test"}}));
    expect(subscribe).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  } finally {
    restore.forEach(fn=>fn());
    window.history.replaceState(null,"","/");
    localStorage.clear();
  }
});
