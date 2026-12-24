import "@testing-library/jest-dom";
import React from "react";
import { render, screen } from "@testing-library/react";
import { getAppliedBranding } from "../../branding/BrandingService";
import PilotScreen from "./PilotScreen";

jest.mock("../../branding/BrandingService", () => ({
  getAppliedBranding: jest.fn(),
  subscribeBranding: () => () => undefined,
}));
jest.mock("./PlayerWallet", () => () => null);
jest.mock("./Network", () => () => null);

test.each([true, false])("recepción respeta upgrade activo %s", (enabled) => {
  (getAppliedBranding as jest.Mock).mockReturnValue({
    isClubBranded: enabled,
    logoUrl: "/club.png",
    manifest: { displayName: "Club Norte" },
  });
  render(<PilotScreen />);
  expect(screen.getByText(/Riviera Open/)).toBeVisible();
  expect(screen.getByRole("main")).toHaveAttribute("data-custom", String(enabled));
  expect(screen.getByRole("link", { name: /Volver al inicio/ })).toHaveAttribute("href", "/");
  expect(Boolean(screen.queryByAltText("Club Norte"))).toBe(enabled);
});

test("la tarjeta del jugador conserva su encabezado independiente", () => {
  render(<PilotScreen rid="RIV-00000000" />);
  expect(screen.getByRole("heading", {name: "Mi Riviera Card"})).toBeVisible();
  expect(screen.getByRole("main")).not.toHaveClass("rn-reception");
});
