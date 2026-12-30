import "@testing-library/jest-dom";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClubPromotions, ClubPromoClaims, notifyPromoRefresh } from "./ClubPromotions";
import { supabase } from "../../lib/supabaseClient";
import { request } from "./client";

jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
const api = request as jest.Mock;

const club = {
  club: "c-padelito",
  name: "Padelito Warehouse",
  visits: 1,
  last_visit: "2026-12-23T18:00:00Z",
  claims: [],
  steps: [] as unknown[],
};

beforeEach(() => {
  api.mockReset();
  club.steps = [];
  club.visits = 1;
  club.claims = [];
});

test("Promociones refresca escalones nuevos del club y cruza los check-ins del ciclo", async () => {
  api.mockImplementation(async (body: { operation?: string }) => {
    if (body.operation === "steps") return { plan: "ID", clubs: [{ ...club, steps: club.steps }] };
    return { messages: [] };
  });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  expect(await screen.findByText(/Aún no hay promociones activas/)).toBeVisible();
  expect(screen.queryByText("Bebida Gratis")).toBeNull();

  club.steps = [
    {
      id: "s2",
      min_checkins: 2,
      reward_label: "Bebida Gratis",
      eligibility: "ALL",
      checkins: 1,
      status: "locked",
      ends_at: "2099-01-26T05:59:59.000Z",
    },
    {
      id: "s5",
      min_checkins: 5,
      reward_label: "50% Descuento 1 hora cancha",
      eligibility: "ALL",
      checkins: 1,
      status: "locked",
    },
    {
      id: "s-old",
      min_checkins: 1,
      reward_label: "Promo vencida",
      eligibility: "ALL",
      checkins: 1,
      status: "locked",
      ends_at: "2026-01-01T05:59:59.000Z",
    },
    {
      id: "s-soon",
      min_checkins: 4,
      reward_label: "Gorra del club",
      eligibility: "ALL",
      checkins: 1,
      status: "locked",
      starts_at: "2099-01-02T06:00:00.000Z",
      ends_at: "2099-01-31T05:59:59.000Z",
    },
    {
      id: "s-black",
      min_checkins: 3,
      reward_label: "Reta BLACK",
      eligibility: "BLACK",
      checkins: 1,
      status: "locked",
    },
  ];

  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });

  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  expect(await screen.findByText("Bebida Gratis")).toBeVisible();
  expect(screen.getByText("50% Descuento 1 hora cancha")).toBeVisible();
  expect(screen.getByText("Gorra del club")).toBeVisible();
  expect(screen.getByText("1/2")).toBeVisible();
  expect(screen.getByText("1/5")).toBeVisible();
  expect(screen.getByText("1/4")).toBeVisible();
  expect(screen.getByText("2 check-ins")).toBeVisible();
  expect(screen.getAllByText("Solo BLACK").length).toBeGreaterThan(0);
  expect(screen.getByText(/Desde 2/)).toBeVisible();
  expect(screen.queryByText("Todos los planes")).toBeNull();
  expect(screen.queryByText("Promo vencida")).toBeNull();
  await waitFor(() => expect(api.mock.calls.filter(([body]) => body.operation === "steps").length).toBeGreaterThan(1));
});

test("Promociones muestra Desbloqueado y Beneficio adquirido según el ciclo", async () => {
  api.mockImplementation(async (body: { operation?: string }) => {
    if (body.operation === "steps")
      return {
        plan: "ID",
        clubs: [{
          ...club,
          visits: 2,
          steps: [{
            id: "s2",
            min_checkins: 2,
            reward_label: "Bebida Gratis",
            eligibility: "ALL",
            checkins: 2,
            status: "unlocked",
          }],
          claims: [{
            id: "q2",
            step: "s2",
            min_checkins: 2,
            reward_label: "Bebida Gratis",
            eligibility: "ALL",
            unlocked_at: "2026-12-25T18:00:00Z",
            redeemed_at: null,
          }],
        }],
      };
    return { messages: [] };
  });
  const view = render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  expect(await screen.findByText("Desbloqueado")).toHaveClass("rp-unlocked");
  expect(screen.getByRole("listitem")).toHaveClass("rp-ready");
  expect(screen.getByText("2/2 check-ins")).toBeVisible();
  expect(screen.getByRole("region", { name: "Promociones" })).not.toHaveTextContent(/riviera\s+card\b/i);
  view.unmount();

  api.mockImplementation(async (body: { operation?: string }) => {
    if (body.operation === "steps")
      return {
        plan: "ID",
        clubs: [{
          ...club,
          visits: 2,
          steps: [{
            id: "s2",
            min_checkins: 2,
            reward_label: "Bebida Gratis",
            eligibility: "ALL",
            checkins: 0,
            status: "locked",
          }],
          claims: [{
            id: "q2",
            step: "s2",
            min_checkins: 2,
            reward_label: "Bebida Gratis",
            eligibility: "ALL",
            unlocked_at: "2026-12-20T18:00:00Z",
            redeemed_at: "2026-12-24T19:00:00Z",
          }],
        }],
      };
    return { messages: [] };
  });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  expect(await screen.findByText(/Beneficio adquirido/)).toBeVisible();
  expect(screen.getByRole("listitem")).not.toHaveClass("rp-ready");
  expect(screen.queryByText("Desbloqueado")).toBeNull();
  expect(screen.getByText("0/2")).toBeVisible();
});

