import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { CardCoaching } from "./CardCoaching";
import { request } from "./client";

jest.mock("./client", () => ({ request: jest.fn() }));

test("sin vínculo permite verificar y ante denegación no expone detalles", async () => {
  const close = jest.fn();
  (request as jest.Mock).mockResolvedValueOnce({ records: [] })
    .mockRejectedValueOnce(new Error("detalle interno"));
  render(<CardCoaching rid="RIV-00000000" close={close} />);
  expect(await screen.findByText("Sin coach vinculado")).toBeTruthy();
  fireEvent.click(screen.getByText(/Ya acepté/));
  expect((await screen.findByRole("alert")).textContent).not.toContain("detalle interno");
  fireEvent.click(screen.getByText(/Volver/));
  expect(close).toHaveBeenCalledTimes(1);
});
