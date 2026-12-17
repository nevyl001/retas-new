import {
  bannerPositionYLabel,
  clampBannerPositionY,
  detectBannerFitFromSize,
  normalizeBannerFit,
  validateTorneoBannerFile,
} from "./bannerConfig";
import { extractBannerStoragePath } from "./uploadTorneoBanner";

describe("torneoExpress bannerConfig", () => {
  it("detecta cover para imágenes panorámicas y contain para cuadradas o verticales", () => {
    expect(detectBannerFitFromSize(1920, 640)).toBe("cover");
    expect(detectBannerFitFromSize(1920, 820)).toBe("cover");
    expect(detectBannerFitFromSize(1600, 900)).toBe("cover");
    expect(detectBannerFitFromSize(1080, 1080)).toBe("contain");
    expect(detectBannerFitFromSize(1080, 1350)).toBe("contain");
  });

  it("limita y normaliza la posición vertical y el modo de ajuste", () => {
    expect(clampBannerPositionY(undefined)).toBe(50);
    expect(clampBannerPositionY(-12)).toBe(0);
    expect(clampBannerPositionY(140)).toBe(100);
    expect(clampBannerPositionY(34.6)).toBe(35);
    expect(bannerPositionYLabel(0)).toBe("Arriba");
    expect(bannerPositionYLabel(50)).toBe("Centro");
    expect(bannerPositionYLabel(100)).toBe("Abajo");
    expect(normalizeBannerFit("contain")).toBe("contain");
    expect(normalizeBannerFit("other")).toBe("cover");
  });

  it("valida formatos JPG, PNG, WEBP y límite de 5 MB", () => {
    const okPng = new File(["ok"], "flyer.png", { type: "image/png" });
    expect(() => validateTorneoBannerFile(okPng)).not.toThrow();

    const badPdf = new File(["nope"], "doc.pdf", { type: "application/pdf" });
    expect(() => validateTorneoBannerFile(badPdf)).toThrow(/Formato no válido/i);

    const tooBig = new File(["x"], "huge.jpg", { type: "image/jpeg" });
    Object.defineProperty(tooBig, "size", { value: 6 * 1024 * 1024 });
    expect(() => validateTorneoBannerFile(tooBig)).toThrow(/supera 5 MB/i);
  });

  it("extrae el objectPath del bucket evento-flyers", () => {
    const url =
      "https://proj.supabase.co/storage/v1/object/public/evento-flyers/user-1/torneo-express/t-1/banner-123.webp?v=1";
    expect(extractBannerStoragePath(url)).toBe(
      "user-1/torneo-express/t-1/banner-123.webp"
    );
    expect(extractBannerStoragePath("https://cdn.example.com/otra.jpg")).toBeNull();
  });
});
