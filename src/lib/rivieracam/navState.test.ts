import {
  buildRivieraCamUrl,
  hasRivieraCamNavParams,
  parseRivieraCamSearch,
  resolveRivieraCamNav,
} from "./navState";
import type { RivieraCamClub } from "./types";

const CLUBS: RivieraCamClub[] = [
  {
    id: "club-padelito",
    name: "Padelito Warehouse",
    timeZone: "America/Mexico_City",
    courts: [
      {
        id: "court-pad-1",
        name: "Cancha 1",
        photoUrl: null,
        cameras: [
          {
            id: "cam-right",
            assignmentId: "asg-right",
            name: "Right Cam",
            angleLabel: "Right Cam",
            isPrimary: true,
            offersLive: true,
            offersDvr: true,
          },
          {
            id: "cam-left",
            assignmentId: "asg-left",
            name: "Left Cam",
            angleLabel: "Left Cam",
            isPrimary: false,
            offersLive: false,
            offersDvr: true,
          },
        ],
      },
      { id: "court-pad-2", name: "Cancha 2", photoUrl: null, cameras: [] },
    ],
  },
];

describe("rivieracam navState", () => {
  it("parsea y construye URLs canónicas sin datos sensibles", () => {
    const req = parseRivieraCamSearch(
      "?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo"
    );
    expect(req.view).toBe("live");
    const resolved = resolveRivieraCamNav(req, CLUBS);
    expect(resolved.degraded).toBe(false);
    expect(buildRivieraCamUrl(resolved.nav)).toBe(
      "/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo"
    );
    expect(hasRivieraCamNavParams("?club=club-padelito")).toBe(true);
    expect(hasRivieraCamNavParams("")).toBe(false);
  });

  it("conserva fecha/hora en vista=directo (deep-link de partido)", () => {
    const req = parseRivieraCamSearch(
      "?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo&fecha=2026-12-06&hora=14%3A01"
    );
    expect(req.view).toBe("live");
    expect(req.date).toBe("2026-12-06");
    expect(req.minutes).toBe(14 * 60 + 1);
    const resolved = resolveRivieraCamNav(req, CLUBS);
    expect(resolved.nav.date).toBe("2026-12-06");
    expect(resolved.nav.minutes).toBe(14 * 60 + 1);
    expect(buildRivieraCamUrl(resolved.nav)).toBe(
      "/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo&fecha=2026-12-06&hora=14%3A01"
    );
  });

  it("conserva fecha y hora en grabaciones y degrada a nivel autorizado más cercano", () => {
    const rec = resolveRivieraCamNav(
      parseRivieraCamSearch(
        "?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=grabaciones&fecha=2026-12-03&hora=20:40"
      ),
      CLUBS
    );
    expect(rec.degraded).toBe(false);
    expect(rec.nav.view).toBe("live");
    expect(rec.nav.date).toBe("2026-12-03");
    expect(rec.nav.minutes).toBe(20 * 60 + 40);
    expect(buildRivieraCamUrl(rec.nav)).toBe(
      "/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=directo&fecha=2026-12-03&hora=20%3A40"
    );

    // Cámara retirada → canchas del club
    const goneCam = resolveRivieraCamNav(
      parseRivieraCamSearch(
        "?club=club-padelito&cancha=court-pad-1&camara=asg-gone&vista=directo"
      ),
      CLUBS
    );
    expect(goneCam.degraded).toBe(true);
    expect(goneCam.nav.view).toBe("courts");
    expect(goneCam.nav.clubId).toBe("club-padelito");

    // Club sin acceso → selector de club
    const goneClub = resolveRivieraCamNav(
      parseRivieraCamSearch("?club=club-otro&cancha=x&vista=directo"),
      CLUBS
    );
    expect(goneClub.degraded).toBe(true);
    expect(goneClub.nav.view).toBe("clubs");
    expect(goneClub.nav.clubId).toBeNull();

    // Cancha sin cámara sigue siendo seleccionable
    const noCam = resolveRivieraCamNav(
      parseRivieraCamSearch(
        "?club=club-padelito&cancha=court-pad-2&vista=grabaciones"
      ),
      CLUBS
    );
    expect(noCam.degraded).toBe(false);
    expect(noCam.nav.view).toBe("find");
    expect(noCam.nav.courtId).toBe("court-pad-2");
    expect(noCam.nav.cameraId).toBeNull();
  });
});
