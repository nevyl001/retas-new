import React from "react";
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PublicRivieraIdLanding } from "./PublicRivieraIdLanding";

const mockRpc = jest.fn();
const mockNavigateAppTo = jest.fn();

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

jest.mock("../../lib/appRouting", () => ({
  navigateAppTo: (...args: unknown[]) => mockNavigateAppTo(...args),
}));

const mockCardRouteEnabled = jest.fn();
const mockCurrentSession = jest.fn();
const mockOpenPath = jest.fn();
const mockIsStandalone = jest.fn();
jest.mock("../wallet/session", () => ({
  ...jest.requireActual("../wallet/session"),
  cardRouteEnabled: () => mockCardRouteEnabled(),
  currentSession: () => mockCurrentSession(),
  openPath: (...args: unknown[]) => mockOpenPath(...args),
  isStandalone: () => mockIsStandalone(),
}));

async function renderLanding() {
  render(<PublicRivieraIdLanding />);
  await screen.findByRole("button", { name: "Ver mi perfil" });
}

describe("PublicRivieraIdLanding", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockCurrentSession.mockResolvedValue(null);
    mockIsStandalone.mockReturnValue(false);
    mockCardRouteEnabled.mockReturnValue(true);
  });

  it("renders only the Riviera Open logo, exact copy, single field and primary CTA without login or signup links", async () => {
    await renderLanding();

    expect(screen.getByAltText("Riviera Open")).toHaveAttribute(
      "src",
      "/logo-riviera.png"
    );
    expect(
      screen.getByRole("heading", { name: "Riviera Open" })
    ).toBeInTheDocument();
    expect(screen.getByText("Elevando el nivel del pádel.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Ingresa tu Riviera ID para consultar tu perfil y tu ranking."
      )
    ).toBeInTheDocument();

    const input = screen.getByLabelText("Riviera ID");
    expect(input).toHaveAttribute("placeholder", "RIV-00000011");

    const submit = screen.getByRole("button", { name: "Ver mi perfil" });
    expect(submit).toBeInTheDocument();

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByText(/iniciar sesi[oó]n/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/crear cuenta/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/registrarse/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/solicitar acceso/i)).not.toBeInTheDocument();
  });

  it("normalizes lowercase and spaces, preserves leading zeros, and opens the official public profile on submit", async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          canonical_jugador_id: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
          anchor_jugador_id: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
        },
      ],
      error: null,
    });

    await renderLanding();

    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "  riv-00000050  " } });
    fireEvent.submit(screen.getByRole("button", { name: "Ver mi perfil" }));

    await waitFor(() => {
      expect(mockNavigateAppTo).toHaveBeenCalledWith(
        "/ranking/jugador/RIV-00000050"
      );
    });
    expect(mockRpc).toHaveBeenCalledWith("resolve_public_player_identity", {
      p_jugador_id: null,
      p_riviera_id: "RIV-00000050",
    });
  });

  it("opens the profile even when the player is not published on the public ranking", async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          canonical_jugador_id: "540f11e7-2ae2-4d50-9700-e5b29624dbc3",
          anchor_jugador_id: "540f11e7-2ae2-4d50-9700-e5b29624dbc3",
          riviera_id: "RIV-00000667",
        },
      ],
      error: null,
    });

    await renderLanding();

    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "RIV-00000667" } });
    fireEvent.click(screen.getByRole("button", { name: "Ver mi perfil" }));

    await waitFor(() => {
      expect(mockNavigateAppTo).toHaveBeenCalledWith(
        "/ranking/jugador/RIV-00000667"
      );
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the exact not-found message when ID does not exist", async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });

    await renderLanding();

    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "RIV-99999999" } });
    fireEvent.click(screen.getByRole("button", { name: "Ver mi perfil" }));

    expect(
      await screen.findByText(
        "No encontramos un perfil público con ese Riviera ID"
      )
    ).toBeInTheDocument();
    expect(mockNavigateAppTo).not.toHaveBeenCalled();
  });

  it("preserves typed value and allows retry on connection error", async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } })
      .mockResolvedValueOnce({
        data: [
          {
            canonical_jugador_id: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
            anchor_jugador_id: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
          },
        ],
        error: null,
      });

    await renderLanding();

    const input = screen.getByLabelText("Riviera ID") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "riv-00000011" } });
    fireEvent.click(screen.getByRole("button", { name: "Ver mi perfil" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/conexi[oó]n/i);
    expect(input.value).toBe("riv-00000011");

    fireEvent.click(screen.getByRole("button", { name: "Ver mi perfil" }));

    await waitFor(() => {
      expect(mockNavigateAppTo).toHaveBeenCalledWith(
        "/ranking/jugador/RIV-00000011"
      );
    });
  });

  it("Ingresar a Mi Espacio oculta Ver mi perfil y entra con el Riviera ID escrito", async () => {
    await renderLanding();
    const primary = screen.getByRole("button", { name: "Ver mi perfil" });
    expect(primary).toHaveAttribute("type", "submit");
    fireEvent.click(screen.getByRole("button", { name: "Ingresar a Mi Espacio" }));
    expect(screen.queryByRole("button", { name: "Ver mi perfil" })).toBeNull();
    expect(mockOpenPath).not.toHaveBeenCalled();

    const enter = screen.getByRole("button", { name: "Ingresar a Mi Espacio" });
    expect(enter).toHaveAttribute("type", "submit");
    fireEvent.click(enter);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Escribe tu Riviera ID/);
    expect(mockOpenPath).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Riviera ID"), { target: { value: " riv-00000011 " } });
    fireEvent.click(enter);
    expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000011");
    expect(mockRpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Mejor ver mi perfil público" }));
    expect(screen.getByRole("button", { name: "Ver mi perfil" })).toBeInTheDocument();
  });

  it("arranque limpio sin sesión ni riviera_last_id muestra el formulario vacío", async () => {
    render(<PublicRivieraIdLanding />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando");
    expect(await screen.findByLabelText("Riviera ID")).toHaveValue("");
    expect(mockOpenPath).not.toHaveBeenCalled();
  });

  it("Ver mi perfil guarda únicamente el Riviera ID normalizado", async () => {
    mockRpc.mockResolvedValue({ data: [{ canonical_jugador_id: "j-1" }], error: null });
    await renderLanding();
    fireEvent.change(screen.getByLabelText("Riviera ID"), { target: { value: " riv-00000011 " } });
    fireEvent.click(screen.getByRole("button", { name: "Ver mi perfil" }));
    await waitFor(() => expect(mockNavigateAppTo).toHaveBeenCalled());
    expect(Object.entries(window.localStorage)).toEqual([["riviera_last_id", "RIV-00000011"]]);
  });

  it("arranque tras haber ingresado RIV-00000011 entra directo sin pedir el ID", async () => {
    window.localStorage.setItem("riviera_last_id", "RIV-00000011");
    render(<PublicRivieraIdLanding />);
    await waitFor(() =>
      expect(mockOpenPath).toHaveBeenCalledWith("/ranking/jugador/RIV-00000011", true)
    );
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();
  });

  it("arranque con sesión OTP activa abre directo Riviera Privileges", async () => {
    window.localStorage.setItem("riviera_last_id", "RIV-00000099");
    mockCurrentSession.mockResolvedValue("RIV-00000011");
    render(<PublicRivieraIdLanding />);
    await waitFor(() =>
      expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000011", true)
    );
    expect(mockOpenPath).toHaveBeenCalledTimes(1);
  });

  it("con sesión activa oculta Ver mi perfil y mantiene únicamente el acceso a Mi Espacio", async () => {
    window.sessionStorage.setItem("riviera_switch_account", "1");
    mockCurrentSession.mockResolvedValue("RIV-00000077");
    render(<PublicRivieraIdLanding />);
    expect(await screen.findByText("Tienes sesión activa como RIV-00000077.")).toBeInTheDocument();
    expect(screen.getByLabelText("Riviera ID")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Ver mi perfil" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ingresar a Mi Espacio" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir mi Riviera Privileges" })).toBeInTheDocument();
    expect(mockOpenPath).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBeNull();
  });

  it("ignora un riviera_last_id manipulado", async () => {
    window.localStorage.setItem("riviera_last_id", "//evil.example");
    await renderLanding();
    expect(mockOpenPath).not.toHaveBeenCalled();
  });

  it("installed PWA shows the loading state and goes straight to the card with an active session", async () => {
    mockIsStandalone.mockReturnValue(true);
    mockCurrentSession.mockResolvedValue("RIV-00000077");
    render(<PublicRivieraIdLanding />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando Riviera Privileges");
    await waitFor(() =>
      expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000077", true)
    );
  });

  it("PWA con ID guardado y sin sesión abre el acceso OTP una sola vez incluso bajo StrictMode", async () => {
    mockIsStandalone.mockReturnValue(true);
    window.localStorage.setItem("riviera_last_id", "RIV-00000011");
    render(<React.StrictMode><PublicRivieraIdLanding /></React.StrictMode>);
    await waitFor(() => expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000011", true));
    expect(mockOpenPath).toHaveBeenCalledTimes(1);
    expect(mockCurrentSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();
  });

  it("installed PWA without session (active false) shows the landing", async () => {
    mockIsStandalone.mockReturnValue(true);
    render(<PublicRivieraIdLanding />);
    expect(await screen.findByRole("button", { name: "Ver mi perfil" })).toBeInTheDocument();
    expect(mockOpenPath).not.toHaveBeenCalled();
  });

  it("installed PWA offers a retry when the session check fails on the network", async () => {
    mockIsStandalone.mockReturnValue(true);
    window.localStorage.setItem("riviera_last_id", "RIV-00000011");
    mockCurrentSession
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("RIV-00000077");
    render(<PublicRivieraIdLanding />);
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    expect(mockOpenPath).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000077", true)
    );
  });

  it("en standalone la sesión verificada prevalece sobre un ID guardado diferente", async () => {
    mockIsStandalone.mockReturnValue(true);
    window.localStorage.setItem("riviera_last_id", "RIV-00000002");
    mockCurrentSession.mockResolvedValueOnce("RIV-00000001");
    render(<PublicRivieraIdLanding />);
    await waitFor(() => expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000001", true));
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("sin ruta de tarjeta habilitada el ID local lleva a la ficha pública", async () => {
    mockCardRouteEnabled.mockReturnValue(false);
    mockIsStandalone.mockReturnValue(true);
    window.localStorage.setItem("riviera_last_id", "RIV-00000002");
    render(<PublicRivieraIdLanding />);
    await waitFor(() => expect(mockOpenPath).toHaveBeenCalledWith("/ranking/jugador/RIV-00000002", true));
  });

  it("al cambiar de ID abre el acceso en blanco y respeta la elección del jugador", async () => {
    mockIsStandalone.mockReturnValue(true);
    window.sessionStorage.setItem("riviera_switch_account", "switch");
    window.localStorage.setItem("riviera_last_id", "RIV-00000002");
    mockCurrentSession.mockResolvedValueOnce("RIV-00000002");
    render(<PublicRivieraIdLanding />);
    await screen.findByText(/Tienes sesión activa/);
    const input = screen.getByLabelText("Riviera ID");
    expect(input).toHaveValue("");
    expect(mockOpenPath).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("riviera_switch_account")).toBeNull();
    fireEvent.change(input, { target: { value: "RIV-00000003" } });
    fireEvent.click(screen.getByRole("button", { name: "Ingresar a Mi Espacio" }));
    expect(mockOpenPath).toHaveBeenCalledWith("/mi-riviera-card/RIV-00000003");
  });

  it("Atrás no vuelve a abrir la tarjeta automáticamente", async () => {
    mockIsStandalone.mockReturnValue(true);
    window.localStorage.setItem("riviera_last_id", "RIV-00000002");
    const original = performance.getEntriesByType;
    performance.getEntriesByType = jest.fn().mockReturnValue([{ type: "back_forward" }]);
    try {
      await renderLanding();
      expect(mockOpenPath).not.toHaveBeenCalled();
    } finally {
      performance.getEntriesByType = original;
    }
  });

  it("una respuesta tardía tras abandonar la portada no redirige", async () => {
    mockIsStandalone.mockReturnValue(true);
    mockCurrentSession.mockResolvedValueOnce("RIV-00000001");
    const { unmount } = render(<PublicRivieraIdLanding />);
    unmount();
    await act(async () => undefined);
    expect(mockOpenPath).not.toHaveBeenCalled();
  });
});
