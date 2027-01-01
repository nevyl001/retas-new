/**
 * @jest-environment jsdom
 */
/* eslint-disable testing-library/no-unnecessary-act */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fireEvent, within } from "@testing-library/react";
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
  const persist = jest.fn().mockResolvedValue(undefined);
  const show = (numero = 4, ligaId = "liga-1", costoMxn?: number, inicio = "19:00") => act(() => {
    root.render(
      <FlexConvocatoriaWhatsAppPanel
        costoMxn={costoMxn}
        ligaId={ligaId}
        ligaNombre="Liga Norte"
        jornadaId={`jornada-${numero}`}
        jornadaNumero={numero}
        totalJornadas={12}
        fecha="2026-12-18"
        horaInicio={inicio}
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
        onPersistSchedule={persist}
      />
    );
  });
  show();
  return { host, root, onSelectJornada, show, persist };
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
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("ignora horarios antiguos sin perder el texto y no reprograma al abrir o cambiar el tono", () => {
    const key = "ro-flex-convocatoria:liga-1:jornada-4";
    localStorage.setItem(key, JSON.stringify({
      fecha: "2026-12-01", horaInicio: "11:00", horaFin: "12:00", includeTop3: false,
    }));
    localStorage.setItem(key + ":mensaje", "Mensaje del club");
    const { host, root, persist, show } = renderPanel();
    const panel = within(host);
    const value = (label: string) => (panel.getByLabelText(label) as HTMLInputElement).value;
    expect(value("Fecha")).toBe("2026-12-18");
    expect(value("Inicio")).toBe("19:00");
    expect(value("Cierre")).toBe("21:00");
    expect(value("Mensaje de convocatoria")).toBe("Mensaje del club");
    act(() => { jest.advanceTimersByTime(1000); });
    fireEvent.click(panel.getByRole("button", { name: "Otra versión" }));
    show(4, "liga-1", 250, "18:30");
    act(() => { jest.advanceTimersByTime(1000); });
    expect(value("Inicio")).toBe("18:30");
    expect(persist).not.toHaveBeenCalled();
    const stored = JSON.parse(localStorage.getItem(key)!);
    expect(stored.includeTop3).toBe(false);
    expect(stored.fecha).toBeUndefined();
    expect(stored.horaInicio).toBeUndefined();
    expect(stored.horaFin).toBeUndefined();
    act(() => root.unmount());
    host.remove();
  });

  it("guarda una edición válida una vez y cancela al cambiar de jornada o recibir otro horario", async () => {
    const { host, root, persist, show } = renderPanel();
    const change = (label: string, value: string) =>
      fireEvent.change(within(host).getByLabelText(label), { target: { value } });
    change("Inicio", "18:00");
    show(4, "liga-1", 250, "19:30");
    act(() => { jest.advanceTimersByTime(800); });
    change("Fecha", "2026-12-20");
    show(5);
    act(() => { jest.advanceTimersByTime(800); });
    change("Cierre", "16:00");
    act(() => { jest.advanceTimersByTime(800); });
    expect(persist).not.toHaveBeenCalled();
    change("Inicio", "17:00");
    change("Cierre", "19:00");
    await act(async () => { jest.advanceTimersByTime(800); });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith({
      fecha: "2026-12-18", horaInicio: "17:00", horaFin: "19:00",
    });
    act(() => root.unmount());
    host.remove();
  });

  it("avisa si falla el horario y no vuelve a enviarlo al cambiar el mensaje", async () => {
    const { host, root, persist } = renderPanel();
    const panel = within(host);
    persist.mockRejectedValueOnce(new Error("offline"));
    fireEvent.change(panel.getByLabelText("Inicio"), { target: { value: "18:00" } });
    await act(async () => { jest.advanceTimersByTime(800); });
    fireEvent.click(panel.getByRole("button", { name: "Otra versión" }));
    await act(async () => { jest.advanceTimersByTime(800); });
    expect(panel.getByText(/No se pudo guardar el horario/)).toBeTruthy();
    expect(persist).toHaveBeenCalledTimes(1);
    fireEvent.change(panel.getByLabelText("Inicio"), { target: { value: "18:30" } });
    await act(async () => { jest.advanceTimersByTime(800); });
    expect(panel.queryByText(/No se pudo guardar el horario/)).toBeNull();
    expect(persist).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    host.remove();
  });

  it("actualiza el costo de la plantilla guardada y conserva las notas", () => {
    const { host, root, show } = renderPanel();
    const panel = within(host);
    const text = () => panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    show(4, "liga-1", 250);
    expect(text().value).toContain("Costo: $250 MXN por jugador");
    fireEvent.change(text(), { target: { value: text().value + "\nTraer pelotas" } });
    fireEvent.click(panel.getByRole("button", { name: "Guardar mensaje" }));
    show(5);
    show(4, "liga-1", 275);
    expect(text().value).toContain("Costo: $275 MXN por jugador");
    show(5);
    show(4, "liga-1", 0);
    expect(text().value).toContain("Costo: Gratis");
    expect(text().value).toContain("Traer pelotas");
    show(5);
    show(4);
    expect(text().value).not.toContain("MXN por jugador");
    expect(text().value).toContain("Traer pelotas");
    act(() => root.unmount());
    host.remove();
  });

  it("rota con cada toque del tono y con Otra versión, copia la vista y recuerda la elección por jornada", async () => {
    const { host, root, show } = renderPanel();
    const panel = within(host);
    const text = () => (panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement).value;
    const click = (name: string) => fireEvent.click(panel.getByRole("button", { name }));
    show(4, "liga-1", 250);
    const seen = new Set([text()]);
    for (const tone of ["Motivante", "Competitiva", "Corta", "Motivante", "Competitiva", "Corta"]) {
      click(tone);
      expect(seen.has(text())).toBe(false);
      seen.add(text());
      click("Otra versión");
      expect(seen.has(text())).toBe(false);
      expect(text()).toContain("Costo: $250 MXN por jugador");
      seen.add(text());
    }
    const selected = text();
    await act(async () => { panel.getAllByRole("button", { name: "Copiar mensaje" })[0].click(); });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(selected);
    expect(text()).toBe(selected);
    show(5);
    show(4, "liga-1", 250);
    expect(text()).toBe(selected);
    click("Guardar mensaje");
    expect(host.textContent).toContain("Mensaje guardado en este navegador");
    click("Otra versión");
    expect(text()).not.toBe(selected);
    show(5);
    show(4, "liga-1", 250);
    expect(text()).toBe(selected);
    act(() => root.unmount());
    host.remove();
  });

  it("permite recuperar un borrador sin guardar después de probar varios tonos", () => {
    const { host, root } = renderPanel();
    const panel = within(host);
    const text = panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    fireEvent.change(text, { target: { value: "Mi invitación sin guardar" } });
    fireEvent.click(panel.getByRole("button", { name: "Motivante" }));
    fireEvent.click(panel.getByRole("button", { name: "Competitiva" }));
    expect(text.value).toContain("JORNADA 4 DE 12");
    fireEvent.click(panel.getByRole("button", { name: "Volver a mi texto" }));
    expect(text.value).toBe("Mi invitación sin guardar");
    expect(host.textContent).toContain("Cambios sin guardar");
    act(() => root.unmount());
    host.remove();
  });

  it("guarda y copia el texto exacto por liga y jornada, aun al cambiar opciones", async () => {
    const { host, root, show } = renderPanel();
    const panel = within(host);
    const text = () => panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    const save = () => panel.getByRole("button", { name: "Guardar mensaje" }) as HTMLButtonElement;
    const custom = "🎾 *Nueva convocatoria*\n\n  Nos vemos en la cancha.";
    expect(save().disabled).toBe(true);
    fireEvent.change(text(), { target: { value: custom } });
    expect(host.textContent).toContain("Cambios sin guardar");
    fireEvent.click(save());
    expect(host.textContent).toContain("Mensaje guardado en este navegador");
    fireEvent.click(panel.getByRole("button", { name: "Corta" }));
    expect(text().value).toContain("Confirmados: 2");
    fireEvent.click(panel.getByRole("button", { name: "Volver a mi texto" }));
    expect(text().value).toBe(custom);
    show(5);
    expect(text().value).toContain("JORNADA 5 DE 12");
    fireEvent.change(text(), { target: { value: "Solo jornada 5" } });
    fireEvent.click(save());
    show(4, "otra-liga");
    expect(text().value).not.toBe(custom);
    show(4);
    expect(text().value).toBe(custom);
    await act(async () => {
      panel.getAllByRole("button", { name: "Copiar mensaje" })[0].click();
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(custom);
    show(5);
    expect(text().value).toBe("Solo jornada 5");
    act(() => root.unmount());
    host.remove();
  });

  it("solo restablece la plantilla al confirmar y no recupera el mensaje borrado", () => {
    const { host, root, show } = renderPanel();
    const panel = within(host);
    const text = () => panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    const reset = panel.getByRole("button", { name: "Restablecer plantilla" });
    const original = text().value;
    fireEvent.change(text(), { target: { value: "Texto personal" } });
    fireEvent.click(panel.getByRole("button", { name: "Guardar mensaje" }));
    jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(reset);
    expect(text().value).toBe("Texto personal");
    fireEvent.click(reset);
    expect(text().value).toBe(original);
    show(5);
    show(4);
    expect(text().value).toBe(original);
    act(() => root.unmount());
    host.remove();
  });

  it("evita guardar texto vacío y conserva la edición si falla el almacenamiento", () => {
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    const { host, root } = renderPanel();
    const panel = within(host);
    const text = panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    const save = panel.getByRole("button", { name: "Guardar mensaje" }) as HTMLButtonElement;
    fireEvent.change(text, { target: { value: "   " } });
    expect(save.disabled).toBe(true);
    fireEvent.change(text, { target: { value: "Nuevo texto" } });
    fireEvent.click(save);
    expect(text.value).toBe("Nuevo texto");
    expect(host.textContent).toContain("No se pudo guardar");
    expect(save.disabled).toBe(false);
    act(() => root.unmount());
    host.remove();
  });

  it("preserva una categoría personalizada para la jornada", () => {
    window.localStorage.setItem("ro-flex-convocatoria:liga-1:jornada-4", JSON.stringify({
      categoria: "Mixta", categoriaPersonalizada: true,
    }));
    const { host, root } = renderPanel();
    const message = within(host).getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    expect(message.value).toContain("Mixta");
    act(() => root.unmount());
    host.remove();
  });

  it("updates the message, blocks an invalid window and copies the spaced convocatoria text", async () => {
    window.localStorage.setItem("ro-flex-convocatoria:liga-1:jornada-4", JSON.stringify({ categoria: "Anterior" }));
    const { host, root } = renderPanel();
    const panel = within(host);
    const message = panel.getByLabelText("Mensaje de convocatoria") as HTMLTextAreaElement;
    const bodyText = host.textContent ?? "";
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

    const close = panel.getByLabelText("Cierre");
    const copy = panel.getAllByRole("button", { name: "Copiar mensaje" })[0] as HTMLButtonElement;
    fireEvent.change(close, { target: { value: "18:00" } });
    expect(host.textContent).toContain("La hora de cierre debe ser posterior a la hora de inicio.");
    expect(copy.disabled).toBe(true);

    fireEvent.change(close, { target: { value: "21:00" } });
    fireEvent.change(close, { target: { value: "22:00" } });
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
    fireEvent.click(panel.getByText("Imagen PNG del Top 3"));
    const share = panel.getByRole("button", { name: "Compartir" });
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
