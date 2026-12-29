import "@testing-library/jest-dom";
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Privileges } from "./Privileges";
import type { View, Entitlement } from "./Membership";
import { request } from "./client";

jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));

const api = request as jest.Mock;

function makeView(overrides?: {
  plan?: "ID" | "BLACK";
  used?: number;
  paidEnd?: string | null;
}): View {
  const plan = overrides?.plan ?? "BLACK";
  const used = overrides?.used ?? 3;
  const quota = plan === "BLACK" ? 30 : 10;
  const state: Entitlement = {
    selected: true,
    price: 99,
    plan,
    quota,
    used,
    remaining: Math.max(0, quota - used),
    today: "2026-12-24",
    asOf: "2026-12-24T12:00:00Z",
    reset: "2027-01-01",
    notifications: true,
    limits: { ID: 10, BLACK: 30 },
    payments: true,
    gift: false,
    hadGift: false,
    giftEnd: null,
    paidEnd: overrides?.paidEnd !== undefined ? overrides.paidEnd : plan === "BLACK" ? "2099-01-01T00:00:00Z" : null,
    pending: null,
  };
  return {
    state,
    card: {
      name: "Jugador Prueba",
      rid: "RIV-00000011",
      category: "Open",
      ranking: "#4",
      level: null,
      branch: null,
      photo: null,
      color: "#000000",
      qr: "prueba",
      url: "/ranking/jugador/RIV-00000011",
    },
  };
}

beforeEach(() => {
  api.mockReset();
});

test("BLACK con 3 check-ins muestra estado bloqueado 3 / 5, Riviera Coaching, WhatsApp sin Clip y acceso a promociones", async () => {
  api.mockResolvedValueOnce({ items: [] });
  const openClubMessages = jest.fn();
  const openCoaching = jest.fn();

  render(
    <Privileges
      view={makeView({ plan: "BLACK", used: 3 })}
      onCoaching={openCoaching}
      onOpenClubMessages={openClubMessages}
    />,
  );

  fireEvent.click(screen.getByText(/Abrir mi coaching/));
  expect(openCoaching).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText("Riviera Coaching").length).toBeGreaterThanOrEqual(2);
  expect(
    screen.getByText(/Seguimiento técnico, retroalimentación de partidos/),
  ).toBeInTheDocument();
  expect(screen.getByText("Bloqueado hasta tu 5.º check-in")).toBeInTheDocument();
  expect(screen.getByText("3 / 5")).toBeInTheDocument();
  expect(screen.getByText(/Te faltan 2 check-ins en este ciclo/)).toBeInTheDocument();
  expect(screen.queryByText(/Clip/i)).toBeNull();
  expect(
    await screen.findByRole("link", { name: "Gestionar BLACK por WhatsApp" }),
  ).toHaveAttribute("href", expect.stringMatching(/^https:\/\/wa\.me\/525514745677/));

  fireEvent.click(
    screen.getByRole("button", { name: /Ver promociones y mensajes de clubes/ }),
  );
  expect(openClubMessages).toHaveBeenCalledTimes(1);
});

