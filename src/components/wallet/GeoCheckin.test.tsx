import React from "react";
import "@testing-library/jest-dom";
import { render, fireEvent, screen } from "@testing-library/react";
import { GeoCheckin } from "./GeoCheckin";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
const original = Object.getOwnPropertyDescriptor(navigator, "geolocation");
const originalFetch = global.fetch;
const gps = jest.fn();
const post = jest.fn();

beforeEach(() => {
  gps.mockReset();
  post.mockReset();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: gps },
  });
  global.fetch = post;
});
afterEach(() => {
  if (original) Object.defineProperty(navigator, "geolocation", original);
  else Reflect.deleteProperty(navigator, "geolocation");
  global.fetch = originalFetch;
});

function start() {
  render(<GeoCheckin rid="RIV-00000001" remaining={1} refresh={jest.fn()} />);
  fireEvent.click(screen.getByText("Realizar check-in"));
}
function position(accuracy: number) {
  gps.mockImplementation((ok) =>
    ok({
      coords: { latitude: 19, longitude: -99, accuracy },
      timestamp: Date.now(),
    }),
  );
}
test.each([
  [1, /Permiso de ubicación denegado/],
  [2, /position_unavailable/],
  [3, /timeout/],
] as const)(
  "diagnóstico GPS %s conserva la opción QR",
  async (code, message) => {
    gps.mockImplementation((_, fail) => fail({ code }));
    start();
    expect(await screen.findByText(message)).toHaveTextContent("QR temporal");
    expect(post).not.toHaveBeenCalled();
  },
);
test("precisión insuficiente no envía coordenadas", async () => {
  position(78);
  start();
  expect(await screen.findByText(/Precisión GPS: 78 m/)).toHaveTextContent(
    "50 m",
  );
  expect(post).not.toHaveBeenCalled();
});
test("muestra la sede, el margen y el límite al rechazar sin registrar", async () => {
  position(12);
  post.mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({
      error: "outside",
      nearest: {
        name: "Sede A",
        distance: 95,
        radius: 100,
        reason: "precision",
      },
    }),
  });
  start();
  expect(await screen.findByText(/Sede A/)).toHaveTextContent(
    "Distancia: 95 m · Radio: 100 m",
  );
  expect(screen.getByRole("status")).toHaveTextContent("Precisión GPS: 12 m");
  expect(screen.getByRole("status")).toHaveTextContent("QR temporal");
  expect(screen.queryByText("Confirmar visita")).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});
test("muestra las medidas antes de confirmar y espera al jugador", async () => {
  position(8);
  post.mockResolvedValue({
    ok: true,
    headers: new Headers(),
    json: async () => ({
      clubs: [
        { id: "1", name: "Sede B", distance: 45, radius: 100, proof: "mock" },
      ],
    }),
  });
  start();
  expect(await screen.findByText("Sede B")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Distancia: 45 m · Radio: 100 m",
  );
  expect(screen.getByText("Confirmar visita")).toBeEnabled();
  expect(post).toHaveBeenCalledTimes(1);
});

test("un cupo agotado no invita a registrar otra visita por QR", async () => {
  position(8);
  post.mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({ error: "quota" }),
  });
  start();
  expect(await screen.findByText(/Agotaste las visitas/)).toBeInTheDocument();
  expect(screen.getByRole("status")).not.toHaveTextContent("QR temporal");
});
