import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { RivieraCamIntro } from "./RivieraCamIntro";
import { RivieraCamPage } from "./RivieraCamPage";
import { fetchRivieraCamSession, loginRivieraCam } from "../../lib/rivieracam/rivieracamApi";

jest.mock("../../lib/rivieracam/rivieracamApi", () => ({
  fetchRivieraCamSession: jest.fn(),
  loginRivieraCam: jest.fn(),
}));
jest.mock("./RivieraCamExperience", () => ({
  RivieraCamExperience: () => <div>Selección de cancha</div>,
}));

describe("Entrada de Riviera Cam", () => {
  const originalMedia = window.matchMedia;

  beforeEach(() => {
    sessionStorage.clear();
    jest.useFakeTimers();
    // JSDOM no implementa los métodos nativos de dialog.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    (fetchRivieraCamSession as jest.Mock).mockResolvedValue({ authenticated: false });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    sessionStorage.clear();
    window.matchMedia = originalMedia;
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  });

  it("mantiene el mensaje hasta que termine la salida y no lo repite al recargar", () => {
    const { unmount } = render(<React.StrictMode><RivieraCamIntro /></React.StrictMode>);
    const intro = screen.getByRole("dialog", { name: "Elevando el nivel del pádel" });
    fireEvent.animationEnd(screen.getByText("RIVIERA CAM"));
    expect(intro).toBeVisible();
    fireEvent.animationEnd(intro);
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
    render(<RivieraCamIntro />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("permite saltar, forzar la vista en pruebas y salir con Escape", () => {
    const { unmount } = render(<RivieraCamIntro />);
    fireEvent.click(screen.getByRole("button", { name: "Saltar introducción" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
    render(<RivieraCamIntro force />);
    fireEvent(screen.getByRole("dialog"), new Event("cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("omite la animación con movimiento reducido incluso al forzarla", () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    render(<RivieraCamIntro force />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("libera la pantalla aunque se deniegue el almacenamiento y falte animationend", () => {
    const denied = () => { throw new Error("Acceso denegado"); };
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(denied);
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(denied);
    render(<RivieraCamIntro />);
    expect(screen.getByRole("dialog")).toBeVisible();
    act(() => { jest.advanceTimersByTime(2100); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("consulta sesión en paralelo y conserva la entrada con ID y correo sin OTP", async () => {
    (loginRivieraCam as jest.Mock).mockResolvedValue({ ok: true });
    render(<RivieraCamPage />);
    const id = await screen.findByLabelText("Riviera ID");
    expect(fetchRivieraCamSession).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Saltar introducción" }));
    fireEvent.change(id, { target: { value: "RIV-00000001" } });
    fireEvent.change(screen.getByLabelText("Correo registrado"), {
      target: { value: "prueba@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Entrar a Riviera Cam" }));
    expect(await screen.findByText("Selección de cancha")).toBeVisible();
    expect(loginRivieraCam).toHaveBeenCalledWith({
      rivieraId: "RIV-00000001", email: "prueba@example.invalid",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("respeta la sesión vigente sin pasar por el formulario", async () => {
    (fetchRivieraCamSession as jest.Mock).mockResolvedValue({ authenticated: true });
    render(<RivieraCamPage />);
    expect(await screen.findByText("Selección de cancha")).toBeVisible();
    fireEvent.animationEnd(screen.getByRole("dialog"));
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();
    expect(loginRivieraCam).not.toHaveBeenCalled();
  });
});
