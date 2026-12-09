import type { AmericanoPlayer, AmericanoRound } from "./db/types";
import {
  computeAmericanoLiveRanking,
  computeAmericanoLiveStatsMap,
  isAmericanoRoundFullyScored,
} from "./americanoLiveStandings";

function player(id: string, name: string): AmericanoPlayer {
  return {
    id,
    name,
    stats: {
      pointsFor: 0,
      pointsAgainst: 0,
      gamesPlayed: 0,
      roundsOnBench: 0,
    },
  };
}

describe("americanoLiveStandings — suma cancha a cancha", () => {
  const roster = [
    player("a", "Ana"),
    player("b", "Beto"),
    player("c", "Cori"),
    player("d", "Dani"),
  ];

  it("incluye marcadores de una ronda aún incompleta", () => {
    const rounds: AmericanoRound[] = [
      {
        roundNumber: 1,
        phase: 1,
        benchPlayers: [],
        matches: [
          {
            id: "m1",
            court: 1,
            teamA: [roster[0], roster[1]],
            teamB: [roster[2], roster[3]],
            scoreA: 6,
            scoreB: 4,
          },
          {
            id: "m2",
            court: 2,
            teamA: [roster[0], roster[2]],
            teamB: [roster[1], roster[3]],
            // Sin marcador: ronda incompleta
          },
        ],
      },
    ];

    expect(isAmericanoRoundFullyScored(rounds[0])).toBe(false);

    const ranked = computeAmericanoLiveRanking(roster, rounds);
    expect(ranked.find((p) => p.id === "a")?.stats.pointsFor).toBe(6);
    expect(ranked.find((p) => p.id === "a")?.stats.gamesPlayed).toBe(1);

    const stats = computeAmericanoLiveStatsMap(roster, rounds);
    expect(stats.get("a")?.ptsFav).toBe(6);
    expect(stats.get("a")?.pj).toBe(1);
    expect(stats.get("a")?.pg).toBe(1);
  });

  it("suma la última ronda completa encima de las anteriores", () => {
    const rounds: AmericanoRound[] = [
      {
        roundNumber: 1,
        phase: 1,
        benchPlayers: [],
        matches: [
          {
            id: "m1",
            court: 1,
            teamA: [roster[0], roster[1]],
            teamB: [roster[2], roster[3]],
            scoreA: 6,
            scoreB: 3,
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
            teamA: [roster[0], roster[2]],
            teamB: [roster[1], roster[3]],
            scoreA: 6,
            scoreB: 4,
          },
        ],
      },
    ];

    const ranked = computeAmericanoLiveRanking(roster, rounds);
    expect(ranked.find((p) => p.id === "a")?.stats.pointsFor).toBe(12);
    expect(ranked.find((p) => p.id === "a")?.stats.gamesPlayed).toBe(2);
  });
});
