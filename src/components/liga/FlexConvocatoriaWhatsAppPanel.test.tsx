/**
 * @jest-environment jsdom
 */
/* eslint-disable testing-library/no-unnecessary-act */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FlexConvocatoriaWhatsAppPanel } from "./FlexConvocatoriaWhatsAppPanel";
import { renderFlexConvocatoriaPng } from "../../lib/ligaFlex/flexConvocatoriaCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../lib/ligaFlex/flexConvocatoriaCard", () => {
  const actual = jest.requireActual("../../lib/ligaFlex/flexConvocatoriaCard");
  return {
    ...actual,
    renderFlexConvocatoriaPng: jest.fn(async () => new Blob(["png"], { type: "image/png" })),
  };
});

const renderCard = renderFlexConvocatoriaPng as jest.MockedFunction<
  typeof renderFlexConvocatoriaPng
>;

function renderPanel() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const onSelectJornada = jest.fn();
  act(() => {
    root.render(
      <FlexConvocatoriaWhatsAppPanel
        ligaId="liga-1"
        ligaNombre="Liga Norte"
        jornadaId="jornada-4"
        jornadaNumero={4}
        totalJornadas={12}
        fecha="2026-12-18"
        horaInicio="19:00"
        horaFin="21:00"
        sedeDefault="Hack Pádel"
        categoriaDefault="5ta fuerza"
        maxDefault={12}
        confirmados={[
          { id: "a", nombre: "Ana López" },
          { id: "b", nombre: "Luis Pérez" },
        ]}
        standings={[
          { jugadorId: "a", nombre: "Ana López", puntos: 180, jornadasJugadas: 3 },
          { jugadorId: "b", nombre: "Luis Pérez", puntos: 160, jornadasJugadas: 3 },
          { jugadorId: "c", nombre: "María Ruiz", puntos: 140, jornadasJugadas: 2 },
        ]}
        publicUrl="https://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4"
        jornadas={[
          { id: "jornada-4", numero: 4, estado: "upcoming" },
          { id: "jornada-5", numero: 5, estado: "upcoming" },
        ]}
        nextJornadaId="jornada-5"
        onSelectJornada={onSelectJornada}
      />
    );
  });
  return { host, root, onSelectJornada };
}

describe("FlexConvocatoriaWhatsAppPanel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    renderCard.mockReset();
    renderCard.mockImplementation(async () => new Blob(["png"], { type: "image/png" }));
    URL.createObjectURL = jest.fn(() => "blob:preview");
    URL.revokeObjectURL = jest.fn();
    Object.assign(navigator, {
      clipboard: { writeText: jest.fn(async () => undefined) },
    });
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("preserva una categoría personalizada para la jornada", () => {
    window.localStorage.setItem("ro-flex-convocatoria:liga-1:jornada-4", JSON.stringify({
      categoria: "Mixta", categoriaPersonalizada: true,
    }));
    const { host, root } = renderPanel();
    expect(host.querySelector("textarea")?.value).toContain("Mixta");
    act(() => root.unmount());
    host.remove();
  });

  it("updates the message, blocks an invalid window and copies the spaced convocatoria text", async () => {
    window.localStorage.setItem("ro-flex-convocatoria:liga-1:jornada-4", JSON.stringify({ categoria: "Anterior" }));
    const { host, root } = renderPanel();
    const message = host.querySelector("textarea") as HTMLTextAreaElement;
    const bodyText = host.querySelector(".liga-flex-wa__body")?.textContent ?? "";
    expect(bodyText.indexOf("Copiar mensaje")).toBeGreaterThanOrEqual(0);
    expect(bodyText.indexOf("Copiar mensaje")).toBeLessThan(bodyText.indexOf("Jornada"));
    expect(host.textContent).not.toContain("Abrir WhatsApp");
    expect(message.value).toContain("LIGA NORTE · JORNADA 4 DE 12");
    expect(message.value).toContain("5ta fuerza");
    expect(message.value).toContain("7:00 – 9:00 p.m.");
    expect(message.value).toContain("Confirma tu lugar:\n1. Ana López\n2. Luis Pérez\n3.\n");
    expect(message.value).toContain("\n12.");
    expect(message.value).toContain("Reserva:\n1.-\n2.-");
    expect(message.value).toContain(
      "Convocatoria:\n\nhttps://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4"
    );
    expect(host.textContent).toContain("2 jugadores confirmados");
    expect(host.textContent).not.toContain("Mínimo");
    expect(host.textContent).not.toContain("Máximo");
    expect(message.value).not.toContain("Mín.");
    expect(message.value).not.toContain("Máx.");

    const close = Array.from(host.querySelectorAll('input[type="time"]'))[1] as HTMLInputElement;
    const copy = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Copiar mensaje")
    ) as HTMLButtonElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(close, "18:00");
      close.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("La hora de cierre debe ser posterior a la hora de inicio.");
    expect(copy.disabled).toBe(true);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(close, "21:00");
      close.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(close, "22:00");
      close.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(message.value).toContain("7:00 – 10:00 p.m.");

    await act(async () => {
      copy.click();
    });
    expect(host.textContent).toContain("✓ Copiado");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining(
        "Convocatoria:\n\nhttps://appriviera.rivieraopen.com/public/liga/liga-1/jornada/4"
      )
    );
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("10:00 p.m.")
    );

    await act(async () => {
      jest.advanceTimersByTime(250);
      await Promise.resolve();
    });
    expect(renderCard).toHaveBeenCalledWith(expect.objectContaining({
      ligaNombre: "Liga Norte", categoria: "5ta fuerza",
    }));
    const imagePanel = host.querySelector("details.liga-flex-wa__image") as HTMLDetailsElement;
    imagePanel.open = true;
    const share = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent === "Compartir"
    ) as HTMLButtonElement;
    await act(async () => {
      share.click();
    });
    expect(host.textContent).toContain(
      "En escritorio, descarga o copia la imagen y pégala directamente en el chat de WhatsApp."
    );

    act(() => root.unmount());
    host.remove();
  });
});
