import React, { useEffect } from "react";
import { useClubExperience } from "../../club-experience";
import { useUser } from "../../contexts/UserContext";
import {
  normalizeAppPathname,
  pathRequiresUserSession,
  resetProtectedPathToAppHome,
} from "../../lib/appRouting";
import { isJugadoresPublicPath } from "../jugadores/JugadoresRouter";
import { isLigaPublicPath } from "../liga/LigaRouter";
import { isTorneoExpressPublicPath } from "../torneo-express/TorneoExpressRouter";
import { isRetaAbiertaPublicPath } from "../../lib/retaAbierta/retaAbiertaService";
import { useSyncPathname } from "../torneo-express/torneoExpressNav";
import { PublicRivieraIdLanding } from "../public/PublicRivieraIdLanding";
import { AuthPage } from "./AuthPage";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

function isLoginPath(pathname: string): boolean {
  return normalizeAppPathname(pathname) === "/login";
}

function isPublicAppPath(pathname: string): boolean {
  const path = normalizeAppPathname(pathname);
  if (isLoginPath(path)) return false;
  if (!pathRequiresUserSession(path)) return true;
  if (path.includes("/public/")) return true;
  if (isJugadoresPublicPath(path)) return true;
  if (isTorneoExpressPublicPath(path)) return true;
  if (isLigaPublicPath(path)) return true;
  if (isRetaAbiertaPublicPath(path)) return true;
  if (path === "/admin-login" || path === "/admin-dashboard") return true;
  if (path === "/admin/dev/player-debug") return true;
  if (/^\/admin-dashboard\/usuario\//i.test(path)) return true;
  if (path === "/auth/callback") return true;
  if (path === "/auth/reset-password") return true;
  return false;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { user, loading, initError, retrySessionInit } = useUser();
  const { isBrandingReady, isBrandingTransitioning } = useClubExperience();
  const currentPath = useSyncPathname();

  useEffect(() => {
    if (loading || user || isBrandingTransitioning || !isBrandingReady) return;
    const normalized = normalizeAppPathname(currentPath);
    if (isLoginPath(normalized)) return;
    if (!pathRequiresUserSession(normalized)) return;
    resetProtectedPathToAppHome();
  }, [
    loading,
    user,
    currentPath,
    isBrandingTransitioning,
    isBrandingReady,
  ]);

  if (isPublicAppPath(currentPath)) {
    return <>{children}</>;
  }

  if (loading || isBrandingTransitioning || !isBrandingReady) {
    return (
      <div className="loading-container" role="status" aria-live="polite">
        <div className="loading-spinner">
          <div className="spinner"></div>
          <p>Abriendo AppRiviera…</p>
        </div>
      </div>
    );
  }

  if (!user && initError && isLoginPath(currentPath)) {
    return (
      <div className="loading-container" role="alert">
        <div className="loading-spinner">
          <p>{initError}</p>
          <button
            type="button"
            onClick={() => {
              void retrySessionInit();
            }}
            style={{
              marginTop: 12,
              padding: "10px 20px",
              borderRadius: 8,
              border: "none",
              background: "#ffffff",
              color: "#09090b",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    if (isLoginPath(currentPath)) {
      return <AuthPage />;
    }
    return <PublicRivieraIdLanding />;
  }

  return <>{children}</>;
};
