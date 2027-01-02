import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HomeInstall } from "./HomeInstall";

const mockStandalone = jest.fn();
const mockInApp = jest.fn();

jest.mock("../wallet/session", () => ({
  isStandalone: () => mockStandalone(),
  isInAppBrowser: () => mockInApp(),
}));

function setUserAgent(value: string, platform = "Linux armv8l") {
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value,
  });
  Object.defineProperty(window.navigator, "platform", {
    configurable: true,
    value: platform,
  });
}

describe("HomeInstall", () => {
  beforeEach(() => {
    mockStandalone.mockReturnValue(false);
    mockInApp.mockReturnValue(false);
    setUserAgent("Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0");
  });

  it("se oculta en modo standalone", () => {
    mockStandalone.mockReturnValue(true);
    const { container } = render(<HomeInstall />);
    expect(container).toBeEmptyDOMElement();
  });

  it("en Android dispara beforeinstallprompt con un toque y confirma si aceptan", async () => {
    render(<HomeInstall />);
    const prompt = jest.fn().mockResolvedValue(undefined);
    const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
    };
    event.prompt = prompt;
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Pon Riviera Open en tu inicio" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Riviera Open agregada a tu inicio",
    );
    expect(
      screen.queryByRole("button", { name: "Pon Riviera Open en tu inicio" }),
    ).not.toBeInTheDocument();
  });

  it("en Android sin prompt abre la guía, y en WebView pide abrir Chrome", () => {
    mockInApp.mockReturnValue(true);
    render(<HomeInstall />);
    fireEvent.click(screen.getByRole("button", { name: "Pon Riviera Open en tu inicio" }));
    const dialog = screen.getByRole("dialog", { name: "Agregar a inicio" });
    expect(dialog).toHaveTextContent("Toca ⋮ → Abrir en Chrome.");
    expect(dialog).toHaveTextContent("Toca el menú ⋮");
    expect(dialog).toHaveTextContent("Instalar app");
  });

  it("en iPhone abre la guía de Safari", () => {
    setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone");
    render(<HomeInstall />);
    fireEvent.click(screen.getByRole("button", { name: "Pon Riviera Open en tu inicio" }));
    const dialog = screen.getByRole("dialog", { name: "Agregar a inicio" });
    expect(dialog).toHaveTextContent("Toca Compartir");
    expect(dialog).toHaveTextContent("Agregar a inicio");
    expect(dialog).toHaveTextContent("Toca “Agregar”");
    expect(dialog).toHaveTextContent("almacenamiento separado de Safari");
  });
});
