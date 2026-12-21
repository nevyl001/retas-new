import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SitioOficialPanel } from "./SitioOficialPanel";
import {
  fetchSitioOficialFichas,
  mapSitioOficialRows,
  setSitioOficialPublicacion,
} from "../../lib/admin/sitioOficialService";

jest.mock("../../lib/admin/sitioOficialService", () => {
  const actual = jest.requireActual("../../lib/admin/sitioOficialService");
  return {
    ...actual,
    fetchSitioOficialFichas: jest.fn(),
    setSitioOficialPublicacion: jest.fn(),
  };
});

const fetchMock = fetchSitioOficialFichas as jest.Mock;
const setMock = setSitioOficialPublicacion as jest.Mock;

const rows = [
  { id: "t1", nombre: "Express Uno", categoria: "4ta", estado: "activo", created_at: "2026-12-01T00:00:00Z" },
  { id: "t2", nombre: "Express Dos", categoria: null, estado: "finalizado", created_at: null },
];

beforeEach(() => {
  fetchMock.mockReset();
  setMock.mockReset();
});

test("sin bandera explícita toda ficha queda oculta", () => {
  expect(mapSitioOficialRows(rows).every((f) => !f.publicado)).toBe(true);
  expect(
    mapSitioOficialRows([{ ...rows[0], publicar_sitio_oficial: null }])[0].publicado
  ).toBe(false);
});

test("muestra todas las fichas apagadas y publica solo la elegida", async () => {
  fetchMock.mockResolvedValue({ fichas: mapSitioOficialRows(rows), migracionPendiente: false });
  setMock.mockResolvedValue(true);
  render(<SitioOficialPanel />);
  const switches = await screen.findAllByRole("switch");
  expect(switches).toHaveLength(2);
  switches.forEach((s) => expect(s.getAttribute("aria-checked")).toBe("false"));
  expect(screen.getByText("0 de 2 publicados")).toBeTruthy();

  fireEvent.click(switches[0]);
  await waitFor(() => expect(switches[0].getAttribute("aria-checked")).toBe("true"));
  expect(setMock).toHaveBeenCalledWith("t1", true);
  expect(switches[1].getAttribute("aria-checked")).toBe("false");
});

test("con la migración pendiente los selectores quedan bloqueados", async () => {
  fetchMock.mockResolvedValue({ fichas: mapSitioOficialRows(rows), migracionPendiente: true });
  render(<SitioOficialPanel />);
  const switches = await screen.findAllByRole("switch");
  switches.forEach((s) => expect((s as HTMLButtonElement).disabled).toBe(true));
  expect(screen.getByRole("status").textContent).toContain("migración 0203");
});

test("si falla el guardado conserva el estado anterior", async () => {
  fetchMock.mockResolvedValue({ fichas: mapSitioOficialRows(rows), migracionPendiente: false });
  setMock.mockRejectedValue(new Error("forbidden"));
  render(<SitioOficialPanel />);
  const [first] = await screen.findAllByRole("switch");
  fireEvent.click(first);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(first.getAttribute("aria-checked")).toBe("false");
});
