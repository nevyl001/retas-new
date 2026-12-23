import { supabase, supabasePublicRead } from "../supabaseClient";
import { fetchRivieraIdMapForJugadorIds } from "./rivieraIdDisplay";

jest.mock("../supabaseClient", () => ({
  supabase: { rpc: jest.fn() },
  supabasePublicRead: { rpc: jest.fn() },
}));

const read = (ids: string[]) => fetchRivieraIdMapForJugadorIds(ids, { publicRanking: true });
const rpc = supabasePublicRead.rpc as jest.Mock;
beforeEach(() => jest.resetAllMocks());

test("un lote público vacío de 100 jugadores no dispara lecturas individuales", async () => {
  rpc.mockResolvedValue({ data: [], error: null });
  const ids = Array.from({length: 100}, (_, i) => String(i));
  const results = await Promise.all([read(ids), read([...ids].reverse())]);
  expect(results.map(m => m.size)).toEqual([0, 0]);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(supabase.rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ data: [{ jugador_id: "1", riviera_id: "RIV-00000001" }] });
  expect((await read(ids)).get("1")).toBe("RIV-00000001");
  expect(rpc).toHaveBeenCalledTimes(2);
});
test("un fallo de cuota no se amplifica", async () => {
  const failure = { error: { code: "429" } };
  rpc.mockResolvedValue(failure);
  (supabase.rpc as jest.Mock).mockResolvedValue(failure);
  await read(["a", "b"]);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(supabase.rpc).toHaveBeenCalledTimes(1);
});
