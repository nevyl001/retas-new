import { loadRivieraCamCatalog, resolvePlayableVideoUrl } from "./catalog";

describe("rivieracam catalog", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("fuera de development no entrega el catálogo demo", async () => {
    expect(process.env.NODE_ENV).not.toBe("development");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, clubs: [], associationGap: null }),
    }) as unknown as typeof fetch;

    await expect(loadRivieraCamCatalog()).resolves.toEqual({
      status: "empty",
      clubs: [],
      associationGap: null,
    });
  });

  it("distingue error de carga del catálogo vacío", async () => {
    expect(process.env.NODE_ENV).not.toBe("development");
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, error: "service_unavailable" }),
    }) as unknown as typeof fetch;

    await expect(loadRivieraCamCatalog()).resolves.toEqual({
      status: "error",
      clubs: [],
      message: "No se pudo cargar el catálogo de clubes.",
    });
  });

  it("solo acepta videoUrl no vacío como reproducible", () => {
    expect(
      resolvePlayableVideoUrl({ startMin: 0, endMin: 1, kind: "recorded" })
    ).toBeNull();
    expect(
      resolvePlayableVideoUrl({
        startMin: 0,
        endMin: 1,
        kind: "recorded",
        videoUrl: "   ",
      })
    ).toBeNull();
    expect(
      resolvePlayableVideoUrl({
        startMin: 0,
        endMin: 1,
        kind: "recorded",
        videoUrl: "https://example.com/clip.mp4",
      })
    ).toBe("https://example.com/clip.mp4");
  });
});
