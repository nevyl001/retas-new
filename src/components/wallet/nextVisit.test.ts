import { nextVisit } from "./client";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));

test("anuncia el siguiente check-in en la zona horaria del club", () => {
  const serverAt = "2030-02-01T18:00:00.000Z";
  expect(nextVisit({ nextAt: "2030-02-01T19:30:00.000Z", serverAt, zone: "America/Mexico_City", scope: "club" }))
    .toMatch(/^Ya registraste una visita en este club\. Disponible nuevamente hoy a las 1:30\s?p\.?\s?m\.?/);
  expect(nextVisit({ nextAt: "2030-02-02T18:00:00.000Z", serverAt, zone: "America/Cancun", scope: "club" }, true))
    .toMatch(/^El jugador ya registró una visita en este club\. Disponible nuevamente mañana a las 1:00\s?p\.?\s?m\.?.*otro club/);
  expect(nextVisit({ nextAt: "2030-02-01T18:01:00.000Z", serverAt, scope: "network" }))
    .toMatch(/^Acabas de registrar una visita en otro club\. Disponible nuevamente hoy/);
  expect(nextVisit(null)).toBe("Ya registraste una visita en este club. Espera el intervalo indicado por recepción.");
  expect(nextVisit({}, true)).toBe("Ya hay una visita dentro del intervalo permitido.");
});

test("el corte diario se indica a las 00:01 del centro de México", () => {
  expect(nextVisit({ serverAt: "2026-12-24T21:39:00Z", nextAt: "2026-12-25T06:01:00Z", scope: "club" }))
    .toContain("mañana a las 00:01");
});