test("una invitación revocada desaparece y se cierra solo su aviso", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  const close = jest.fn(), other = jest.fn();
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
    getRegistrations: async () => [{ getNotifications: async () => [
      { tag: "riviera-clubs-abc", close }, { tag: "riviera-clubs-other", close: other },
    ] }],
  } });
  try {
    api.mockResolvedValueOnce({ clubs: [], personal: [{
      id: "abc", name: "Club", whatsapp: "525551234567",
      perk: { label: "Pista libre", until: "2099-12-25", eligibility: "ALL", unlocked: true },
    }] }).mockResolvedValue({ clubs: [], personal: [], revoked: ["abc"] });
    render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
    expect(await screen.findByText("Pista libre")).toBeVisible();
    act(() => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(other).not.toHaveBeenCalled();
    expect(screen.queryByText("Pista libre")).toBeNull();
  } finally {
    if (descriptor) Object.defineProperty(navigator, "serviceWorker", descriptor);
    else Reflect.deleteProperty(navigator, "serviceWorker");
  }
});

test.each([
  "https://wa.me/525551234567?text=Promo%20VIP&ref=A",
  "https://wa.me/message/ABC123",
  "https://chat.whatsapp.com/GrupoVIP?mode=invite",
  "https://api.whatsapp.com/send?phone=525551234567&text=Hola+club",
  null,
])("canje directo conserva el enlace %s y usa el club solo si falta", async own => {
  api.mockResolvedValue({ plan: "ID", clubs: [{ ...club, whatsapp: "525550000000",
    steps: [{ id: "one", status: "unlocked", eligibility: "ALL", min_checkins: 1,
      reward_label: "Agua", redeem_whatsapp_url: own }],
  }] });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  const href = (await screen.findByRole("link", { name: "Canjear por WhatsApp" })).getAttribute("href");
  expect(href).toEqual(own || expect.stringMatching(/^https:\/\/wa\.me\/525550000000\?text=/));
});

