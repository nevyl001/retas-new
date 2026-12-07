import { civilDateInTimeZone, shiftCivilDate } from "./coverageUtils";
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

  it("solo club+cancha abre el selector; vista=reproductor restaura replay vigente (48 h) y caduca si vence", () => {
    const today = civilDateInTimeZone("America/Mexico_City");
    const yesterday = shiftCivilDate(today, -1);
    const expiredDate = shiftCivilDate(today, -4);

    // URL con solo club y cancha abre el selector (`find`), nunca el reproductor ni directo
    const onlyCourt = resolveRivieraCamNav(
      parseRivieraCamSearch("?club=club-padelito&cancha=court-pad-1"),
      CLUBS
    );
    expect(onlyCourt.degraded).toBe(false);
    expect(onlyCourt.nav.view).toBe("find");
    expect(onlyCourt.nav.date).toBeNull();
    expect(onlyCourt.nav.minutes).toBeNull();

    // vista=grabaciones conserva borrador sin pasar a reproductor ni directo
    const draft = resolveRivieraCamNav(
      parseRivieraCamSearch(
        `?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=grabaciones&fecha=${today}&hora=20:40&duracion=60`
      ),
      CLUBS
    );
    expect(draft.degraded).toBe(false);
    expect(draft.nav.view).toBe("find");
    expect(draft.nav.date).toBe(today);
    expect(draft.nav.minutes).toBe(20 * 60 + 40);
    expect(draft.nav.duration).toBe(60);
    expect(buildRivieraCamUrl(draft.nav)).toBe(
      `/rivieracam?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=grabaciones&fecha=${today}&hora=20%3A40&duracion=60`
    );

    // vista=reproductor con replay confirmado vigente (últimas 48 h) restaura reproductor
    const confirmed = resolveRivieraCamNav(
      parseRivieraCamSearch(
        `?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=reproductor&fecha=${yesterday}&hora=09:15&duracion=90`
      ),
      CLUBS
    );
    expect(confirmed.degraded).toBe(false);
    expect(confirmed.nav.view).toBe("player");
    expect(confirmed.nav.date).toBe(yesterday);
    expect(confirmed.nav.minutes).toBe(9 * 60 + 15);
    expect(confirmed.nav.duration).toBe(90);

    // vista=reproductor vencida (>48 h) o sin hora degrada al selector (`find`)
    const expired = resolveRivieraCamNav(
      parseRivieraCamSearch(
        `?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=reproductor&fecha=${expiredDate}&hora=09:15`
      ),
      CLUBS
    );
    expect(expired.degraded).toBe(true);
    expect(expired.nav.view).toBe("find");
    expect(expired.nav.date).toBeNull();

    // Anteayer ya no es seleccionable: vuelve al selector sin conservar esa fecha
    const dayBeforeYesterday = shiftCivilDate(today, -2);
    const anteayer = resolveRivieraCamNav(
      parseRivieraCamSearch(
        `?club=club-padelito&cancha=court-pad-1&camara=asg-right&vista=grabaciones&fecha=${dayBeforeYesterday}&hora=09:15&duracion=90`
      ),
      CLUBS
    );
    expect(anteayer.degraded).toBe(true);
    expect(anteayer.nav.view).toBe("find");
    expect(anteayer.nav.date).toBeNull();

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
