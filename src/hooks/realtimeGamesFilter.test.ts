import {
  GAMES_FILTER_CHUNK_SIZE,
  chunkIds,
  normalizeMatchIdsKey,
  prepareMatchIdChunks,
} from "./realtimeGamesFilter";

describe("realtimeGamesFilter", () => {
  it("normalizeMatchIdsKey deduplica, ordena y limpia vacíos", () => {
    expect(normalizeMatchIdsKey(undefined)).toBe("");
    expect(normalizeMatchIdsKey([])).toBe("");
    expect(normalizeMatchIdsKey(["", "  "])).toBe("");
    expect(normalizeMatchIdsKey(["b", "a", "b", " a "])).toBe("a,b");
  });

  it("chunkIds: 0, 1, 50, 51 y 120 IDs", () => {
    expect(chunkIds([], 50)).toEqual([]);
    expect(chunkIds(["a"], 50)).toEqual([["a"]]);

    const fifty = Array.from({ length: 50 }, (_, i) => `id-${String(i).padStart(3, "0")}`);
    expect(chunkIds(fifty, 50)).toHaveLength(1);
    expect(chunkIds(fifty, 50)[0]).toHaveLength(50);

    const fiftyOne = [...fifty, "id-050"];
    const c51 = chunkIds(fiftyOne, 50);
    expect(c51).toHaveLength(2);
    expect(c51[0]).toHaveLength(50);
    expect(c51[1]).toHaveLength(1);

    const oneTwenty = Array.from({ length: 120 }, (_, i) => `id-${String(i).padStart(3, "0")}`);
    const c120 = chunkIds(oneTwenty, 50);
    expect(c120).toHaveLength(3);
    expect(c120[0]).toHaveLength(50);
    expect(c120[1]).toHaveLength(50);
    expect(c120[2]).toHaveLength(20);
  });

  it("prepareMatchIdChunks no abre chunks con lista vacía y respeta tamaño por defecto", () => {
    expect(prepareMatchIdChunks([])).toEqual([]);
    expect(prepareMatchIdChunks(undefined)).toEqual([]);
    expect(GAMES_FILTER_CHUNK_SIZE).toBe(50);

    const ids = Array.from({ length: 51 }, (_, i) => `u${i}`);
    const chunks = prepareMatchIdChunks(ids);
    expect(chunks).toHaveLength(2);
    // clave ordenada: u0,u1,...u9,u10,... → sort lexicográfico
    expect(chunks[0].length + chunks[1].length).toBe(51);
  });
});