test("BLACK con >= 5 check-ins muestra Activo · 10 % en retas y valida resumen de tarifa en backend sin apilar promos de caja", async () => {
  api
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({
      baseMxn: 250,
      discountPercent: 10,
      discountMxn: 25,
      finalMxn: 225,
      applied: true,
      reason: "applied",
      scope: "member_seat",
      stackable: false,
      benefit: {
        threshold: 5,
        percent: 10,
        used: 5,
        progress: 5,
        remainingToUnlock: 0,
        blackActive: true,
        eligible: true,
        status: "active",
        scope: "member_seat",
        stackable: false,
        reset: "2027-01-01",
      },
    })
    .mockResolvedValueOnce({
      baseMxn: 250,
      discountPercent: 0,
      discountMxn: 0,
      finalMxn: 250,
      applied: false,
      reason: "cashier_promo_conflict",
      scope: "member_seat",
      stackable: false,
      benefit: {
        threshold: 5,
        percent: 10,
        used: 5,
        progress: 5,
        remainingToUnlock: 0,
        blackActive: true,
        eligible: true,
        status: "active",
        scope: "member_seat",
        stackable: false,
        reset: "2027-01-01",
      },
    });

  render(<Privileges view={makeView({ plan: "BLACK", used: 5 })} />);

  expect(screen.getByText("Activo · 10 % en retas")).toBeInTheDocument();
  expect(screen.getByText("5 / 5")).toBeInTheDocument();

  fireEvent.click(screen.getByText("Validar resumen de tarifa"));
  fireEvent.click(
    screen.getByRole("button", { name: "Calcular tarifa validada" }),
  );

  expect(await screen.findByText("$225 MXN")).toBeInTheDocument();
  expect(screen.getByText("−$25 MXN")).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith({
    action: "privileges",
    rivieraId: "RIV-00000011",
    operation: "tariff",
    input: {
      baseMxn: 250,
      cashierPromoApplied: false,
      officialRivieraReta: true,
    },
  });

  fireEvent.click(screen.getByLabelText("Ya tiene promoción de caja aplicada"));
  fireEvent.click(
    screen.getByRole("button", { name: "Calcular tarifa validada" }),
  );

  expect(
    await screen.findByText(/No acumulable automáticamente con promociones de caja/),
  ).toBeInTheDocument();
  expect(screen.getByText("$0 MXN")).toBeInTheDocument();
});

test("ESSENTIAL ve separación limpia de beneficios y perks multiclub con etiquetas de elegibilidad", async () => {
  api.mockResolvedValueOnce({
    items: [
      {
        id: "b-1",
        revision: "rev-1",
        category: "Clubes aliados",
        title: "Calentamiento con bola oficial",
        sponsor: "Padelito Warehouse",
        description: "Bote de bolas incluido antes de tu partido.",
        terms: "Presenta tu tarjeta en recepción.",
        kind: "product",
        starts: "2026-12-01T00:00:00Z",
        ends: "2099-12-31T00:00:00Z",
        validation: "manual",
        available: 20,
        per_player: 1,
        perk: {
          type: "balls_warmup",
          typeLabel: "Bola y calentamiento",
          label: "Bote de bolas cortesía",
          eligibility: "ALL",
          eligibilityLabel: "Todos · ESSENTIAL y BLACK",
          until: "2099-12-31",
          expired: false,
          unlocked: true,
        },
      },
    ],
  });

  render(<Privileges view={makeView({ plan: "ID", used: 8 })} />);

  expect(screen.queryByText(/Abrir mi coaching/)).toBeNull();
  expect(screen.getByText("Exclusivo BLACK")).toBeInTheDocument();
  expect(screen.getByText("QR y Geo Check-in")).toBeInTheDocument();
  expect(screen.getByText("Foto y etiquetas")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Comparar ESSENTIAL vs BLACK"));
  const comparison = within(screen.getByRole("table", { name: "Planes Riviera Privileges" }));
  for (const [label, essential, black] of [
    ["Promociones e invitaciones Solo BLACK", "—", "Incluido"],
    ["Progreso por sede", "Básico", "Incluido"],
    ["Riviera Cam", "Estándar", "Estándar"],
    ["Insignia BLACK en Riviera ID", "—", "Incluido"],
  ]) {
    expect(comparison.getByRole("row", {
      name: [label, essential, black].join(" "),
    })).toBeVisible();
  }

  const benefitsList = screen.getByRole("list", {
    name: "Beneficios RIVIERA BLACK",
  });
  expect(within(benefitsList).getByText("30 check-ins/mes")).toBeInTheDocument();
  expect(within(benefitsList).getByText("Riviera Coaching")).toBeInTheDocument();
  expect(
    within(benefitsList).getByText("10 % en retas desde el 5.º check-in"),
  ).toBeInTheDocument();
  expect(
    within(benefitsList).getByText("Estadísticas y evolución"),
  ).toBeInTheDocument();
  expect(within(benefitsList).getByText("Perks ampliados")).toBeInTheDocument();
  expect(within(benefitsList).queryByText(/Wallet/i)).toBeNull();

  const walletSection = screen.getByRole("region", { name: "Riviera Privileges en la web" });
  expect(walletSection).toHaveTextContent("Riviera Privileges en la web");
  expect(document.body).not.toHaveTextContent(/riviera\s+card\b/i);
  expect(screen.queryAllByLabelText(/riviera\s+card\b/i)).toHaveLength(0);
  expect(screen.queryAllByTitle(/riviera\s+card\b/i)).toHaveLength(0);
  expect(walletSection).toHaveTextContent("no están habilitados");
  expect(walletSection).not.toHaveTextContent(/\bDisponible\b/);
  expect(screen.getByText(/Sin cobros en la app ni renovación automática/)).toBeInTheDocument();

  expect(
    await screen.findByText("Calentamiento con bola oficial"),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Promociones" })).toBeInTheDocument();
  expect(screen.getByText("Bola y calentamiento")).toBeInTheDocument();
  expect(screen.getByText("Todos los planes")).toBeInTheDocument();
  expect(screen.getByText("Bote de bolas cortesía")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /Ver promociones activas del club/ }),
  ).toHaveAttribute("href", "#rc29-club-promos");
});

