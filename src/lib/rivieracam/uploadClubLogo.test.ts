import {
  RIVIERACAM_LOGO_MAX_BYTES,
  rivieracamLogoStoragePath,
  validateRivieraCamLogoFile,
} from "./uploadClubLogo";

describe("uploadClubLogo validation", () => {
  it("acepta PNG/WebP/JPG dentro de 5 MB", () => {
    expect(() =>
      validateRivieraCamLogoFile(
        new File([new Uint8Array(12)], "logo.png", { type: "image/png" })
      )
    ).not.toThrow();
    expect(() =>
      validateRivieraCamLogoFile(
        new File([new Uint8Array(12)], "logo.webp", { type: "image/webp" })
      )
    ).not.toThrow();
    expect(() =>
      validateRivieraCamLogoFile(
        new File([new Uint8Array(12)], "logo.jpg", { type: "image/jpeg" })
      )
    ).not.toThrow();
  });

  it("rechaza formatos no admitidos y archivos > 5 MB", () => {
    expect(() =>
      validateRivieraCamLogoFile(
        new File([new Uint8Array(12)], "logo.gif", { type: "image/gif" })
      )
    ).toThrow(/PNG, WebP o JPG/i);
    expect(() =>
      validateRivieraCamLogoFile(
        new File([new Uint8Array(RIVIERACAM_LOGO_MAX_BYTES + 1)], "big.png", {
          type: "image/png",
        })
      )
    ).toThrow(/5 MB/i);
  });

  it("ancla el path al club_id estable", () => {
    expect(rivieracamLogoStoragePath("club-padelito", "png")).toBe(
      "club-padelito/logo.png"
    );
  });
});
