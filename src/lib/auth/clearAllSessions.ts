import { clearTenantBranding } from "../../branding/BrandingService";
import { supabase } from "../supabaseClient";

export const SUPABASE_AUTH_STORAGE_KEY = "riviera-app-auth";
export const LEGACY_ADMIN_SESSION_KEY = "admin_session";

function clearStorage(area: "localStorage" | "sessionStorage"): void {
  try {
    const storage = window[area];
    for (const key of Object.keys(storage)) {
      if (
        key === SUPABASE_AUTH_STORAGE_KEY ||
        key === "riviera_last_id" ||
        key.startsWith(`${SUPABASE_AUTH_STORAGE_KEY}-`) ||
        (key.startsWith("sb-") && key.includes("auth")) ||
        key === LEGACY_ADMIN_SESSION_KEY
      ) {
        storage.removeItem(key);
      }
    }
  } catch {
    /* ignore */
  }
}

export function clearAuthStorage(): void {
  if (typeof window === "undefined") return;
  clearStorage("localStorage");
  clearStorage("sessionStorage");
}

/**
 * Cierre de sesión total: revoca Supabase (global + fallback local),
 * limpia tokens en localStorage/sessionStorage (`riviera-app-auth`, `sb-*auth*`,
 * `admin_session`), cierra cookies HttpOnly auxiliares (RivieraCam y Wallet)
 * y limpia el branding de tenant. La revocación remota requiere conexión.
 */
export async function clearAllSessions(): Promise<void> {
  let signOutFailed = false;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) signOutFailed = true;
  } catch {
    signOutFailed = true;
  }

  if (signOutFailed) {
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      /* ignore */
    }
  }

  clearAuthStorage();

  if (typeof fetch === "function") {
    await Promise.allSettled([
      fetch("/api/rivieracam/logout", {
        method: "POST",
        credentials: "include",
      }),
      fetch("/api/wallet", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      }),
    ]);
  }

  clearTenantBranding();
}
