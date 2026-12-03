import { supabase } from "../supabaseClient";
import {
  OrganizadorTipoConflictError,
  setOrganizadorAccountType,
} from "./setOrganizadorAccountType";

jest.mock("../supabaseClient", () => ({
  supabase: {
    rpc: jest.fn(),
  },
}));

describe("setOrganizadorAccountType", () => {
  beforeEach(() => {
    (supabase.rpc as jest.Mock).mockReset();
  });

  it("guarda el tipo vía RPC con expected_updated_at", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: {
        ok: true,
        status: "updated",
        user_id: "u1",
        organizador_tipo: "circuito",
        updated_at: "2026-12-03T18:00:00Z",
      },
      error: null,
    });

    const result = await setOrganizadorAccountType({
      userId: "u1",
      tipo: "circuito",
      expectedUpdatedAt: "2026-12-03T17:00:00Z",
    });

    expect(supabase.rpc).toHaveBeenCalledWith("admin_set_organizador_tipo", {
      p_user_id: "u1",
      p_tipo: "circuito",
      p_expected_updated_at: "2026-12-03T17:00:00Z",
    });
    expect(result.organizadorTipo).toBe("circuito");
    expect(result.status).toBe("updated");
  });

  it("envía sin_clasificar cuando el tipo es null", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: {
        ok: true,
        status: "updated",
        user_id: "u1",
        organizador_tipo: null,
        updated_at: "2026-12-03T18:00:00Z",
      },
      error: null,
    });

    await setOrganizadorAccountType({
      userId: "u1",
      tipo: null,
      expectedUpdatedAt: null,
    });

    expect(supabase.rpc).toHaveBeenCalledWith(
      "admin_set_organizador_tipo",
      expect.objectContaining({ p_tipo: "sin_clasificar" })
    );
  });

  it("traduce conflicto de concurrencia al valor vigente", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: {
        ok: false,
        error: "conflict",
        organizador_tipo: "club",
        updated_at: "2026-12-03T18:05:00Z",
      },
      error: null,
    });

    await expect(
      setOrganizadorAccountType({
        userId: "u1",
        tipo: "circuito",
        expectedUpdatedAt: "2026-12-03T17:00:00Z",
      })
    ).rejects.toBeInstanceOf(OrganizadorTipoConflictError);
  });

  it("rechaza escritura sin permisos con mensaje claro", async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: null,
      error: { message: "no_autorizado" },
    });

    await expect(
      setOrganizadorAccountType({ userId: "u1", tipo: "club" })
    ).rejects.toThrow(/administrador maestro/i);
  });
});
