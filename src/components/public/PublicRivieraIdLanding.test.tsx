import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("PublicRivieraIdLanding", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders only the Riviera Open logo, exact copy, single field and primary CTA without login or signup links", () => {
    render(<PublicRivieraIdLanding />);

    expect(screen.getByAltText("Riviera Open")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Bienvenido a Riviera Open" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Ingresa tu Riviera ID para ver tu perfil y consultar tu ranking."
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
      data: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
      error: null,
    });

    render(<PublicRivieraIdLanding />);

    const input = screen.getByLabelText("Riviera ID");
    fireEvent.change(input, { target: { value: "  riv-00000050  " } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith(
        "get_public_jugador_id_for_riviera_id",
        { p_riviera_id: "RIV-00000050" }
      );
      expect(mockNavigateAppTo).toHaveBeenCalledWith(
        "/ranking/jugador/RIV-00000050"
      );
    });
  });

  it("shows the exact not-found message when ID does not exist or is not published", async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });

    render(<PublicRivieraIdLanding />);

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
        data: "46e81f7f-916e-445a-a2d5-a75af575ff6d",
        error: null,
      });

    render(<PublicRivieraIdLanding />);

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
});
