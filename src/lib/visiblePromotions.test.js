const { pendingClaims, visiblePromotions } = require("./visiblePromotions");

const now = Date.parse("2026-12-26T15:00:00Z");

test("Canjes pendientes descartan promociones quitadas, pausadas o vencidas", () => {
  const steps = [
    { id: "open", status: "active", ends_at: "2027-01-01T05:59:59Z" },
    { id: "paused", status: "paused" },
    { id: "expired", status: "active", ends_at: "2026-12-01T05:59:59Z" },
  ];
  const claims = [
    { id: "a", step: "open", redeemed_at: null },
    { id: "b", step: "paused", redeemed_at: null },
    { id: "c", step: "expired", redeemed_at: null },
    { id: "d", step: "removed", redeemed_at: null },
    { id: "e", step: "open", redeemed_at: "2026-12-20T18:00:00Z" },
  ];
  expect(pendingClaims(claims, steps, now).map(claim => claim.id)).toEqual(["a"]);
});

test("El catálogo visible no usa el historial de canjes como promoción publicada", () => {
  const clubs = visiblePromotions([{
    club: "c1",
    steps: [],
    claims: [{ id: "q1", step: "gone", reward_label: "10% Hora de cancha", redeemed_at: null }],
  }], now);
  expect(clubs).toEqual([]);
});