test("sin destino de canje muestra aviso en lugar de navegar a actividad", async () => {
  api.mockResolvedValue({ plan: "ID", clubs: [{ ...club, steps: [
    { id: "one", status: "unlocked", eligibility: "ALL", min_checkins: 1, reward_label: "Agua" },
  ] }] });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  expect(await screen.findByText("Canjea tu promo en caja")).toBeVisible();
  expect(screen.queryByText(/WhatsApp no disponible/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

test("dos promociones usan enlaces distintos y solo la tercera usa el respaldo", async () => {
  const first = "https://wa.me/525551234567?text=Agua%20gratis";
  const second = "https://api.whatsapp.com/send?phone=525558765432&ref=sede";
  const steps = [first, second, null].map((redeem_whatsapp_url, i) => ({
    id: String(i), min_checkins: i + 1, reward_label: ["Agua", "Pista", "Bolas"][i],
    eligibility: "ALL", status: "unlocked", redeem_whatsapp_url,
  }));
  api.mockResolvedValue({ plan: "ID", clubs: [{ ...club, visits: 3, whatsapp: "525550000000", steps }] });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  const links = await screen.findAllByRole("link", { name: "Canjear por WhatsApp" });
  expect(links).toHaveLength(3);
  expect(links[0]).toHaveAttribute("href", first);
  const message = (label: string) => encodeURIComponent(
    "Quiero canjear esta promoción de Padelito Warehouse: " + label + " (Riviera ID: RIV-00000011).",
  );
  expect(links[1]).toHaveAttribute("href", second + "&text=" + message("Pista"));
  expect(links[2]).toHaveAttribute("href", "https://wa.me/525550000000?text=" + message("Bolas"));
});

test.each([
  { panel: "jugador", calls: 1 },
  { panel: "club", calls: 2 },
])("respaldo de 60 s en $panel, pausa en segundo plano y actualización por eventos", async ({ panel, calls }) => {
  jest.useFakeTimers();
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(false);
  try {
    api.mockResolvedValue({ plan: "ID", clubs: [], claims: [], steps: [] });
    const { unmount } = render(panel === "club" ? <ClubPromoClaims /> : (
      <ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />
    ));
    await act(async () => { jest.advanceTimersByTime(59_999); });
    expect(api).toHaveBeenCalledTimes(calls);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(api).toHaveBeenCalledTimes(2 * calls);
    hidden.mockReturnValue(true);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      notifyPromoRefresh();
      jest.advanceTimersByTime(60_000);
    });
    expect(api).toHaveBeenCalledTimes(2 * calls);
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(api).toHaveBeenCalledTimes(3 * calls);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(api).toHaveBeenCalledTimes(4 * calls);
    await act(async () => { notifyPromoRefresh(); });
    expect(api).toHaveBeenCalledTimes(5 * calls);
    unmount();
    notifyPromoRefresh();
    jest.advanceTimersByTime(60_000);
    expect(api).toHaveBeenCalledTimes(5 * calls);
  } finally {
    hidden.mockRestore();
    jest.useRealTimers();
  }
});

test("diez suscripciones simultáneas comparten una sola revalidación del catálogo", async () => {
  jest.useFakeTimers();
  const subscribe = jest.fn().mockReturnThis();
  const channel = jest.fn(() => ({ on: jest.fn().mockReturnThis(), subscribe }));
  const removeChannel = jest.fn();
  Object.assign(supabase, { channel, removeChannel });
  try {
    const clubs = Array.from({ length: 10 }, (_, i) => ({
      ...club, club: String(i), steps: [{ id: "s", min_checkins: 1, eligibility: "ALL", reward_label: "Agua" }],
    }));
    api.mockResolvedValue({ clubs, plan: "ID" });
    const { unmount } = render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
    await act(async () => undefined);
    expect(channel).toHaveBeenCalledTimes(10);
    await act(async () => {
      for (const [notify] of subscribe.mock.calls) notify("SUBSCRIBED");
      jest.advanceTimersByTime(500);
    });
    unmount();
    expect(api).toHaveBeenCalledTimes(2);
    expect(removeChannel).toHaveBeenCalledTimes(10);
  } finally {
    Reflect.deleteProperty(supabase, "channel");
    Reflect.deleteProperty(supabase, "removeChannel");
    jest.useRealTimers();
  }
});

test("la señal de sede revalida y descarta canjes de promociones retiradas", async () => {
  const channel = { on: jest.fn().mockReturnThis(), subscribe: jest.fn().mockReturnThis() };
  const removeChannel = jest.fn();
  Object.assign(supabase, { channel: jest.fn(() => channel), removeChannel });
  const claims = [{ id: "q", step: "a", reward_label: "Agua", eligibility: "ALL", redeemed_at: null }];
  const step = { id: "a", reward_label: "Agua", eligibility: "ALL", min_checkins: 1 };
  api.mockResolvedValueOnce({ clubs: [{ ...club, steps: [step], claims }] })
    .mockResolvedValue({ clubs: [{ ...club, steps: [{ ...step, status: "paused" }], claims }] });
  try {
    render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
    expect(await screen.findByText("Agua")).toBeVisible();
    expect(supabase.channel).toHaveBeenCalledWith("club-promos-c-padelito");
    await act(async () => { channel.on.mock.calls[0][2](); });
    expect(await screen.findByText(/Aún no hay promociones activas/)).toBeVisible();
    expect(screen.queryByText("Agua")).toBeNull();
    expect(removeChannel).toHaveBeenCalledWith(channel);
  } finally {
    Reflect.deleteProperty(supabase, "channel");
    Reflect.deleteProperty(supabase, "removeChannel");
  }
});

test("las ofertas personales respetan revocaciones, vigencia y el plan confirmado por el catálogo", async () => {
  const offer = {
    id: "solo", name: "Club", whatsapp: "525550000000",
    perk: { label: "Pista exclusiva", until: "2099-01-01", eligibility: "BLACK", unlocked: true },
  };
  api.mockResolvedValue({ clubs: [], plan: "ID", revoked: ["old"], personal: [
    offer,
    { ...offer, id: "old", perk: { ...offer.perk, label: "Retirada" } },
    { ...offer, id: "expired", perk: { ...offer.perk, label: "Vencida", until: "2000-01-01" } },
  ] });
  render(<ClubPromotions rid="RIV-00000011" plan="BLACK" onPrivileges={jest.fn()} />);
  expect(await screen.findByText("Pista exclusiva")).toBeVisible();
  expect(screen.queryByText(/Retirada|Vencida/)).toBeNull();
  expect(screen.getByText("Bloqueada")).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  api.mockResolvedValue({ clubs: [], plan: "BLACK", personal: [offer] });
  await act(async () => { notifyPromoRefresh(); });
  expect(screen.getByRole("link", { name: "Canjear por WhatsApp" })).toBeVisible();
});

test("el canje personal vence a medianoche del centro de México sin otra consulta", async () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date("2027-01-01T05:59:59.000Z"));
    api.mockResolvedValue({ clubs: [], plan: "ID", personal: [{
      id: "fin", name: "Club", whatsapp: "525550000000",
      perk: { label: "Cortesía", until: "2026-12-31", eligibility: "ALL", unlocked: true },
    }] });
    render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
    await act(async () => undefined);
    act(() => { jest.advanceTimersByTime(999); });
    expect(screen.getByRole("link", { name: "Canjear por WhatsApp" })).toBeVisible();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Cortesía")).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test("una promoción vence con la pantalla abierta sin esperar la siguiente consulta", async () => {
  jest.useFakeTimers();
  try {
    const step = { id: "a", min_checkins: 1, reward_label: "Agua", eligibility: "ALL",
      ends_at: new Date(Date.now() + 1000).toISOString() };
    api.mockResolvedValue({ clubs: [{ ...club, steps: [step] }] });
    render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
    expect(await screen.findByText("Agua")).toBeVisible();
    act(() => { jest.advanceTimersByTime(1001); });
    expect(screen.queryByText("Agua")).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test("diez sedes cerradas, filtros por escalón y vigencia común por sede", async () => {
  const clubs = Array.from({ length: 10 }, (_, i) => ({
    ...club, club: String(i), name: "Club " + i,
    steps: [
      { id: "a", min_checkins: 1, reward_label: "Agua", eligibility: "ALL",
        status: i === 0 ? "unlocked" : "locked", ends_at: "2099-12-31T12:00:00Z" },
      { id: "b", min_checkins: 5, reward_label: "Raqueta", eligibility: "BLACK",
        status: "locked", ends_at: "2099-12-31T12:00:00Z" },
    ],
  }));
  api.mockResolvedValue({ clubs, plan: "ID" });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  expect(await screen.findByText("10 clubes")).toBeVisible();
  expect(screen.getAllByRole("button", { expanded: false })).toHaveLength(10);
  expect(screen.queryByText("Agua")).toBeNull();
  fireEvent.click(screen.getByText("Club 0"));
  expect(screen.getAllByText(/Vigente hasta/)).toHaveLength(1);
  fireEvent.click(screen.getByText("Listas"));
  expect(screen.getByText("1 club")).toBeVisible();
  expect(screen.getByText("Agua")).toBeVisible();
  expect(screen.queryByText("Raqueta")).toBeNull();
  fireEvent.click(screen.getByText("Por desbloquear"));
  fireEvent.click(screen.getByText("Club 0"));
  expect(screen.queryByText("Agua")).toBeNull();
  fireEvent.click(screen.getByText("BLACK"));
  expect(screen.getAllByText("Solo BLACK")).toHaveLength(10);
  expect(screen.queryByText("Ver promos")).toBeNull();
  fireEvent.click(screen.getByText("Club 1"));
  expect(screen.getByText("Raqueta")).toBeVisible();
  expect(screen.queryByText("Agua")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

test("no destaca una promoción BLACK sin plan activo aunque se alcance la meta", async () => {
  const steps = [{ id: "black", min_checkins: 1, reward_label: "Bebida",
    eligibility: "BLACK", status: "unlocked", checkins: 1 }];
  api.mockResolvedValue({ clubs: [{ ...club, steps }], plan: "ID" });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Padelito Warehouse/ }));
  expect(screen.getByRole("listitem")).not.toHaveClass("rp-ready");
  expect(screen.getByText("Bloqueada")).toBeVisible();
  expect(screen.queryByText("Desbloqueado")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

test("una sede con promociones exclusivamente futuras no ofrece canje anticipado", async () => {
  const steps = [{ id: "future", min_checkins: 1, reward_label: "Agua",
    eligibility: "ALL", status: "unlocked", starts_at: "2099-12-30T00:00:00Z" }];
  api.mockResolvedValue({ clubs: [{ ...club, steps }], plan: "ID" });
  render(<ClubPromotions rid="RIV-00000011" plan="ID" onPrivileges={jest.fn()} />);
  fireEvent.click(await screen.findByText("Próximamente"));
  expect(screen.getByRole("listitem")).not.toHaveClass("rp-ready");
  expect(screen.getByText(/Desde/)).toBeVisible();
  expect(screen.queryByText("Desbloqueado")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
