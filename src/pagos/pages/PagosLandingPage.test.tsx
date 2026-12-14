import fs from "fs";
import path from "path";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PAGOS_CONCEPT_EXAMPLE, PagosLandingPage } from "./PagosLandingPage";

describe("landing universal de pagos", () => {
  it("muestra el cobro directo y abre solo el enlace oficial", () => {
    render(<PagosLandingPage />);
    expect(screen.getByRole("heading", { name: "REALIZA TU PAGO." })).toBeTruthy();
    expect(
      screen.getByText("Asegura tu lugar en el partido en menos de 30 segundos.")
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "MONTO" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "CONCEPTO DE PAGO" })).toBeTruthy();
    expect(
      screen.getByText("Ingresa en Clip la cantidad exacta que te indicó el organizador.")
    ).toBeTruthy();
    expect(
      screen.getByText("Escribe el nombre de la reta, torneo o liga por la que pagas.")
    ).toBeTruthy();
    expect(screen.getByText(PAGOS_CONCEPT_EXAMPLE)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("heading", { name: "TU SIGUIENTE PARTIDO COMIENZA AQUÍ." })).toBeNull();
    expect(screen.queryByRole("heading", { name: "SIGUE JUGANDO. SIGUE SUMANDO." })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Pago directo y seguro" })).toBeNull();

    const pay = screen.getByRole("link", { name: /pagar ahora en clip/i });
    expect(pay.getAttribute("href")).toBe("https://linkdenegocio.mx/@rivieraopen");
    expect(pay.getAttribute("target")).toBe("_blank");
    expect(pay.getAttribute("rel")).toContain("noopener");
    expect(
      screen.getByText("Pago directo y seguro en Clip · Sin registro ni guardado de tarjeta.")
    ).toBeTruthy();
  });

  it("copia el ejemplo de concepto y confirma el toque", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<PagosLandingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Copiar" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "¡Copiado!" })).toBeTruthy();
    });
    expect(writeText).toHaveBeenCalledWith(PAGOS_CONCEPT_EXAMPLE);
  });

  it("utiliza la paleta oscura de la página de pagos", () => {
    const css = fs.readFileSync(path.join(__dirname, "../pagos.css"), "utf8");

    expect(css).toContain("--pagos-bg-primary: #070707;");
    expect(css).toContain("--pagos-bg-elevated: #111111;");
    expect(css).toContain("--pagos-text-primary: #ffffff;");
    expect(css).toContain("--pagos-text-secondary: #e5e5e5;");
    expect(css).toContain("--pagos-text-muted: #d4d4d4;");
    expect(css).toContain("--pagos-border: #262626;");
    expect(css).toContain("100dvh");

    expect(css).not.toMatch(/#0d0f12/i);
    expect(css).not.toMatch(/#171a20/i);
    expect(css).not.toMatch(/#232833/i);
    expect(css).not.toMatch(/#2a2f38/i);
    expect(css).not.toMatch(/#8d939e/i);
    expect(css).not.toMatch(/13,\s*15,\s*18/);
    expect(css).not.toMatch(/42,\s*47,\s*56/);
  });
});
