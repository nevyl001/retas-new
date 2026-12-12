import { emptyCourtsForRound, planCourtMove } from "./moveMatchCourt";

describe("planCourtMove", () => {
  const round = [
    { id: "a", court: 1 },
    { id: "b", court: 2 },
    { id: "c", court: 3 },
  ];

  it("mueve el partido a una cancha libre", () => {
    expect(planCourtMove(round, "a", 4, 4)).toEqual({
      ok: true,
      updates: [{ id: "a", court: 4 }],
    });
  });

  it("intercambia canchas si el destino ya tiene partido", () => {
    expect(planCourtMove(round, "a", 3, 3)).toEqual({
      ok: true,
      updates: [
        { id: "a", court: 3 },
        { id: "c", court: 1 },
      ],
    });
  });

  it("no cambia nada si se suelta en la misma cancha", () => {
    expect(planCourtMove(round, "b", 2, 3)).toEqual({
      ok: true,
      updates: [],
    });
  });

  it("lista las canchas libres de la ronda", () => {
    expect(emptyCourtsForRound(round, 4)).toEqual([4]);
  });
});
