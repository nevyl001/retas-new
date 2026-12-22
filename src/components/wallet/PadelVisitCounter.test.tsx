import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { PadelVisitCounter } from "./PadelVisitCounter";
test("refleja saldo del servidor, rechazos, renovación y cambio de plan", () => {
  const counter = (quota: number, remaining: number) => (
    <PadelVisitCounter
      balance={{ quota, remaining, used: Math.max(0, quota - remaining) }}
    />
  );
  const { rerender } = render(counter(10, 10));
  for (const [q, n] of [
    [10, 10],
    [10, 8],
    [10, 8],
    [10, 1],
    [10, 0],
    [10, 10],
    [30, 30],
    [30, 25],
    [30, 1],
    [30, 0],
    [30, 30],
    [10, 12],
  ]) {
    rerender(counter(q, n));
    const view = renderToStaticMarkup(counter(q, n));
    expect(view.split("<svg").length - 1).toBe(q);
    expect(view.split("rv-ready").length - 1).toBe(Math.min(q, n));
    expect(screen.getByRole("status").textContent).toContain(
      Math.min(q, n) + " de " + q,
    );
  }
  expect(screen.getByRole("status").textContent).toContain("+2 extra");
});
