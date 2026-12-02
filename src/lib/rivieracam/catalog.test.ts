import { loadRivieraCamCatalog, resolvePlayableVideoUrl } from "./catalog";

describe("rivieracam catalog", () => {
  it("fuera de development no entrega el catálogo demo", async () => {
    expect(process.env.NODE_ENV).not.toBe("development");
    await expect(loadRivieraCamCatalog()).resolves.toEqual([]);
  });

  it("solo acepta videoUrl no vacío como reproducible", () => {
    expect(resolvePlayableVideoUrl({ startMin: 0, endMin: 1, kind: "recorded" })).toBeNull();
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
