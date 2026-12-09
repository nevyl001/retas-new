import type { AmericanoDinamicoSnapshotV1 } from "./americanoDinamicoStorage";
import { resolveAmericanoRankingFromSnapshot } from "./americanoSnapshotRoster";

function snapPlayer(
  id: string,
  name: string,
  pointsFor: number,
  gamesPlayed: number
) {
  return {
    id,
    name,
    stats: {
      pointsFor,
      pointsAgainst: 0,
      gamesPlayed,
      roundsOnBench: 0,
    },
  };
}

describe("resolveAmericanoRankingFromSnapshot", () => {
  it("usa el ranking persistido cuando trae más partidos que las rondas", () => {
    const snap: AmericanoDinamicoSnapshotV1 = {
      version: 1,
      savedAt: new Date().toISOString(),
      tournamentPhase: "finished",
      totalRounds: 2,
      ranking: [
        snapPlayer("a", "Arturo", 30, 6),
        snapPlayer("b", "Enrique", 29, 6),
      ],
      rounds: [
        {
          roundNumber: 1,
          phase: 1,
          benchPlayers: [],
          matches: [
            {
              id: "m1",
              court: 1,
              teamA: [snapPlayer("a", "Arturo", 0, 0), snapPlayer("c", "C", 0, 0)],
              teamB: [
                snapPlayer("b", "Enrique", 0, 0),
                snapPlayer("d", "D", 0, 0),
              ],
              scoreA: 6,
              scoreB: 4,
            },
          ],
        },
        {
          roundNumber: 2,
          phase: 1,
          benchPlayers: [],
          matches: [
            {
              id: "m2",
              court: 1,
              teamA: [snapPlayer("a", "Arturo", 0, 0), snapPlayer("d", "D", 0, 0)],
              teamB: [
                snapPlayer("b", "Enrique", 0, 0),
                snapPlayer("c", "C", 0, 0),
              ],
              // Última ronda sin marcadores en el blob (regresión histórica)
            },
          ],
        },
      ],
    };

    const ranked = resolveAmericanoRankingFromSnapshot(snap);
    expect(ranked[0]?.id).toBe("a");
    expect(ranked[0]?.stats.pointsFor).toBe(30);
    expect(ranked[0]?.stats.gamesPlayed).toBe(6);
  });

  it("recalcula desde rondas cuando el blob ya trae la última ronda", () => {
    const snap: AmericanoDinamicoSnapshotV1 = {
      version: 1,
      savedAt: new Date().toISOString(),
      tournamentPhase: "finished",
      totalRounds: 1,
      ranking: [snapPlayer("a", "Arturo", 0, 0)],
      rounds: [
        {
          roundNumber: 1,
          phase: 1,
          benchPlayers: [],
          matches: [
            {
              id: "m1",
              court: 1,
              teamA: [snapPlayer("a", "Arturo", 0, 0), snapPlayer("c", "C", 0, 0)],
              teamB: [
                snapPlayer("b", "Enrique", 0, 0),
                snapPlayer("d", "D", 0, 0),
              ],
              scoreA: 6,
              scoreB: 2,
            },
          ],
        },
      ],
    };

    const ranked = resolveAmericanoRankingFromSnapshot(snap);
    expect(ranked.find((p) => p.id === "a")?.stats.pointsFor).toBe(6);
    expect(ranked.find((p) => p.id === "a")?.stats.gamesPlayed).toBe(1);
  });
});
