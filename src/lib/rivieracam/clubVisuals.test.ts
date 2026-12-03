import {
  enrichRivieraCamClub,
  resolveRivieraCamDisplayLogoUrl,
} from "./clubVisuals";
import type { RivieraCamClub } from "./types";

jest.mock("../../club-experience", () => ({
  findOrganizerClubBinding: (clubId: string) => {
    if (clubId === "club-hack") {
      return {
        organizadorId: "club-hack",
        brandingKey: "hack-padel",
        active: true,
        premiumBrandingEnabled: true,
      };
    }
    if (clubId === "club-padelito") {
      return {
        organizadorId: "club-padelito",
        brandingKey: "padelito-warehouse",
        active: true,
        premiumBrandingEnabled: true,
      };
    }
    return null;
  },
  getManifestByKey: (key: string) => {
    if (key === "hack-padel") {
      return {
        logos: {
          dark: "/brands/hack-padel/logo-transparent.png",
          light: null,
          square: null,
        },
        images: {},
      };
    }
    if (key === "padelito-warehouse") {
      return {
        logos: {
          dark: "/brands/padelito-warehouse/logo-dark.png",
          light: "/brands/padelito-warehouse/logo-light.png",
          square: null,
        },
        images: {},
      };
    }
    throw new Error(`unknown ${key}`);
  },
}));

const baseClub = (over: Partial<RivieraCamClub>): RivieraCamClub => ({
  id: "club-x",
  name: "Club X",
  timeZone: "America/Mexico_City",
  courts: [],
  ...over,
});

describe("clubVisuals logo priority", () => {
  it("prioriza el logo configurado en Riviera Cam sobre el oficial", () => {
    expect(
      resolveRivieraCamDisplayLogoUrl({
        clubId: "club-hack",
        configuredLogoUrl: "https://cdn.example/rivieracam-logos/club-hack/logo.png?v=1",
      })
    ).toBe("https://cdn.example/rivieracam-logos/club-hack/logo.png?v=1");
  });

  it("cae al logo oficial cuando no hay personalización Riviera Cam", () => {
    expect(
      resolveRivieraCamDisplayLogoUrl({
        clubId: "club-hack",
        configuredLogoUrl: null,
      })
    ).toBe("/brands/hack-padel/logo-transparent.png");
  });

  it("devuelve null si no hay logo Riviera Cam ni oficial (UI usa inicial)", () => {
    expect(
      resolveRivieraCamDisplayLogoUrl({
        clubId: "club-sin-binding",
        configuredLogoUrl: null,
      })
    ).toBeNull();
  });

  it("enrich aplica la misma prioridad y no pisa un logo configurado", () => {
    const club = enrichRivieraCamClub(
      baseClub({
        id: "club-padelito",
        name: "Padelito Warehouse",
        logoUrl: "https://cdn.example/rivieracam-logos/club-padelito/logo.png?v=9",
      })
    );
    expect(club.logoUrl).toBe(
      "https://cdn.example/rivieracam-logos/club-padelito/logo.png?v=9"
    );
  });

  it("enrich usa el oficial de Hackpadel si el catálogo no trae logoUrl", () => {
    const club = enrichRivieraCamClub(
      baseClub({
        id: "club-hack",
        name: "Hackpadel",
        logoUrl: null,
      })
    );
    expect(club.logoUrl).toBe("/brands/hack-padel/logo-transparent.png");
  });
});
