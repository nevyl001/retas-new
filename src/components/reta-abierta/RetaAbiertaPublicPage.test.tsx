import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  RetaAbiertaPublicPage,
  formatPublicPrice,
  splitDecoratedCopy,
} from "./RetaAbiertaPublicPage";
import type { OpenRegistrationPublicDto } from "../../lib/retaAbierta/types";

const mockFetchOpenRegistrationPublic = jest.fn();
const mockLoadAllCancellationTokens = jest.fn();

jest.mock("../../club-experience", () => ({
  useOrganizerDisplayName: () => "Padelito Warehouse",
}));

jest.mock("../torneo-express/public/PublicTorneoExpressShell", () => ({
  PublicTorneoExpressShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="mock-te-shell">{children}</div>
  ),
}));

jest.mock("../../lib/retaAbierta/useRetaAbiertaRealtime", () => ({
  useRetaAbiertaRealtime: jest.fn(),
}));

jest.mock("../../lib/retaAbierta/retaAbiertaService", () => ({
  fetchOpenRegistrationPublic: (...args: unknown[]) =>
    mockFetchOpenRegistrationPublic(...args),
  loadAllCancellationTokens: (...args: unknown[]) =>
    mockLoadAllCancellationTokens(...args),
  storeCancellationToken: jest.fn(),
  removeCancellationToken: jest.fn(),
  previewRivieraIdForOpenRegistration: jest.fn(),
  joinOpenRegistration: jest.fn(),
  cancelOpenRegistration: jest.fn(),
  mapJoinErrorMessage: jest.fn((code: string) => code),
}));

const BASE_DTO: OpenRegistrationPublicDto = {
  ok: true,
  slug: "warehouse-night",
  mode_type: "americano",
  entity_id: "ent-1",
  registration_id: "reg-1",
  tournament_id: "tour-1",
  organizador_id: "org-1",
  name: "⚡ 🏆 Warehouse Night",
  description:
    "🔥 ¡La cancha te espera! Entra, demuestra tus habilidades. 🎾🏆",
  status: "open",
  capacity: 8,
  confirmed_count: 2,
  waitlist_count: 0,
  spots_left: 6,
  waitlist_enabled: false,
  approval_required: false,
  registration_deadline: null,
  scheduled_at: "2026-12-07T19:00:00-06:00",
  scheduled_until: "2026-12-07T21:00:00-06:00",
  duration_minutes: 120,
  category_label: "5ta Fuerza y 6ta Fuerza",
  rama_label: null,
  location_label: "Padelito Warehouse",
  cancha_label: null,
  costo: "300",
  premio: "Overgrip + Bebida",
  tournament_format: "americano",
  championship_enabled: false,
  display_rating: true,
  display_photo: true,
  is_finished: false,
  is_started: false,
  entries: [
    {
      id: "e1",
      status: "confirmed",
      riviera_id: "RIV-00000410",
      nombre: "Roman León",
      foto_url: "https://example.test/roman.jpg",
      rating: 2.98,
      categoria: "6ta Fuerza",
    },
    {
      id: "e2",
      status: "confirmed",
      riviera_id: "RIV-00000585",
      nombre: "Felipe Lira",
      foto_url: null,
      rating: 2.93,
      categoria: "6ta Fuerza",
    },
  ],
};

describe("RetaAbiertaPublicPage helpers & UI refinements", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadAllCancellationTokens.mockReturnValue([]);
  });

  test("formatPublicPrice formatea montos numéricos sin romper textos libres", () => {
    expect(formatPublicPrice("300")).toBe("$300");
    expect(formatPublicPrice("300.00")).toBe("$300");
    expect(formatPublicPrice("300 mxn")).toBe("$300 MXN");
    expect(formatPublicPrice("$450")).toBe("$450");
    expect(formatPublicPrice("Gratis")).toBe("Gratis");
  });

  test("splitDecoratedCopy extrae emojis decorativos para sustituirlos con SVGs", () => {
    const t = splitDecoratedCopy("⚡ 🏆 Warehouse Night");
    expect(t.leading).toEqual(["zap", "trophy"]);
    expect(t.text).toBe("Warehouse Night");

    const d = splitDecoratedCopy("🔥 ¡La cancha te espera! 🎾🏆");
    expect(d.leading).toEqual(["flame"]);
    expect(d.trailing).toEqual(["ball", "trophy"]);
    expect(d.text).toBe("¡La cancha te espera!");
  });

  test("muestra precio formateado, evita repetir club, unifica cupos y permite cancelar asistencia desde cualquier dispositivo", async () => {
    mockFetchOpenRegistrationPublic.mockResolvedValue({
      ok: true,
      dto: BASE_DTO,
    });

    render(<RetaAbiertaPublicPage slug="warehouse-night" />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Warehouse Night"
      );
    });

    // No deben quedar emojis crudos en título o descripción
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toMatch(
      /⚡|🏆/
    );
    expect(
      screen.getByText(/¡La cancha te espera!/i).textContent
    ).not.toMatch(/🔥|🎾|🏆/);

    // Precio formateado con signo de pesos
    expect(screen.getByText("$300")).toBeInTheDocument();
    expect(screen.getByText("Overgrip + Bebida")).toBeInTheDocument();

    // El club ya está en el shell superior: no se repite bajo H1 ni en LUGAR
    expect(screen.queryByText("Padelito Warehouse")).not.toBeInTheDocument();

    // Un solo contador arriba + barra de progreso, sin pill duplicado junto a "Confirmados"
    expect(
      screen.getByText("2/8 jugadores · 6 lugares disponibles")
    ).toBeInTheDocument();
    expect(screen.queryByText(/6 disponibles/i)).not.toBeInTheDocument();
    expect(screen.getByText(/2 de 8/)).toBeInTheDocument();

    // CTA principal + acción secundaria discreta de cancelar siempre accesible (móvil/escritorio)
    expect(
      screen.getByRole("button", { name: /Quiero jugar.*Quedan 6 lugares/i })
    ).toBeInTheDocument();
    const cancelBtn = screen.getByRole("button", {
      name: /Cancelar mi asistencia/i,
    });
    expect(cancelBtn).toBeInTheDocument();

    // Al pulsar cancelar sin tokens locales igual lista los jugadores inscritos para quitar uno
    fireEvent.click(cancelBtn);
    expect(
      screen.getByRole("heading", { name: /¿A quién quieres cancelar\?/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Roman León")).toBeInTheDocument();
    expect(screen.getByText("Felipe Lira")).toBeInTheDocument();
  });

  test("con inscripción local sigue permitiendo sumar jugadores y ofrece cancelar", async () => {
    mockLoadAllCancellationTokens.mockReturnValue([
      {
        entryId: "e2",
        token: "tok-1234567890abcdef",
        nombre: "Felipe Lira",
        rivieraId: "RIV-00000585",
        savedAt: Date.now(),
      },
    ]);
    mockFetchOpenRegistrationPublic.mockResolvedValue({
      ok: true,
      dto: BASE_DTO,
    });

    render(<RetaAbiertaPublicPage slug="warehouse-night" />);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Quiero jugar.*Quedan 6 lugares/i })
      ).toBeInTheDocument();
    });

    expect(
      screen.getByRole("button", {
        name: /Cancelar mi asistencia/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Tu asistencia está confirmada")
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /Lugar disponible/i })
    ).toHaveLength(6);
  });
});
