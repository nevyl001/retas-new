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

beforeEach(() => {
  api.mockReset();
  if (!globalThis.crypto?.randomUUID)
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { ...globalThis.crypto, randomUUID: () => "00000000-0000-4000-8000-000000000009" },
    });
});

test("se enfoca en el Riviera ID exacto y usa el downgrade auditado existente", async () => {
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

describe("pago manual del maestro", () => {
  const player = { ...dashboard.rows[1], s: { ...s, plan: "ID", paidEnd: null, pending: null } };
  const initial = { ...dashboard, manualPayments: true, rows: [player] };
  const click = () => fireEvent.click(screen.getByRole("button", { name: /Activar BLACK por pago/ }));
  beforeEach(() => { jest.spyOn(window, "confirm").mockReturnValue(true); });
  afterEach(() => jest.restoreAllMocks());

  test("explica los bloqueos y registra una vigencia distinta de la cortesía", async () => {
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ...dashboard, manualPayments: true });
    render(<MembershipFocus rid={player.rid} />);
    const end = await screen.findByLabelText(/Último día pagado/);
    click();
    expect(screen.getByRole("status")).toHaveTextContent(/Elige un vencimiento/);
    fireEvent.change(end, { target: { value: "2027-01-20" } });
    const reference = screen.getByLabelText(/Referencia verificada/);
    fireEvent.change(reference, { target: { value: "bad!" } });
    click();
    expect(screen.getByRole("status")).toHaveTextContent(/Referencia inválida/);
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.change(reference, { target: { value: "  folio-001 " } });
    click();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("2027-01-20"));
    expect(api).toHaveBeenCalledWith(expect.objectContaining({
      admin: true, operation: "confirmManual",
      input: expect.objectContaining({ rid: player.rid, verified: true, reference: "FOLIO-001",
        end: "2027-01-20", previous: null, mxn: 99 }),
    }));
    expect(await screen.findByText(/Pago registrado/)).toBeInTheDocument();
    expect(await screen.findByRole("button", {name: /Renovar BLACK por pago/})).toBeEnabled();
  });

  test("acepta nota auditada sin referencia y reutiliza la solicitud si falla la red", async () => {
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(initial);
    render(<MembershipFocus rid={player.rid} />);
    fireEvent.change(await screen.findByLabelText(/Último día pagado/), { target: { value: "2027-01-31" } });
    click();
    expect(screen.getByRole("status")).toHaveTextContent(/nota de comprobación/);
    fireEvent.change(screen.getByLabelText(/Nota de comprobación/), { target: { value: "Verificado en caja" } });
    click();
    expect(await screen.findByText(/No se pudo confirmar/)).toBeVisible();
    click();
    await screen.findByText(/Pago registrado/);
    expect(api.mock.calls[1][0]).toEqual(api.mock.calls[2][0]);
    expect(api.mock.calls[1][0].input).toMatchObject({ note: "Verificado en caja", reference: "" });
  });
});
