import { supabase } from "../lib/supabaseClient";
import {
  fetchCourtCheckPartidosForTorneo,
  fetchTorneoExpressBundle,
  partidosOrdenColumnIsAvailable,
} from "./torneoExpressService";

jest.mock("../lib/supabaseClient", () => ({
  supabase: { from: jest.fn() },
  supabasePublicRead: {},
}));

function mockPartidos(groupCount = 1) {
  const groups = Array.from({ length: groupCount }, (_, i) => ({ id: "g" + i, torneo_id: "t" }));
  const range = jest.fn().mockResolvedValue({ data: [], error: null });
  const select = jest.fn().mockReturnThis();
  const order = jest.fn().mockReturnThis();
  const inGroups = jest.fn().mockReturnThis();
  (supabase.from as jest.Mock).mockImplementation((table: string) => {
    if (table === "torneo_express_partidos") return { select, in: inGroups, order, range };
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      maybeSingle: async () => ({ data: { id: "t" }, error: null }),
      data: table === "torneo_express_grupos" ? groups : [],
      error: null,
    };
  });
  return { range, select, order, inGroups };
}

test("el bundle conserva participantes y sets al completar todas las páginas con orden estable", async () => {
  const { range, select, order } = mockPartidos();
  const rows = Array.from({ length: 201 }, (_, i) => ({
    id: "p" + i, grupo_id: "g0", pareja_local_id: "a", pareja_visitante_id: "b" + i,
    orden: i + 1, created_at: "2026-12-01", participantes: { local: {}, visitante: {} },
    sets_resultado: [{ local: 6, visitante: 4 }], estado: "jugado",
  }));
  range.mockResolvedValueOnce({ data: rows.slice(0, 200) }).mockResolvedValueOnce({ data: rows.slice(200) });
  const bundle = await fetchTorneoExpressBundle("t");
  expect(bundle?.partidosPorGrupo.g0).toEqual(rows);
  expect(range.mock.calls).toEqual([[0, 199], [200, 399]]);
  expect(order.mock.calls.map(([field]) => field)).toEqual(["orden", "id", "orden", "id"]);
  expect(select.mock.calls[0][0].split(",")).toEqual(expect.arrayContaining(["participantes", "sets_resultado"]));
});

test("la consulta de ocupación omite ambos JSON y limita los grupos por petición", async () => {
  const { select, inGroups } = mockPartidos(81);
  await fetchCourtCheckPartidosForTorneo("t");
  expect(inGroups.mock.calls.map(([, ids]) => ids.length)).toEqual([80, 1]);
  for (const [fields] of select.mock.calls) {
    expect(fields).not.toMatch(/\*|participantes|sets_resultado/);
    expect(fields.split(",")).toEqual(expect.arrayContaining(["cancha", "programado_en", "grupo_id", "estado"]));
  }
});

test("sin orden se pagina por created_at e id, sin comodín y sin perder campos de horario", async () => {
  const { range, select, order } = mockPartidos();
  range.mockResolvedValueOnce({ error: { code: "42703", message: "column torneo_express_partidos.orden does not exist" } });
  await fetchTorneoExpressBundle("t");
  expect(partidosOrdenColumnIsAvailable()).toBe(false);
  expect(order.mock.calls.map(([field]) => field)).toEqual(["orden", "id", "created_at", "id"]);
  expect(select.mock.calls[1][0]).not.toMatch(/\*|orden/);
  expect(select.mock.calls[1][0]).toContain("programado_en");
});

test("un error de permisos no provoca reintentos ni resultados parciales", async () => {
  const { range } = mockPartidos();
  range.mockResolvedValueOnce({ error: { code: "42501", message: "permission denied" } });
  await expect(fetchTorneoExpressBundle("t")).rejects.toThrow(/permission denied/);
  expect(range).toHaveBeenCalledTimes(1);
});
