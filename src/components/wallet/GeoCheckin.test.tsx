import React from "react";
import "@testing-library/jest-dom";
import { render, fireEvent, screen } from "@testing-library/react";
import { GeoCheckin, VenueSettings } from "./GeoCheckin";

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
  [1, /Activa tu ubicación/],
  [2, /QR temporal/],
  [3, /QR temporal/],
] as const)(
  "diagnóstico GPS %s conserva la opción QR",
  async (code, message) => {
    gps.mockImplementation((_, fail) => fail({ code }));
    start();
    await screen.findAllByText(message);
    expect(screen.getByRole("status")).not.toHaveTextContent(/timeout|position_unavailable/);
    expect(post).not.toHaveBeenCalled();
  },
);
test("precisión insuficiente no envía coordenadas", async () => {
  position(108);
  start();
  expect(await screen.findByText(/QR temporal/)).not.toHaveTextContent("108 m");
  expect(post).not.toHaveBeenCalled();
});
test("oculta diagnósticos al jugador al rechazar sin registrar", async () => {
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
  expect(await screen.findByText(/QR temporal/)).not.toHaveTextContent(/Distancia|Radio|Sede A/);
  expect(screen.queryByText("Confirmar visita")).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});
test("permite elegir sede antes de confirmar y espera al jugador", async () => {
  position(8);
  post.mockResolvedValue({
    ok: true,
    headers: new Headers(),
    json: async () => ({
      clubs: [
        { id: "2", name: "Sede C", proof: "second" },
        { id: "1", name: "Sede B", distance: 45, radius: 100, proof: "mock" },
      ],
    }),
  });
  start();
  expect(await screen.findByText("Sede B")).toBeInTheDocument();
  expect(screen.getByRole("status")).not.toHaveTextContent(
    "Distancia:",
  );
  expect(screen.getByText("Confirmar visita")).toBeEnabled();
  expect(post).toHaveBeenCalledTimes(1);
});

test("enfriamiento muestra hora exacta de habilitación y acceso discreto a otros clubes de la red", async () => {
  position(8);
  post.mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({
      error: "duplicate",
      nextAt: "2030-02-02T21:39:00.000Z",
      serverAt: "2030-02-01T21:39:00.000Z",
      zone: "America/Mexico_City",
      scope: "club",
    }),
  });
  start();
  expect(
    await screen.findByText("Visita registrada en este club"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Habilitado mañana a las 3:39\s?p\.?\s?m\.?/),
  ).toBeInTheDocument();
  const clubsLink = screen.getByRole("link", {
    name: /Ver otros clubes de la red/,
  });
  expect(clubsLink).toHaveAttribute("href", "https://www.rivieraopen.com");
  expect(clubsLink).toHaveAttribute("target", "_blank");
});

test("un cupo agotado no invita a registrar otra visita por QR", async () => {
  position(8);
  post.mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({ error: "quota" }),
  });
  start();
  expect(await screen.findByText(/No tienes visitas/)).toBeInTheDocument();
  expect(screen.getByRole("status")).not.toHaveTextContent("QR temporal");
});
test("una sola sede registra con la mejor lectura y refresca una vez", async () => {
  const refresh = jest.fn();
  position(9);
  gps.mockImplementationOnce((ok) =>
    ok({
      coords: { latitude: 19, longitude: -99, accuracy: 79 },
      timestamp: Date.now(),
    }),
  );
  const response = (data: unknown) => ({
    ok: true,
    headers: new Headers(),
    json: async () => data,
  });
  post
    .mockResolvedValueOnce(
      response({
        clubs: [{ id: "1", name: "Sede A", proof: "p" }],
        visit: "test",
      }),
    )
    .mockResolvedValueOnce(response({ name: "Sede A", remaining: 0 }));
  render(<GeoCheckin rid="RIV-00000001" remaining={1} refresh={refresh} />);
  fireEvent.click(screen.getByText("Realizar check-in"));
  await screen.findByText(/Check-in realizado/);
  expect(gps).toHaveBeenCalledTimes(2);
  expect(JSON.parse(post.mock.calls[1][1].body).fix.accuracy).toBe(9);
  expect(refresh).toHaveBeenCalledTimes(1);
});
test("la cuenta madre diagnostica el perímetro sin visitas ni cambios", async () => {
  position(7);
  const save = jest.fn();
  render(
    <VenueSettings
      name="Sede"
      save={save}
      value={{
        name: "Sede",
        address: "",
        lat: 19,
        lng: -99,
        radius: 100,
        qr: true,
        gps: true,
        max_accuracy: 80,
        min_minutes: 90,
      }}
    />,
  );
  fireEvent.click(screen.getByText(/Comprobar perímetro/));
  expect(await screen.findByText(/Distancia: 0.0 m/)).toHaveTextContent(
    "Máximo: 80 m",
  );
  expect(save).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

test("la solicitud GPS no se presenta como visita confirmada", async () => {
  position(7);
  post.mockResolvedValueOnce({ok:true,headers:new Headers(),json:async()=>({clubs:[{name:"Norte",id:"x",proof:"p"}],visit:"a"})})
    .mockResolvedValueOnce({ok:true,headers:new Headers(),json:async()=>({pending:true,remaining:10,name:"Norte"})});
  start();
  expect(await screen.findByText("Solicitud enviada")).toBeVisible();
  expect(screen.queryByText("Check-in realizado")).toBeNull();
  expect(screen.getByText(/30 minutos/)).toBeVisible();
});
