import React from "react";
import App from "./App";
import "@testing-library/jest-dom";
import { render, screen, waitFor } from "@testing-library/react";

let mockUser: { id: string; user_metadata?: Record<string, unknown> } | null =
  null;
let mockLoading = false;
let mockIsStudentOnly = false;
let mockIsCoachOnly = false;

jest.mock("./contexts/UserContext", () => ({
  UserProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useUser: () => ({
    user: mockUser,
    userProfile: null,
    session: mockUser ? { user: mockUser } : null,
    loading: mockLoading,
    initError: null,
    retrySessionInit: jest.fn(),
    isStudentOnly: mockIsStudentOnly,
    isCoachOnly: mockIsCoachOnly,
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    requestPasswordReset: jest.fn(),
    updatePassword: jest.fn(),
    updateProfile: jest.fn(),
  }),
}));

jest.mock("./contexts/AccountFeaturesContext", () => ({
  AccountFeaturesProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

jest.mock("./contexts/AdminContext", () => ({
  AdminProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useAdmin: () => ({ isAdminLoggedIn: false, loading: false }),
}));

jest.mock("./club-experience", () => ({
  ClubExperienceProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useClubExperience: () => ({
    isBrandingReady: true,
    isBrandingTransitioning: false,
  }),
  ClubIdentity: () => <div>Riviera Open</div>,
}));

jest.mock("./branding/BrandingTransitionGate", () => ({
  BrandingTransitionGate: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

jest.mock("./branding/BrandingDegradedBanner", () => ({
  BrandingDegradedBanner: () => null,
}));

jest.mock("./components/MainLayout", () => ({
  __esModule: true,
  default: () => <div data-testid="main-layout">Panel principal</div>,
}));

jest.mock("./components/UserHeader", () => ({
  UserHeader: () => <header data-testid="user-header">Header</header>,
}));

jest.mock("./components/navigation/MobileAppNavigation", () => ({
  MobileAppNavigation: () => null,
}));

jest.mock("./lib/supabaseClient", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => undefined } },
      }),
    },
  },
  testConnection: () => Promise.resolve(true),
}));

jest.mock("./hooks/useTournamentData", () => ({
  useTournamentData: () => ({
    pairs: [],
    setPairs: jest.fn(),
    matches: [],
    setMatches: jest.fn(),
    pairStats: [],
    loading: false,
    loadTournamentData: jest.fn(),
    championshipRevision: 0,
    loadError: null,
  }),
}));

jest.mock("./hooks/usePairManagement", () => ({
  usePairManagement: () => ({
    addPair: jest.fn(),
    isCreatingPair: false,
    updatePairPlayers: jest.fn(),
    deletePair: jest.fn(),
    swapPlayers: jest.fn(),
  }),
}));

jest.mock("./hooks/useTournamentActions", () => ({
  useTournamentActions: () => ({
    actionLoading: false,
    handleStartTournament: jest.fn(),
    handleReset: jest.fn(),
    copyPublicLink: jest.fn(),
    generatePublicLink: jest.fn(),
  }),
}));

jest.mock("./hooks/useWinnerCalculation", () => ({
  useWinnerCalculation: () => ({
    showWinnerScreen: false,
    tournamentWinner: null,
    winningTeamName: null,
    winningTeamStats: null,
    calculateAndShowWinner: jest.fn(),
    handleShowWinner: jest.fn(),
    handleHideWinner: jest.fn(),
  }),
}));

describe("App direct /login navigation with existing session (black screen regression)", () => {
  beforeEach(() => {
    mockUser = null;
    mockLoading = false;
    mockIsStudentOnly = false;
    mockIsCoachOnly = false;
  });

  it("opens MainLayout and UserHeader on first mount when visiting /login with an active session (no black screen)", async () => {
    mockUser = { id: "org-active-1" };
    window.history.replaceState({}, "", "/login");

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/");
    });
    await waitFor(() => {
      expect(screen.getByTestId("main-layout")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByTestId("user-header")).toBeInTheDocument();
    });
  });

  it("renders login form on first mount when visiting /login without session", async () => {
    mockUser = null;
    window.history.replaceState({}, "", "/login");

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: /Bienvenido de vuelta/i })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/login");
  });
});
