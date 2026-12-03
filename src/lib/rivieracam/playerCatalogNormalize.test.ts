import {
  findCourtInClub,
  formatClubCourtCount,
  normalizePlayerCatalogClubs,
} from "./playerCatalogNormalize";

describe("playerCatalogNormalize — 2 clubes × Cancha 1 × 0 cámaras", () => {
  const payload = [
    {
      id: "club-padelito",
      name: "Padelito Warehouse",
      timeZone: "America/Mexico_City",
      courtCount: 1,
      cameraCount: 0,
      courts: [
        {
          id: "court-padelito-1",
          name: "Cancha 1",
          photoUrl: null,
          cameras: [],
        },
      ],
    },
    {
      id: "club-hackpadel",
      name: "Hackpadel",
      timeZone: "America/Mexico_City",
      courtCount: 1,
      cameraCount: 0,
      courts: [
        {
          id: "court-hack-1",
          name: "Cancha 1",
          photoUrl: null,
          cameras: [],
        },
      ],
    },
  ];

  it("incluye ambos clubes aunque no tengan cámaras", () => {
    const clubs = normalizePlayerCatalogClubs(payload);
    expect(clubs).toHaveLength(2);
    expect(clubs.map((c) => c.name).sort()).toEqual([
      "Hackpadel",
      "Padelito Warehouse",
    ]);
    expect(clubs.every((c) => c.courts.length === 1)).toBe(true);
    expect(clubs.every((c) => (c.cameraCount ?? 0) === 0)).toBe(true);
    expect(clubs.every((c) => c.courts[0]?.cameras?.length === 0)).toBe(true);
  });

  it("dos «Cancha 1» se resuelven por id dentro de su club", () => {
    const clubs = normalizePlayerCatalogClubs(payload);
    const a = findCourtInClub(clubs, "club-padelito", "court-padelito-1");
    const b = findCourtInClub(clubs, "club-hackpadel", "court-hack-1");
    expect(a?.name).toBe("Cancha 1");
    expect(b?.name).toBe("Cancha 1");
    expect(a?.id).not.toBe(b?.id);
    expect(findCourtInClub(clubs, "club-padelito", "court-hack-1")).toBeNull();
  });

  it("al cambiar de club no se reutiliza la cancha anterior por nombre", () => {
    const clubs = normalizePlayerCatalogClubs(payload);
    let clubId = "club-padelito";
    let courtId = "court-padelito-1";
    expect(findCourtInClub(clubs, clubId, courtId)?.id).toBe("court-padelito-1");

    // Cambio de club: se descarta la cancha del club anterior.
    clubId = "club-hackpadel";
    courtId = "";
    expect(findCourtInClub(clubs, clubId, courtId)).toBeNull();
    const nextCourt = clubs.find((c) => c.id === clubId)?.courts[0];
    expect(nextCourt?.id).toBe("court-hack-1");
    expect(nextCourt?.name).toBe("Cancha 1");
  });

  it("conteo de canchas sin mencionar cámaras vacías", () => {
    const clubs = normalizePlayerCatalogClubs(payload);
    expect(formatClubCourtCount(clubs[0])).toBe("1 cancha");
  });
});
