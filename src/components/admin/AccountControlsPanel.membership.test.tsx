import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AccountControlsPanel } from "./AccountControlsPanel";
import * as accountControls from "../../lib/admin/accountControls";
import * as segment from "../../lib/admin/membershipSegment";
import type { AdminJugadorRow } from "../../lib/admin/accountControls";

jest.mock("../../lib/admin/accountControls", () => ({
  ...jest.requireActual("../../lib/admin/accountControls"),
  fetchOrganizadorAccountSettings: jest.fn(),
  listJugadoresForAdmin: jest.fn(),
}));
jest.mock("../../lib/admin/membershipSegment", () => ({
  ...jest.requireActual("../../lib/admin/membershipSegment"),
  fetchMembershipTiers: jest.fn(),
}));
jest.mock("./PlayerMembershipModal", () => ({
  __esModule: true,
  default: ({ rivieraId, onClose }: { rivieraId: string; onClose: () => void }) => (
    <div role="dialog" aria-label="Membresía">
      Panel de membresía {rivieraId}
      <button onClick={onClose}>Cerrar membresía</button>
    </div>
  ),
}));

const controls = accountControls as jest.Mocked<typeof accountControls>;
const tiers = segment as jest.Mocked<typeof segment>;

function jugador(id: string, nombre: string, rivieraId: string | null): AdminJugadorRow {
  return {
    id,
    nombre,
    slug: id,
    categoria: "open",
    estado: "activo",
    visible_publico: false,
    suma_ranking: true,
    puntos_totales: 100,
    created_at: "2026-01-01T00:00:00Z",
    publicacion: {
      rivieraId,
      officialPlayerKey: null,
      esCedido: false,
      publicadoGlobal: false,
      publicacionPropia: false,
      perfilPublicadoId: null,
      origenOrganizadorId: null,
      origenNombre: null,
      conflicto: false,
      puedePublicar: true,
      puedeRetirar: false,
      motivoBloqueo: null,
    },
  } as AdminJugadorRow;
}

const players = [
  jugador("a", "Ana Black", "RIV-00000001"),
  jugador("b", "Beto Essential", "RIV-00000002"),
  jugador("c", "Carla Sin Tarjeta", "RIV-00000003"),
  jugador("d", "Dani Sin RIV", null),
];

function renderPanel() {
  render(
    <AccountControlsPanel
      organizadorId="org-1"
      accountLabel="Club Demo"
      layout="page"
      sectionFilter="jugadores"
    />
  );
}
const row = (name: string) =>
  screen
    .getAllByRole("listitem")
    .find((li) => within(li).queryByText(name)) as HTMLElement;

beforeEach(() => {
  jest.clearAllMocks();
  controls.fetchOrganizadorAccountSettings.mockResolvedValue({
    modes: {},
    permiteAjustePuntosManuales: true,
    visibleRankingOficial: true,
    premiumBrandingEnabled: false,
    brandingKey: null,
  } as never);
  controls.listJugadoresForAdmin.mockResolvedValue(players);
  tiers.fetchMembershipTiers.mockResolvedValue({
    "RIV-00000001": "BLACK",
    "RIV-00000002": "ESSENTIAL",
    "RIV-00000003": "NONE",
  });
});

test("muestra el estado de membresía de cada jugador desde el lote del panel maestro", async () => {
  renderPanel();
  await waitFor(() => expect(within(row("Ana Black")).getByText("BLACK")).toBeInTheDocument());
  expect(tiers.fetchMembershipTiers).toHaveBeenCalledWith([
    "RIV-00000001",
    "RIV-00000002",
    "RIV-00000003",
  ]);
  expect(within(row("Beto Essential")).getByText("ESSENTIAL")).toBeInTheDocument();
  expect(within(row("Carla Sin Tarjeta")).getByText("Sin tarjeta")).toBeInTheDocument();
  expect(within(row("Dani Sin RIV")).getByText("Sin tarjeta")).toBeInTheDocument();
  expect(within(row("Dani Sin RIV")).queryByRole("button", { name: "Membresía" })).toBeNull();
});

test("filtra por segmento y copia solo los Riviera ID visibles, sin correos", async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  renderPanel();
  const group = await screen.findByRole("group", { name: "Filtrar por membresía" });
  fireEvent.click(within(group).getByRole("button", { name: "BLACK" }));
  expect(screen.getByText("Ana Black")).toBeInTheDocument();
  expect(screen.queryByText("Beto Essential")).toBeNull();
  fireEvent.click(within(group).getByRole("button", { name: "Sin BLACK" }));
  expect(screen.queryByText("Ana Black")).toBeNull();
  expect(screen.getByText("Beto Essential")).toBeInTheDocument();
  expect(screen.getByText("Dani Sin RIV")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Copiar Riviera ID (2)" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("RIV-00000002\nRIV-00000003"));
  expect(writeText.mock.calls[0][0]).not.toMatch(/@/);
  fireEvent.click(within(group).getByRole("button", { name: "ESSENTIAL" }));
  expect(screen.getByText("Beto Essential")).toBeInTheDocument();
  expect(screen.queryByText("Carla Sin Tarjeta")).toBeNull();
});

test("Membresía abre el panel existente enfocado en el Riviera ID de la fila", async () => {
  renderPanel();
  await screen.findByRole("group", { name: "Filtrar por membresía" });
  fireEvent.click(within(row("Beto Essential")).getByRole("button", { name: "Membresía" }));
  expect(await screen.findByRole("dialog", { name: "Membresía" })).toHaveTextContent(
    "RIV-00000002"
  );
  fireEvent.click(screen.getByText("Cerrar membresía"));
  expect(screen.queryByRole("dialog", { name: "Membresía" })).toBeNull();
});

test("sin acceso al panel de membresías no muestra badges, filtros ni botón", async () => {
  tiers.fetchMembershipTiers.mockRejectedValue(new Error("403"));
  renderPanel();
  await screen.findByText("Ana Black");
  await waitFor(() => expect(tiers.fetchMembershipTiers).toHaveBeenCalled());
  expect(screen.queryByRole("group", { name: "Filtrar por membresía" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Membresía" })).toBeNull();
  expect(screen.queryByText("Sin tarjeta")).toBeNull();
});
