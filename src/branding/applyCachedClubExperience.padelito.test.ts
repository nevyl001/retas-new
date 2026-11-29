import { applyCachedClubExperienceIfSafe } from "./applyCachedClubExperience";
import { readClubExperienceCache } from "./organizerResolver";
import { setRuntimeOrganizerClubBindings } from "../club-experience/organizerBindingResolver";

describe("applyCachedClubExperienceIfSafe (Padelito Warehouse anti-flash)", () => {
  const PADELITO_ORG_ID = "92985a71-93c2-47d7-b298-2a800185c1aa";

  beforeEach(() => {
    localStorage.clear();
    setRuntimeOrganizerClubBindings([]);
    document.documentElement.removeAttribute("data-brand");
    document.documentElement.removeAttribute("data-club");
    window.history.replaceState({}, "", "/");
  });

  it("applies padelito-warehouse synchronously from cache without falling back to riviera or wiping cache", () => {
    localStorage.setItem(
      "ro_club_experience_v1",
      JSON.stringify({
        organizadorId: PADELITO_ORG_ID,
        brandingKey: "padelito-warehouse",
        displayName: "Padelito Warehouse",
        updatedAt: Date.now(),
      })
    );

    const applied = applyCachedClubExperienceIfSafe();

    expect(applied).toBe(true);
    expect(document.documentElement.getAttribute("data-brand")).toBe(
      "padelito-warehouse"
    );
    expect(document.documentElement.getAttribute("data-club")).toBe(
      "padelito-warehouse"
    );
    // La caché anti-flash debe seguir viva para futuras recargas
    expect(readClubExperienceCache()?.brandingKey).toBe("padelito-warehouse");
  });
});
