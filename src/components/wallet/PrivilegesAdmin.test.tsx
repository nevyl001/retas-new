import "@testing-library/jest-dom";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { PrivilegesAdmin } from "./PrivilegesAdmin";
import { request } from "./client";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));

const api = request as jest.Mock;

const emptyReport = {
  active: 0,
  expired: 0,
  people: 0,
  uses: 0,
  conversion: null,
  savings: null,
  history: [],
  items: [],
};

beforeEach(() => {
  api.mockReset();
});

test("abre el editor sin eventos disponibles sin fallar y muestra estado vacío claro", async () => {
  api
    .mockResolvedValueOnce({
      clubs: [{ id: "club-1", name: "Club 1" }],
      events: null,
    })
    .mockResolvedValueOnce(emptyReport);

  render(<PrivilegesAdmin />);
  fireEvent.click(
    screen.getByRole("button", { name: /Riviera Card Privileges/i }),
  );

  fireEvent.click(await screen.findByRole("button", { name: "Crear beneficio" }));

  const eventSelect = screen.getByLabelText("Evento") as HTMLSelectElement;
  expect(eventSelect).toBeDisabled();
  expect(screen.getByText("Sin eventos disponibles")).toBeInTheDocument();
  expect(
    screen.getByText(/No hay eventos disponibles en Torneos/i),
  ).toBeInTheDocument();
  expect(screen.getByText("Sin canjes confirmados.")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Categoría"), {
    target: { value: "Productos" },
  });
  expect(screen.queryByLabelText("Evento")).toBeNull();
});

test("muestra eventos disponibles al coincidir la categoría y confirma canjes", async () => {
  const confirmSpy = jest.spyOn(window, "confirm").mockReturnValue(true);
  api
    .mockResolvedValueOnce({
      clubs: [{ id: "club-1", name: "Club 1" }],
      events: [
        { id: "11111111-1111-1111-1111-111111111111", name: "Reta Nocturna", category: "Retas" },
      ],
    })
    .mockResolvedValueOnce(emptyReport)
    .mockResolvedValueOnce({ title: "Descuento Reta", final: 120 })
    .mockResolvedValueOnce({
      ...emptyReport,
      uses: 1,
      people: 1,
      savings: 30,
      history: [
        {
          title: "Descuento Reta",
          confirmed: "2026-12-21T12:00:00Z",
          discount: 30,
          final_mxn: 120,
        },
      ],
    });

  render(<PrivilegesAdmin />);
  fireEvent.click(
    screen.getByRole("button", { name: /Riviera Card Privileges/i }),
  );

  fireEvent.click(await screen.findByRole("button", { name: "Crear beneficio" }));
  fireEvent.change(screen.getByLabelText("Categoría"), {
    target: { value: "Retas" },
  });

  const eventSelect = screen.getByLabelText("Evento") as HTMLSelectElement;
  expect(eventSelect).toBeEnabled();
  expect(screen.getByText(/Reta Nocturna/)).toBeInTheDocument();
  expect(screen.queryByText(/No hay eventos disponibles/i)).toBeNull();

  fireEvent.change(screen.getByLabelText("Código de uso único"), {
    target: { value: "22222222-2222-2222-2222-222222222222" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar canje" }));

  expect(
    await screen.findByText(/Canje confirmado · Descuento Reta · \$120 MXN/),
  ).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith({
    action: "privileges",
    admin: true,
    operation: "redeem",
    input: {
      code: "22222222-2222-2222-2222-222222222222",
      verified: true,
    },
  });

  confirmSpy.mockRestore();
});
