import { request } from "./client";

jest.mock("../../lib/supabaseClient", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "test" } } }) } },
}));

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test.each([
  [401, "unauthorized", "sesión de administrador venció"],
  [403, "forbidden", "Sin permiso"],
  [409, "duplicate_reference", "ya tiene un registro"],
  [409, "stale", "Actualiza la ficha"],
  [409, "inactive", "tarjeta activa"],
  [400, "date", "vencimiento válido"],
  [503, "manual_missing", "Falta habilitar"],
  [503, "manual_unconfirmed", "Revisa el historial"],
] as const)("pago manual muestra el motivo de %s · %s", async (status, error, expected) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status, json: async () => ({ error }) });
  await expect(request({ admin: true, action: "memberships", operation: "confirmManual" }))
    .rejects.toThrow(expected);
});
