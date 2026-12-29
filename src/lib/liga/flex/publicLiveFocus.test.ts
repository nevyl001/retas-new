import {
  flexPublicFocusRound,
  flexPublicLiveJornadaNumero,
  shouldFollowFlexPublicJornada,
} from "./publicLiveFocus";

describe("flexPublicFocusRound", () => {
  it("salta a la ronda nueva cuando la anterior ya tiene todos los marcadores", () => {
    expect(
      flexPublicFocusRound([
        { ronda: 1, score_pareja1: 6, score_pareja2: 3 },
        { ronda: 1, score_pareja1: 6, score_pareja2: 4 },
        { ronda: 2, score_pareja1: null, score_pareja2: null },
      ])
    ).toBe(2);
  });

  it("se queda en la ronda con marcadores pendientes", () => {
    expect(
      flexPublicFocusRound([
        { ronda: 1, score_pareja1: 6, score_pareja2: 2 },
        { ronda: 2, score_pareja1: 6, score_pareja2: null },
        { ronda: 2, score_pareja1: null, score_pareja2: null },
      ])
    ).toBe(2);
  });
});

describe("flexPublicLiveJornadaNumero", () => {
  it("elige la jornada en curso aunque haya otra posterior abierta", () => {
    expect(
      flexPublicLiveJornadaNumero([
        { numero: 6, estado: "in_progress", partidos: [{ id: "m1" }] },
        { numero: 7, estado: "upcoming", partidos: [] },
      ])
    ).toBe(6);
  });

  it("pasa a la jornada siguiente cuando ya tiene partidos", () => {
    expect(
      flexPublicLiveJornadaNumero([
        { numero: 6, estado: "completed", partidos: [{ id: "m1" }] },
        { numero: 7, estado: "upcoming", partidos: [{ id: "m2" }] },
      ])
    ).toBe(7);
  });
});

describe("shouldFollowFlexPublicJornada", () => {
  it("mueve la vista pública solo si estaba siguiendo la jornada en juego", () => {
    expect(
      shouldFollowFlexPublicJornada({
        followingLive: true,
        viewedNumero: 6,
        liveNumero: 7,
      })
    ).toBe(true);
    expect(
      shouldFollowFlexPublicJornada({
        followingLive: false,
        viewedNumero: 6,
        liveNumero: 7,
      })
    ).toBe(false);
  });
});
