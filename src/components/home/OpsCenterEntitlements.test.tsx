import "@testing-library/jest-dom";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { deriveAccountPlanSummary } from "../../lib/admin/accountPlan";
import { buildAccountUpgradeWhatsAppUrl } from "./unlockGameModesWhatsApp";
import { HomeDashboard } from "./HomeDashboard";
import { UserHeader } from "../UserHeader";
import type { GameModeId } from "./gameModesConfig";

let mockUser = { id: "org-padelito", email: "padelitopadel@gmail.com" };
let mockProfile = {
  name: "Padelito Warehouse",
  email: "padelitopadel@gmail.com",
  avatar_url: null as string | null,
};
let mockIsClubBranded = true;
let mockClubName = "Padelito Warehouse";
let mockEnabledModes: Record<GameModeId, boolean> | null = {
  "reta-equipos": true,
  "round-robin": true,
  americano: true,
  "duelo-2v2": true,
  "mini-torneo": false,
  liga: true,
};
let mockPremiumBranding = true;
const mockSignOut = jest.fn();

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({
    user: mockUser,
    userProfile: mockProfile,
    signOut: mockSignOut,
  }),
}));

jest.mock("../../contexts/AccountFeaturesContext", () => {
  const buildState = () => ({
    enabledModes: mockEnabledModes,
    permiteAjustePuntosManuales: true,
    visibleRankingOficial: true,
    coachingEnabled: true,
    premiumBrandingEnabled: mockPremiumBranding,
    brandingKey: mockIsClubBranded ? "padelito-warehouse" : null,
    loading: false,
    isModeEnabled: (modeId: GameModeId) =>
      mockEnabledModes ? mockEnabledModes[modeId] !== false : true,
    refreshModes: jest.fn(),
  });
  return {
    useAccountFeatures: () => buildState(),
    useAccountFeaturesOptional: () => buildState(),
  };
});

jest.mock("../../club-experience", () => ({
  useBranding: () => ({ nombre: mockClubName }),
  useClubExperience: () => ({
    branding: { nombre: mockClubName },
    isClubBranded: mockIsClubBranded,
    organizadorId: mockUser.id,
  }),
  ClubIdentity: () => <div data-testid="club-identity">{mockClubName}</div>,
  getAccountModeDisabledMessage: (label: string, org: string) =>
    `${label} no está habilitado para tu cuenta. Contacta a ${org}.`,
}));

jest.mock("../coaching/useCoachingNavRoles", () => ({
  useCoachingNavRoles: () => ({
    canAccessClubCoaching: true,
    canAccessCoachPortal: false,
    canAccessStudentCoaching: false,
  }),
}));

const mockLoadUserRetas = jest.fn();

jest.mock("../../lib/retasList", () => ({
  loadUserRetasForHome: (...args: unknown[]) => mockLoadUserRetas(...args),
  partitionHomeRetas: () => ({ active: [], recent: [], hasMore: false }),
}));

jest.mock("../liga/ligaNav", () => ({
  navigateLiga: jest.fn(),
}));

