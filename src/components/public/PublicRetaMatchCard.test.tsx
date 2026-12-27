import React from "react";
import "@testing-library/jest-dom";
import { render, fireEvent, screen, within } from "@testing-library/react";
import { PublicRetaMatchCard } from "./PublicRetaMatchCard";

it("usa el mismo retrato oficial sin foto y al fallar una foto de equipo", () => {
  render(
    <PublicRetaMatchCard pair1Label="A" pair2Label="B" pair1TeamLabel="Norte"
      score1={0} score2={0} status="active" index={0} court={1} hasResult={false}
      pair1Players={[
        { id: "1", name: "Ana Cruz", fotoUrl: null },
        { id: "2", name: "Leo Sol", fotoUrl: "https://cdn.example.com/leo.jpg" },
      ]} />
  );
  const photo = within(screen.getByLabelText("Leo Sol")).getByRole("img");
  fireEvent.load(photo);
  expect(photo).toHaveClass("is-visible");
  fireEvent.error(photo);
  for (const [name, initials] of [["Ana Cruz", "AC"], ["Leo Sol", "LS"]]) {
    const portrait = within(screen.getByLabelText(name));
    expect(portrait.getByTestId("pub-split-vs-club-mark")).toHaveAttribute("src", "/riviera-open-isotipo-white.png");
    expect(portrait.getByText(initials)).toHaveClass("pub-split-vs-panel__initials-badge");
  }
});
