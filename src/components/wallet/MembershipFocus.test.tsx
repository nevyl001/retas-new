import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MembershipFocus } from "./MembershipAdmin";
import { request } from "./client";

jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));
const api = request as jest.MockedFunction<typeof request>;

const s = { plan: "BLACK", used: 0, remaining: 30, price: 99, today: "2026-12-21", paidEnd: "2027-01-21T00:00:00Z" };
const dashboard = {
  payments: false,
  rows: [
    { name: "Otro", rid: "RIV-00000210", category: "open", active: true, s: { ...s, plan: "ID" }, status: "active" },
    { name: "Nevyl", rid: "RIV-00000021", category: "open", active: true, s, status: "active" },
  ],
};

test("se enfoca en el Riviera ID exacto y usa el downgrade auditado existente", async () => {
  if (!globalThis.crypto?.randomUUID)
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { ...globalThis.crypto, randomUUID: () => "00000000-0000-4000-8000-000000000009" },
    });
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
  const changed = jest.fn();
  api.mockResolvedValue(dashboard as never);
  render(<MembershipFocus rid="RIV-00000021" onChanged={changed} />);
  expect(await screen.findByText("Nevyl")).toBeInTheDocument();
  expect(screen.queryByText("Otro")).toBeNull();
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ admin: true, action: "memberships", operation: "dashboard", input: { search: "RIV-00000021", offset: 0 } })
  );
  fireEvent.click(screen.getByRole("button", { name: "Revocar BLACK y volver a ESSENTIAL" }));
  await waitFor(() => expect(changed).toHaveBeenCalled());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("RIV-00000021"));
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      operation: "downgrade",
      input: expect.objectContaining({ rid: "RIV-00000021", request: expect.any(String) }),
    })
  );
  confirm.mockRestore();
});

test("sin identidad oficial muestra aviso en lugar de acciones", async () => {
  api.mockResolvedValue({ payments: false, rows: [] } as never);
  render(<MembershipFocus rid="RIV-00000099" />);
  expect(await screen.findByText(/aún no tiene identidad oficial/)).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});
