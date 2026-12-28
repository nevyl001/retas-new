import { readPages, idBatches, poolColumns } from "./readPages";
import { supabase } from "../supabaseClient";
import { fetchLegacyPlayersPool } from "../database";
import { listOfficialSiteJugadoresRanking, listRivieraJugadoresPrivate } from "../rivieraJugadores/rivieraJugadoresService";
import { fetchTorneosExpressByOrganizador } from "../../services/torneoExpressService";

jest.mock("../supabaseClient", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "club-a" } } } }) },
    from: jest.fn(), rpc: jest.fn(),
  },
}));

function mockTable(data: unknown[] = [], method: "rpc" | "from" = "from") {
  const query = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(), range: jest.fn().mockResolvedValue({ data }),
  };
  (supabase[method] as jest.Mock).mockReturnValueOnce(query);
  return query;
}

beforeEach(() => jest.clearAllMocks());

it("uses inclusive, disjoint ranges, including the last page, and bounded unique ID sets", async () => {
  const load = jest.fn(async (from: number, to: number) => ({
    data: [1, 2, 3, 4].slice(from, to + 1), error: null,
  }));
  expect(await readPages(load, 2)).toEqual([1, 2, 3, 4]);
  expect(load.mock.calls).toEqual([[0, 1], [2, 3], [4, 5]]);
  const ids = Array.from({ length: 81 }, (_, i) => String(i));
  expect(idBatches([...ids, ids[0]]).map(b => b.length)).toEqual([80, 1]);
});

it("does not retry a failed pool page as a full players query", async () => {
  const query = mockTable();
  (supabase.from as jest.Mock).mockReturnValueOnce(query);
  query.range.mockResolvedValueOnce({ data: Array(200).fill({ id: "sample" }) })
    .mockResolvedValueOnce({ error: { code: "57014" } });
  await expect(fetchLegacyPlayersPool()).rejects.toMatchObject({ code: "57014" });
  expect(query.range.mock.calls).toEqual([[0, 199], [200, 399]]);
  expect(query.select).toHaveBeenCalledWith(poolColumns);
  expect(supabase.from).toHaveBeenCalledTimes(2);
});

it("never falls through from permission errors to the public compatibility view", async () => {
  (supabase.rpc as jest.Mock).mockResolvedValueOnce({ error: { code: "42501" } });
  await expect(listOfficialSiteJugadoresRanking("club-a", "open")).rejects.toMatchObject({ code: "42501" });
  expect(supabase.from).not.toHaveBeenCalled();
});

it("keeps club and bracket filters on a missing RPC and does not retry a failed view", async () => {
  (supabase.rpc as jest.Mock).mockResolvedValueOnce({ error: { code: "PGRST202" } });
  const view = mockTable();
  view.range.mockResolvedValueOnce({ error: { code: "57014" } });
  await expect(listOfficialSiteJugadoresRanking("club-a", "open", "F")).rejects.toMatchObject({ code: "57014" });
  expect(view.eq.mock.calls).toEqual([["categoria", "open"], ["organizador_id", "club-a"], ["genero", "F"]]);
  expect(view.select.mock.calls[0][0]).not.toContain("*");
  expect(view.range).toHaveBeenCalledTimes(1);
});

it("scopes standalone tournaments and counts groups once and pairs only for those groups", async () => {
  const tournaments = mockTable([{ id: "t" }, { id: "excluded", evento_id: "e" }]);
  const groups = mockTable([{ torneo_id: "t", id: "g" }]);
  const pairs = mockTable([{ grupo_id: "g" }, { grupo_id: "g" }]);
  expect(await fetchTorneosExpressByOrganizador()).toMatchObject([{ id: "t", grupoCount: 1, parejaCount: 2 }]);
  expect(tournaments.eq).toHaveBeenCalledWith("organizador_id", "club-a");
  expect(tournaments.is).toHaveBeenCalledWith("evento_id", null);
  expect(groups.in).toHaveBeenCalledWith("torneo_id", ["t"]);
  expect(pairs.in).toHaveBeenCalledWith("grupo_id", ["g"]);
  expect(supabase.from).toHaveBeenCalledTimes(3);
});

it("does not retry a timeout as an unfiltered tournament list", async () => {
  const table = mockTable();
  table.range.mockResolvedValueOnce({ error: { code: "57014" } });
  await expect(fetchTorneosExpressByOrganizador()).rejects.toMatchObject({ code: "57014" });
  expect(supabase.from).toHaveBeenCalledTimes(1);
});

it("projects registry pages through the owner-checked RPC and never retries with the full registry", async () => {
  const table = mockTable([], "rpc");
  table.range.mockResolvedValueOnce({ error: { code: "57014" } });
  await expect(listRivieraJugadoresPrivate("club-a", { legacyPool: true, skipCareerEnrich: true }))
    .rejects.toMatchObject({ code: "57014" });
  expect(supabase.rpc).toHaveBeenCalledWith("riviera_jugadores_privados_listar",
    expect.objectContaining({ p_organizador_id: "club-a" }));
  expect(table.select.mock.calls[0][0]).not.toMatch(/\*|stats|telefono|whatsapp|fecha_nacimiento/);
  expect(table.range).toHaveBeenCalledWith(0, 199);
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
  expect(supabase.from).not.toHaveBeenCalled();
});
