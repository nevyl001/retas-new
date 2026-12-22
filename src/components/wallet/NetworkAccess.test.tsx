import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ClubNetwork, { AccountNetwork } from "./Network";
import { request } from "./client";
jest.mock("./client", () => ({
  request: jest.fn(),
  walletError: () => "Error de guardado",
}));
jest.mock("./networkSync", () => ({ watchActivity: jest.fn() }));
jest.mock("./GeoCheckin", () => ({ VenueSettings: () => null }));
const api = request as jest.Mock;
const dashboard = (enabled: boolean) => ({
  allowed: true,
  settings: { enabled: true },
  clubs: [{ id: "one", enabled }],
  venues: { one: { gps: true, qr: true, lat: 1 } },
});
afterEach(() => {
  jest.restoreAllMocks();
  api.mockReset();
});
test("Guardar una sede no concede acceso. La cuenta madre puede darlo y retirarlo", async () => {
  const confirm = jest
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
  api
    .mockResolvedValueOnce(dashboard(false))
    .mockResolvedValueOnce(dashboard(true))
    .mockResolvedValueOnce(dashboard(false));
  render(<AccountNetwork id="one" name="Club" />);
  const input = await screen.findByRole("checkbox", {
    name: /Habilitar Riviera Network/,
  });
  expect((input as HTMLInputElement).checked).toBe(false);
  fireEvent.click(input);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(input);
  await screen.findByText(/Guardado · Acceso habilitado/);
  expect((input as HTMLInputElement).checked).toBe(true);
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "grant", club: "one", enabled: true }),
  );
  fireEvent.click(input);
  await waitFor(() => expect((input as HTMLInputElement).checked).toBe(false));
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: "grant",
      club: "one",
      enabled: false,
    }),
  );
});
test("El club autorizado entra al escáner sin controles de afiliación", async () => {
  api.mockResolvedValue({ name: "Club", minutes: 60, qr: true });
  render(<ClubNetwork standalone />);
  expect(
    await screen.findByRole("button", { name: "Escanear QR" }),
  ).not.toBeNull();
  expect(screen.queryByText(/Habilitar Riviera Network/)).toBeNull();
});
