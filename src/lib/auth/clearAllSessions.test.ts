import {
  clearAllSessions,
  clearAuthStorage,
  LEGACY_ADMIN_SESSION_KEY,
  SUPABASE_AUTH_STORAGE_KEY,
} from "./clearAllSessions";
import { supabase } from "../supabaseClient";
import { clearTenantBranding } from "../../branding/BrandingService";

jest.mock("../supabaseClient", () => ({
  supabase: {
    auth: {
      signOut: jest.fn(),
    },
  },
}));

jest.mock("../../branding/BrandingService", () => ({
  clearTenantBranding: jest.fn(),
}));

const signOutMock = supabase.auth.signOut as jest.Mock;
const clearBrandingMock = clearTenantBranding as jest.Mock;

describe("clearAllSessions", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("limpia riviera-app-auth, sb-*auth* y admin_session de localStorage y sessionStorage", () => {
    localStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, "token");
    localStorage.setItem(`${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`, "verifier");
    localStorage.setItem("sb-xyz-auth-token", "legacy");
    localStorage.setItem(LEGACY_ADMIN_SESSION_KEY, "admin");
    localStorage.setItem("unrelated_pref", "keep");
    localStorage.setItem("riviera_last_id", "RIV-12345678");
    sessionStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, "session-token");

    clearAuthStorage();

    expect(localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(`${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`)).toBeNull();
    expect(localStorage.getItem("sb-xyz-auth-token")).toBeNull();
    expect(localStorage.getItem(LEGACY_ADMIN_SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem("unrelated_pref")).toBe("keep");
    expect(localStorage.getItem("riviera_last_id")).toBeNull();
  });

  it("limpia sessionStorage aunque el navegador bloquee localStorage", () => {
    sessionStorage.setItem(LEGACY_ADMIN_SESSION_KEY, "legacy");
    const blocked = jest.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("Storage disabled");
    });
    try {
      clearAuthStorage();
      expect(sessionStorage.getItem(LEGACY_ADMIN_SESSION_KEY)).toBeNull();
    } finally {
      blocked.mockRestore();
    }
  });

  it("revoca Supabase, cierra cookies de RivieraCam y Wallet y limpia branding", async () => {
    signOutMock.mockResolvedValueOnce({ error: null });
    localStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, "token");

    await clearAllSessions();

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledWith();
    expect(localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/rivieracam/logout",
      expect.objectContaining({ method: "POST", credentials: "include" })
    );
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/wallet",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ action: "logout" }),
      })
    );
    expect(clearBrandingMock).toHaveBeenCalledTimes(1);
  });

  it("hace fallback a signOut local y limpia todo si el signOut global falla", async () => {
    signOutMock
      .mockResolvedValueOnce({ error: new Error("network down") })
      .mockResolvedValueOnce({ error: null });
    localStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, "token");

    await expect(clearAllSessions()).resolves.toBeUndefined();

    expect(signOutMock).toHaveBeenNthCalledWith(1);
    expect(signOutMock).toHaveBeenNthCalledWith(2, { scope: "local" });
    expect(localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
    expect(clearBrandingMock).toHaveBeenCalledTimes(1);
  });
});
