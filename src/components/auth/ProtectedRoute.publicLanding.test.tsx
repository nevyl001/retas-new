import React from "react";
import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { ProtectedRoute } from "./ProtectedRoute";
import { AuthPage } from "./AuthPage";

let mockUser: { id: string } | null = null;
let mockLoading = false;

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({
    user: mockUser,
    loading: mockLoading,
    signIn: jest.fn(),
    signUp: jest.fn(),
    resetPassword: jest.fn(),
  }),
}));

jest.mock("../../club-experience", () => ({
  useClubExperience: () => ({
    isBrandingReady: true,
    isBrandingTransitioning: false,
  }),
  ClubIdentity: () => <div data-testid="club-identity">Riviera Open</div>,
}));

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    rpc: jest.fn(),
  },
}));

describe("Public root vs /login routing and disabled self-registration", () => {
  beforeEach(() => {
    mockUser = null;
    mockLoading = false;
    window.history.replaceState({}, "", "/");
  });

  it("renders PublicRivieraIdLanding at / when unauthenticated (no login or signup)", () => {
    window.history.replaceState({}, "", "/");
    render(
      <ProtectedRoute>
        <div>Private Panel</div>
      </ProtectedRoute>
    );

    expect(
      screen.getByRole("heading", { name: "Bienvenido a Riviera Open" })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Bienvenido de vuelta/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Crear cuenta/i)).not.toBeInTheDocument();
  });

  it("renders login-only AuthPage at /login when unauthenticated, without signup CTA", () => {
    window.history.replaceState({}, "", "/login");
    render(
      <ProtectedRoute>
        <div>Private Panel</div>
      </ProtectedRoute>
    );

    expect(
      screen.getByRole("heading", { name: /Bienvenido de vuelta/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /¿Olvidaste tu contraseña\?/i })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Crear cuenta/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Primera vez aqu[ií]/i)).not.toBeInTheDocument();
  });

  it("blocks legacy /register and /signup routes from showing registration", () => {
    window.history.replaceState({}, "", "/register");
    render(
      <ProtectedRoute>
        <div>Private Panel</div>
      </ProtectedRoute>
    );

    expect(
      screen.getByRole("heading", { name: "Bienvenido a Riviera Open" })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Crear cuenta/i)).not.toBeInTheDocument();
  });

  it("AuthPage never exposes registration mode", () => {
    render(<AuthPage />);
    expect(
      screen.getByRole("heading", { name: /Bienvenido de vuelta/i })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Crear cuenta/i)).not.toBeInTheDocument();
  });

  it("renders private children when authenticated", () => {
    mockUser = { id: "org-1" };
    window.history.replaceState({}, "", "/");
    render(
      <ProtectedRoute>
        <div>Private Panel</div>
      </ProtectedRoute>
    );

    expect(screen.getByText("Private Panel")).toBeInTheDocument();
  });
});
