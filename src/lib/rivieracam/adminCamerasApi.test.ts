import { resolvePlayableVideoUrl } from "./catalog";

describe("rivieracam admin/player playback helpers", () => {
  it("no ofrece Ver grabación sin videoUrl", () => {
    expect(
      resolvePlayableVideoUrl({
        startMin: 0,
        endMin: 1,
        kind: "recorded",
      })
    ).toBeNull();
  });

  it("acepta solo URL no vacía", () => {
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
