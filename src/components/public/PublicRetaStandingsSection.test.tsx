/* eslint-disable testing-library/no-unnecessary-act */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  PublicRetaStandingsSection,
  type PublicRetaStandingRow,
} from "./PublicRetaStandingsSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const rows: PublicRetaStandingRow[] = [
  {
    id: "p1",
    name: "Nevyl / David R",
    pj: 5,
    pg: 4,
    pp: 1,
    fav: 23,
    con: 12,
    pts: 8,
  },
  {
    id: "p2",
    name: "Omar Brunet / Jair Salazar",
    pj: 5,
    pg: 4,
    pp: 0,
    fav: 21,
    con: 8,
    pts: 8,
  },
];

describe("PublicRetaStandingsSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("muestra PE cuando PJ no cuadra con PG + PP", () => {
    act(() => {
      root.render(<PublicRetaStandingsSection rows={rows} />);
    });

    const headers = Array.from(
      container.querySelectorAll(".te-pub-standings-table thead th")
    ).map((el) => el.textContent);
    expect(headers).toEqual([
      "POS",
      "PAREJA",
      "PJ",
      "PG",
      "PE",
      "PP",
      "FAV",
      "CON",
      "DIF",
      "PTS",
    ]);

    const tiedRow = Array.from(
      container.querySelectorAll(".te-pub-standings-table tbody tr")
    ).find((row) => row.textContent?.includes("Omar Brunet"));
    const cells = Array.from(tiedRow?.querySelectorAll("td") ?? []).map(
      (el) => el.textContent?.trim()
    );
    expect(cells[2]).toBe("5");
    expect(cells[3]).toBe("4");
    expect(cells[4]).toBe("1");
    expect(cells[5]).toBe("0");

    const card = Array.from(
      container.querySelectorAll(".te-pub-standing-card")
    ).find((el) => el.textContent?.includes("Omar Brunet"));
    expect(card?.textContent).toContain("PE");
    expect(card?.textContent).toMatch(/PE\s*1/);
  });
});
