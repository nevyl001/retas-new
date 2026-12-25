import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ClubNetwork from "./Network";
import { request } from "./client";

jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));
jest.mock("./networkSync", () => ({ watchActivity: () => () => {} }));
const api = request as jest.MockedFunction<typeof request>;

const club = { name: "Club Norte", minutes: 60 };

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (body) => {
    if (body.operation === "club") return club as never;
    throw new Error("unexpected");
  });
});

test("pantalla dedicada: el escáner QR está abierto y listo para el check-in", async () => {
  render(<ClubNetwork standalone />);
  expect(await screen.findByRole("heading",{name:"Club Norte"})).toBeVisible();
  expect(screen.getByText(/Recepción habilitada · Una visita diaria por club · Desde las 00:01 del centro de México/)).toBeVisible();
  expect(screen.getByText("QR Check-in")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Escanear QR" })).toBeVisible();
  expect(screen.getByLabelText("Contenido verificable del QR")).not.toBeVisible();
  fireEvent.click(screen.getByText("Ingresar código manualmente"));
  expect(screen.getByLabelText("Contenido verificable del QR")).toBeVisible();
});

test("un refresco fallido no borra el club ni reinicia el escaneo en curso", async () => {
  render(<ClubNetwork standalone />);
  const input = await screen.findByLabelText("Contenido verificable del QR");
  fireEvent.change(input, { target: { value: "RO2.parcial" } });
  api.mockRejectedValueOnce(new Error("red"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(screen.getByText(/Club Norte/)).toBeInTheDocument();
  expect(screen.getByLabelText("Contenido verificable del QR")).toHaveValue("RO2.parcial");
  expect(screen.queryByText(/Inicia sesión con una cuenta de club/)).toBeNull();
});

test("sin permisos de club en la primera carga pide iniciar sesión", async () => {
  api.mockRejectedValue(new Error("403"));
  render(<ClubNetwork standalone />);
  expect(await screen.findByText(/Inicia sesión con una cuenta de club autorizada/)).toBeInTheDocument();
});

test("recepción valida una solicitud sin enviar la identidad del club", async () => {
  const { ArrivalDesk } = await import("./ArrivalDesk");
  const refresh = jest.fn();
  api.mockResolvedValueOnce({id:"a"});
  render(<ArrivalDesk rows={[{name:"Prueba",id:"a",riviera_id:"RIV-00000001",expires:"2026-12-24T18:30:00Z"}]}
    serverAt="2026-12-24T18:05:00Z" refresh={refresh}/>);
  expect(screen.getByText(/Quedan 25:00/)).toBeVisible();
  fireEvent.click(screen.getByText("Validar check-in"));
  expect(await screen.findByText("Check-in validado.")).toBeVisible();
  expect(api).toHaveBeenCalledWith({action:"network",operation:"approve",visit:"a"});
  expect(refresh).toHaveBeenCalledTimes(1);
});

test("recepción conserva la marca madre únicamente en el banner", async () => {
  api.mockResolvedValueOnce({ ...club, name: "Riviera Open" });
  render(<ClubNetwork standalone />);
  expect(await screen.findByText(/Recepción habilitada/)).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Riviera Open" })).toBeNull();
});
