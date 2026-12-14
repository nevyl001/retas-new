import fs from "fs";
import path from "path";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PagosLandingPage } from "./PagosLandingPage";

describe("landing universal de pagos", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("muestra el cobro frosted glass sin ejemplo fijo falso y abre solo el enlace oficial", () => {
    render(<PagosLandingPage />);
    expect(screen.getByRole("heading", { name: "REALIZA TU PAGO" })).toBeTruthy();
    expect(
      screen.getByText("Completa tu pago en Clip en menos de 30 segundos.")
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "MONTO" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "CONCEPTO DE PAGO" })).toBeTruthy();
    expect(
      screen.getByText("Ingresa en Clip la cantidad exacta que te indicó el organizador.")
    ).toBeTruthy();

    // Sin ejemplos fijos hardcodeados
    expect(screen.queryByText(/Reta varonil/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copiar" })).toBeNull();

    // 4 chips táctiles e input del constructor rápido
    expect(screen.getByRole("button", { name: "Reta" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Liga Flex" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Torneo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Otro" })).toBeTruthy();
    expect(
      screen.getByPlaceholderText("Tu nombre o jornada (ej. Carlos M. · J3)")
    ).toBeTruthy();

    const pay = screen.getByRole("link", { name: /pagar ahora en clip/i });
    expect(pay.getAttribute("href")).toBe("https://linkdenegocio.mx/@rivieraopen");
    expect(pay.getAttribute("target")).toBe("_blank");
    expect(pay.getAttribute("rel")).toContain("noopener");
    expect(
      screen.getByText("Pago directo y seguro en Clip · Sin registro.")
    ).toBeTruthy();
  });

  it("arma el concepto en tiempo real al elegir chip + escribir y lo copia", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<PagosLandingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Liga Flex" }));
    fireEvent.change(
      screen.getByPlaceholderText("Tu nombre o jornada (ej. Carlos M. · J3)"),
      { target: { value: "Carlos M. · J3" } }
    );

    expect(screen.getByText("Liga Flex · Carlos M. · J3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "¡Copiado! ✓" })).toBeTruthy();
    });
    expect(writeText).toHaveBeenCalledWith("Liga Flex · Carlos M. · J3");
  });

  it("precarga monto y concepto desde query params en URL listos para copiar", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    window.history.replaceState({}, "", "/?monto=450&concepto=Liga%20Flex%20%C2%B7%20J3");

    render(<PagosLandingPage />);
    expect(screen.getByText("$450 MXN")).toBeTruthy();
    expect(screen.getByText("Liga Flex · J3")).toBeTruthy();

    const copyButtons = screen.getAllByRole("button", { name: "Copiar" });
    expect(copyButtons).toHaveLength(2);

    fireEvent.click(copyButtons[0]);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "¡Copiado! ✓" })).toBeTruthy();
    });
    expect(writeText).toHaveBeenCalledWith("450");
  });

  it("usa fondo nocturno 3D, frosted glass, viñeta radial y columna centrada 440px", () => {
    const css = fs.readFileSync(path.join(__dirname, "../pagos.css"), "utf8");

    expect(css).toContain("--pagos-bg-primary: #050507;");
    expect(css).toContain("rgba(12, 12, 16, 0.78)");
    expect(css).toContain("backdrop-filter: blur(22px) saturate(140%)");
    expect(css).toContain("radial-gradient(ellipse 75% 65% at 50% 48%, black 30%, transparent 85%)");
    expect(css).toContain("max-width: 440px");
    expect(css).toContain("min-height: 100dvh");
    expect(css).not.toContain("pagos-checkout__court");
  });
});