test("Riviera Privileges en la web nunca muestra Disponible y mantiene la emisión apagada incluso con el flag activo", async () => {
  const original = Object.getOwnPropertyDescriptor(window, "isSecureContext");
  const prevFlag = process.env.REACT_APP_RIVIERA_NATIVE_WALLET;
  try {
    Object.defineProperty(window, "isSecureContext", {
      configurable: true,
      value: true,
    });
    delete process.env.REACT_APP_RIVIERA_NATIVE_WALLET;
    api.mockResolvedValueOnce({ items: [] });
    const base = makeView({ plan: "BLACK", used: 5 });
    const { rerender } = render(
      <Privileges
        view={{
          ...base,
          nativeWallet: {
            status: "ready",
            providers: { google: true, apple: false },
          },
          native: { google: true, apple: false },
        }}
      />,
    );
    const futureSection = await screen.findByRole("region", {
      name: "Riviera Privileges en la web",
    });
    expect(futureSection).toHaveTextContent("Riviera Privileges en la web");
    expect(futureSection).toHaveTextContent("no están habilitados");
    expect(futureSection).not.toHaveTextContent(/\bDisponible\b/);
    expect(
      within(futureSection).queryByRole("button", {
        name: /Google Wallet|Apple Wallet/,
      }),
    ).toBeNull();

    process.env.REACT_APP_RIVIERA_NATIVE_WALLET = "true";
    api.mockResolvedValueOnce({ items: [] });
    rerender(
      <Privileges
        view={{
          ...base,
          nativeWallet: {
            status: "ready",
            providers: { google: true, apple: false },
          },
          native: { google: true, apple: false },
        }}
      />,
    );
    const activeSection = await screen.findByRole("region", {
      name: "Riviera Privileges en la web",
    });
    expect(activeSection).not.toHaveTextContent(/\bDisponible\b/);
    expect(
      within(activeSection).queryByRole("button", {
        name: "Añadir a Google Wallet",
      }),
    ).toBeNull();
  } finally {
    if (prevFlag === undefined) delete process.env.REACT_APP_RIVIERA_NATIVE_WALLET;
    else process.env.REACT_APP_RIVIERA_NATIVE_WALLET = prevFlag;
    if (original) Object.defineProperty(window, "isSecureContext", original);
    else Reflect.deleteProperty(window, "isSecureContext");
  }
});
