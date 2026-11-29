import { syncLigaJornada } from "./liga";

const mockGetLigaById = jest.fn();
const mockRpc = jest.fn();

jest.mock("../../../services/ligaService", () => ({
  getLigaById: (...args: unknown[]) => mockGetLigaById(...args),
}));

jest.mock("../../supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

describe("syncLigaJornada (flex_league)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("delegates completed Flex League jornadas to sync_flex_jornada_career_participaciones", async () => {
    mockGetLigaById.mockResolvedValue({
      id: "liga-flex-1",
      organizador_id: "org-padelito",
      modalidad: "flex_league",
      jornadas: [
        { id: "jornada-flex-1", numero: 1, estado: "completed" },
      ],
      jugadores: [],
      equipos: [],
    });
    mockRpc.mockResolvedValue({ data: { ok: true, inserted: 12 }, error: null });

    const out = await syncLigaJornada("liga-flex-1", 1, "org-padelito");

    expect(mockRpc).toHaveBeenCalledWith(
      "sync_flex_jornada_career_participaciones",
      { p_jornada_id: "jornada-flex-1" }
    );
    expect(out.syncFailures).toEqual([]);
  });

  it("does not sync unplayed or upcoming Flex League jornadas", async () => {
    mockGetLigaById.mockResolvedValue({
      id: "liga-flex-1",
      organizador_id: "org-padelito",
      modalidad: "flex_league",
      jornadas: [
        { id: "jornada-flex-2", numero: 2, estado: "upcoming" },
      ],
      jugadores: [],
      equipos: [],
    });

    const out = await syncLigaJornada("liga-flex-1", 2, "org-padelito");

    expect(mockRpc).not.toHaveBeenCalled();
    expect(out.syncFailures).toEqual([]);
  });
});
