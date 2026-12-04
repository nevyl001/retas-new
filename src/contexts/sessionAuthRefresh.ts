import type { AuthChangeEvent } from "@supabase/supabase-js";
import type { BrandingTransitionReason } from "../branding/brandingTransition";

/**
 * Refresco de la misma sesión (pestaña/app en segundo plano → foco).
 * Debe actualizar el token sin beginBrandingTransition ni setLoading que
 * desmonte pantallas con estado local (formularios, Riviera Cam, etc.).
 */
export function shouldSilentSameUserAuthRefresh(args: {
  event: AuthChangeEvent | "init";
  previousUserId: string | null;
  nextUserId: string | null;
  reason: BrandingTransitionReason;
}): boolean {
  const { event, previousUserId, nextUserId, reason } = args;
  if (!nextUserId || !previousUserId || previousUserId !== nextUserId) {
    return false;
  }
  if (event === "init" || event === "SIGNED_OUT") {
    return false;
  }
  if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
    return true;
  }
  // Mismo usuario con reason de restore (p. ej. SIGNED_IN espurio al recuperar foco).
  return reason === "session-restore";
}