describe("Centro de operaciones — plan por cuenta y upgrades", () => {
  beforeEach(() => {
    mockSignOut.mockReset();
    mockLoadUserRetas.mockResolvedValue([]);
    mockUser = { id: "org-padelito", email: "padelitopadel@gmail.com" };
    mockProfile = {
      name: "Padelito Warehouse",
      email: "padelitopadel@gmail.com",
      avatar_url: null,
    };
    mockIsClubBranded = true;
    mockClubName = "Padelito Warehouse";
    mockPremiumBranding = true;
    mockEnabledModes = {
      "reta-equipos": true,
      "round-robin": true,
      americano: true,
      "duelo-2v2": true,
      "mini-torneo": false,
      liga: true,
    };
  });

  it("deriva BASE y PRO según los módulos y la marca de la cuenta", () => {
    const base = deriveAccountPlanSummary({
      enabledModes: {
        "reta-equipos": false,
        "round-robin": true,
        americano: false,
        "duelo-2v2": true,
        "mini-torneo": false,
        liga: false,
      },
      isClubBranded: false,
      premiumBrandingEnabled: false,
    });
    expect(base.tier).toBe("BASE");
    expect(base.activeCount).toBe(2);
    expect(base.lockedModes).toHaveLength(4);

    const pro = deriveAccountPlanSummary({
      enabledModes: mockEnabledModes,
      isClubBranded: true,
      premiumBrandingEnabled: true,
    });
    expect(pro.tier).toBe("PRO");
    expect(pro.activeCount).toBe(5);
    expect(pro.lockedModes.map((m) => m.id)).toEqual(["mini-torneo"]);

    const fullPlan = deriveAccountPlanSummary({
      enabledModes: {
        "reta-equipos": true,
        "round-robin": true,
        americano: true,
        "duelo-2v2": true,
        "mini-torneo": true,
        liga: true,
      },
      isClubBranded: true,
      premiumBrandingEnabled: true,
    });
    expect(fullPlan.tier).toBe("PRO");
    expect(fullPlan.activeCount).toBe(6);
    expect(fullPlan.lockedModes).toHaveLength(0);
  });

  it("mantiene PRO en el club completo y vuelve a BASE al cambiar a una comunidad sin upgrades", () => {
    mockEnabledModes = { ...mockEnabledModes!, "mini-torneo": true };
    const { rerender } = render(<UserHeader />);
    const openAccountMenu = () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Menú de cuenta" })[0]);
    };

    openAccountMenu();
    for (const menu of screen.getAllByRole("menu")) {
      expect(within(menu).getByText("PRO")).toHaveClass("user-plan-pill--pro");
      expect(within(menu).getByText("6/6 módulos activos")).toBeInTheDocument();
      expect(within(menu).getByRole("menuitem", { name: "Riviera Coaching" })).toBeInTheDocument();
    }
    expect(screen.getByRole("banner")).not.toHaveTextContent(/ESSENTIAL|BLACK/i);
    fireEvent.click(screen.getAllByRole("menuitem", { name: /Plan y upgrades/i })[0]);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Plan PRO");
    expect(dialog).not.toHaveTextContent(/ESSENTIAL|BLACK/i);
    const request = within(dialog).getByRole("link", { name: /Gestionar upgrade por WhatsApp/i });
    expect(decodeURIComponent(request.getAttribute("href") ?? "")).toContain("Plan actual: PRO");
    fireEvent.keyDown(document, { key: "Escape" });

    mockUser = { id: "community", email: "contacto@example.org" };
    mockClubName = "Comunidad";
    mockProfile = { name: mockClubName, email: mockUser.email, avatar_url: null };
    mockIsClubBranded = false;
    mockPremiumBranding = false;
    mockEnabledModes = {
      ...mockEnabledModes,
      "reta-equipos": false,
      "mini-torneo": false,
      americano: false,
      liga: false,
    };
    rerender(<UserHeader />);
    openAccountMenu();
    expect(screen.getByRole("banner")).not.toHaveTextContent(/ESSENTIAL|BLACK|\bPRO\b/i);
    for (const menu of screen.getAllByRole("menu")) {
      expect(within(menu).getByText("BASE")).not.toHaveClass("user-plan-pill--pro");
      expect(within(menu).getByText("2/6 módulos activos")).toBeInTheDocument();
    }
    fireEvent.click(screen.getAllByRole("menuitem", { name: /Plan y upgrades/i })[0]);
    expect(screen.getByRole("dialog")).toHaveTextContent("Plan BASE");
  });

  it("construye CTA de WhatsApp con club, correo, plan y módulo prellenados", () => {
    const url = buildAccountUpgradeWhatsAppUrl({
      clubName: "Padelito Warehouse",
      email: "padelitopadel@gmail.com",
      planTier: "PRO",
      moduleTitle: "Torneos",
    });
    expect(url).toContain("https://wa.me/525514745677?text=");
    const decoded = decodeURIComponent(url.split("text=")[1]);
    expect(decoded).toContain("Padelito Warehouse");
    expect(decoded).toContain("padelitopadel@gmail.com");
    expect(decoded).toContain("PRO");
    expect(decoded).toContain("Torneos");
  });

  it("en cuenta con Torneos bloqueado muestra cápsula Upgrade y abre modal con WhatsApp prellenado", async () => {
    render(
      <HomeDashboard
        userId={mockUser.id}
        onTournamentSelect={jest.fn()}
        onShowAllRetas={jest.fn()}
      />
    );

    await waitFor(() => {
      expect(mockLoadUserRetas).toHaveBeenCalledWith(mockUser.id);
    });

    const torneosBtn = screen.getByRole("button", { name: /Torneos/i });
    const ligaBtn = screen.getByRole("button", { name: /Liga/i });

    expect(torneosBtn).toHaveAttribute("aria-disabled", "true");
    expect(within(torneosBtn).getByText("Upgrade")).toBeInTheDocument();
    expect(ligaBtn).not.toHaveAttribute("aria-disabled");
    expect(within(ligaBtn).getByText("Activo")).toBeInTheDocument();

    // Descripción de Duelo 2 vs 2 concisa (1 sola línea sin nombre largo del club)
    expect(screen.getByText("Dos parejas, suma al ranking.")).toBeInTheDocument();

    fireEvent.click(torneosBtn);

    const dialog = screen.getByRole("dialog", { name: /Activar Torneos/i });
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getAllByText("Padelito Warehouse").length
    ).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText("padelitopadel@gmail.com")).toBeInTheDocument();
    const waLink = within(dialog).getByRole("link", {
      name: /Solicitar Torneos por WhatsApp/i,
    });
    expect(decodeURIComponent(waLink.getAttribute("href") ?? "")).toContain(
      "Padelito Warehouse"
    );
    expect(decodeURIComponent(waLink.getAttribute("href") ?? "")).toContain(
      "padelitopadel@gmail.com"
    );
    expect(decodeURIComponent(waLink.getAttribute("href") ?? "")).toContain(
      "Torneos"
    );

    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Cerrar" })[0]
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("en otra cuenta con todos los módulos activos no muestra Upgrade en Competencias", async () => {
    mockUser = { id: "org-riviera", email: "club@rivieraopen.com" };
    mockProfile = {
      name: "Riviera Open",
      email: "club@rivieraopen.com",
      avatar_url: null,
    };
    mockClubName = "Riviera Open";
    mockIsClubBranded = false;
    mockPremiumBranding = false;
    mockEnabledModes = {
      "reta-equipos": true,
      "round-robin": true,
      americano: true,
      "duelo-2v2": true,
      "mini-torneo": true,
      liga: true,
    };

    render(
      <HomeDashboard
        userId={mockUser.id}
        onTournamentSelect={jest.fn()}
        onShowAllRetas={jest.fn()}
      />
    );

    await waitFor(() => {
      expect(mockLoadUserRetas).toHaveBeenCalledWith(mockUser.id);
    });

    const torneosBtn = screen.getByRole("button", { name: /Torneos/i });
    const ligaBtn = screen.getByRole("button", { name: /Liga/i });
    expect(torneosBtn).not.toHaveAttribute("aria-disabled");
    expect(within(torneosBtn).getByText("Activo")).toBeInTheDocument();
    expect(within(ligaBtn).getByText("Activo")).toBeInTheDocument();
    expect(screen.queryByText("Upgrade")).not.toBeInTheDocument();
  });

  it("UserHeader muestra píldora de plan vigente, Plan y upgrades y Cerrar sesión", () => {
    render(<UserHeader />);

    expect(screen.getAllByText("PRO").length).toBeGreaterThanOrEqual(1);

    const menuButtons = screen.getAllByRole("button", { name: "Menú de cuenta" });
    fireEvent.click(menuButtons[0]);

    const planItems = screen.getAllByRole("menuitem", {
      name: /Plan y upgrades/i,
    });
    expect(planItems.length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByRole("menuitem", { name: /Cerrar sesión/i }).length
    ).toBeGreaterThanOrEqual(1);

    fireEvent.click(planItems[0]);

    const dialog = screen.getByRole("dialog", {
      name: /Plan y upgrades de la cuenta/i,
    });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("5 / 6")).toBeInTheDocument();
    expect(within(dialog).getByText("Torneos")).toBeInTheDocument();
  });
});
