import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RoundCourtDragGrid } from "./RoundCourtDragGrid";
import type { Match, Tournament } from "../../lib/database";

const mockApplyRetaMatchUpdate = jest.fn();

jest.mock("../../lib/database", () => ({
  applyRetaMatchUpdate: (...args: unknown[]) =>
    mockApplyRetaMatchUpdate(...args),
  updateMatch: jest.fn(),
}));

jest.mock("../MatchCardWithResults", () => ({
  __esModule: true,
  default: ({ match }: { match: Match }) => (
    <div>
      Cancha {match.court} · {match.id}
    </div>
  ),
}));

function match(id: string, court: number): Match {
  return {
    id,
    tournament_id: "t1",
    pair1_id: `${id}-1`,
    pair2_id: `${id}-2`,
    court,
    round: 5,
    status: "pending",
  } as Match;
}

describe("RoundCourtDragGrid", () => {
  beforeEach(() => {
    mockApplyRetaMatchUpdate.mockReset();
    mockApplyRetaMatchUpdate.mockResolvedValue({ status: "updated_metadata" });
  });

  it("intercambia las canchas al arrastrar un partido sobre otro", async () => {
    const matches = [match("a", 1), match("b", 2), match("c", 3)];
    render(
      <RoundCourtDragGrid
        roundMatches={matches}
        pairs={[]}
        tournament={{ id: "t1", courts: 3 } as Tournament}
        forceRefresh={0}
        setForceRefresh={jest.fn()}
      />
    );

    const source = screen.getByLabelText("Partido en cancha 1");
    const target = screen.getByLabelText("Partido en cancha 3");

    const dataTransfer = {
      setData: jest.fn(),
      getData: jest.fn(() => "a"),
      effectAllowed: "move",
      dropEffect: "move",
    };

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() => {
      expect(mockApplyRetaMatchUpdate).toHaveBeenCalledWith({
        matchId: "a",
        court: 3,
        round: 5,
      });
    });
    expect(mockApplyRetaMatchUpdate).toHaveBeenCalledWith({
      matchId: "c",
      court: 1,
      round: 5,
    });
  });
});
