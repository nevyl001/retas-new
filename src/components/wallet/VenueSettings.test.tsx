import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VenueSettings } from "./GeoCheckin";
import { request } from "./client";

jest.mock("./client", () => ({
  request: jest.fn(),
  walletError: (e: unknown) => (e instanceof Error ? e.message : "error"),
}));
jest.mock("./VenueMap", () => ({ __esModule: true, default: () => null }));
const mocked = request as jest.Mock;
const opaque =
  "https://www.google.com/maps?mstk=AUtExfBT0ASs9RmPhUolkNOBhdzSqqH7nlxf9MKHt2Jgqc";

function setup() {
  const save = jest.fn().mockResolvedValue(undefined);
  render(<VenueSettings name="Hack Pádel" save={save} />);
  return save;
}
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => mocked.mockReset());

test("enlace sin coordenadas: busca por dirección y rellena latitud y longitud", async () => {
  mocked.mockImplementation(async (body) => {
    if (body.operation === "mapPoint")
      throw new Error("Ese enlace de Google Maps no incluye coordenadas.");
    return {
      results: [
        { lat: 19.4912, lng: -99.1535, label: "Calle Clave 322", approximate: false },
      ],
    };
  });
  setup();
  await userEvent.type(field(/^Dirección/), "Calle Clave 322, Vallejo");
  await userEvent.click(field(/Enlace de Google Maps/));
  await userEvent.paste(opaque);
  await userEvent.click(screen.getByText("Localizar en el mapa"));
  await waitFor(() => expect(field(/Latitud/).value).toBe("19.4912000"));
  expect(field(/Longitud/).value).toBe("-99.1535000");
  expect(field(/Enlace de Google Maps/).value).toBe("");
  expect(screen.getByRole("status", { name: "" })).toBeTruthy();
  expect(field(/Radio en metros/).value).toBe("100");
});

test("varios resultados: pide elegir y no asigna coordenadas hasta hacerlo", async () => {
  mocked.mockResolvedValue({
    results: [
      { lat: 19.49, lng: -99.15, label: "Opción A", approximate: true },
      { lat: 19.5, lng: -99.2, label: "Opción B", approximate: true },
    ],
  });
  setup();
  await userEvent.type(field(/^Dirección/), "Calle Clave 322");
  await userEvent.click(screen.getByText("Localizar en el mapa"));
  expect(await screen.findByText("Opción B")).toBeTruthy();
  expect(field(/Latitud/).value).toBe("");
  await userEvent.click(screen.getByText("Opción B"));
  expect(field(/Latitud/).value).toBe("19.5000000");
});

test("sin resultados: muestra el motivo y no inventa coordenadas", async () => {
  mocked.mockRejectedValue(new Error("No encontramos esa dirección."));
  setup();
  await userEvent.type(field(/^Dirección/), "Calle Inexistente 99999");
  await userEvent.click(screen.getByText("Localizar en el mapa"));
  expect(await screen.findByText(/No encontramos esa dirección/)).toBeTruthy();
  expect(field(/Latitud/).value).toBe("");
  expect(field(/Longitud/).value).toBe("");
});

test("no guarda mientras haya un enlace sin localizar", async () => {
  const save = setup();
  await userEvent.click(field(/Enlace de Google Maps/));
  await userEvent.paste(opaque);
  await userEvent.click(screen.getByText("Guardar ubicación y métodos"));
  expect(await screen.findByText(/Localiza el enlace o bórralo/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});
