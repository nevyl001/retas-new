import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  Suspense,
  lazy,
} from "react";
import "./App.css";
import { ThemeProvider } from "./contexts/ThemeContext";
import { UserProvider, useUser } from "./contexts/UserContext";
import { AccountFeaturesProvider } from "./contexts/AccountFeaturesContext";
import { ClubExperienceProvider } from "./club-experience";
import { BrandingTransitionGate } from "./branding/BrandingTransitionGate";
import { BrandingDegradedBanner } from "./branding/BrandingDegradedBanner";
import {
  applyBrandingSyncForOrganizador,
  applyDocumentMotherBrandPreservingCache,
  resolveAndApplyBranding,
} from "./branding/BrandingService";
import { shouldKeepDocumentMotherBrand } from "./branding/documentMotherBrandPath";
import { resolveDocumentBrandingIntent } from "./branding/resolveDocumentBrandingIntent";
import { debugLog } from "./lib/debug/debugLog";
import { getPublicOrganizadorIdFromPath } from "./lib/rivieraJugadores/publicOrganizador";

// Components
import MainLayout from "./components/MainLayout";
import WinnerScreen from "./components/WinnerScreen";
import { ModernToast } from "./components/ModernToast";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { UserHeader } from "./components/UserHeader";
import { PublicFullscreenButton } from "./components/public/PublicFullscreenButton";
import { AuthCallback } from "./components/auth/AuthCallback";
import { ResetPasswordPage } from "./components/auth/ResetPasswordPage";
import { AdminProvider, useAdmin } from "./contexts/AdminContext";
import { AdminRoute } from "./components/admin/AdminRoute";
import { parseAdminUserIdFromPath } from "./lib/admin/adminNav";
import { testConnection } from "./lib/supabaseClient";
import {
  AMERICANO_SESSION_TOURNAMENT_KEY,
  readAmericanoActiveTournamentId,
  readAmericanoTournamentIdFromSession,
} from "./lib/americanoDinamicoStorage";
import {
  isTorneoExpressPublicPath,
  parseTorneoExpressPath,
} from "./components/torneo-express/TorneoExpressRouter";
import {
  isLigaPublicFullscreenPath,
  isLigaPublicPath,
} from "./components/liga/LigaRouter";
import { isDuelo2v2PublicPath } from "./components/duelo-2v2/Duelo2v2Router";
import { isJugadoresPublicPath } from "./components/jugadores/JugadoresRouter";
import {
  isRetaAbiertaPublicPath,
  parseRetaAbiertaSlugFromPath,
} from "./lib/retaAbierta/retaAbiertaService";
import { LoadingFallback } from "./components/LoadingFallback";
import { MobileAppNavigation } from "./components/navigation/MobileAppNavigation";
import {
  shouldShowMobileAppNavigation,
} from "./lib/mobileAppNavigation";
import { PrivacidadTerminosPage } from "./components/legal/PrivacidadTerminosPage";
import { useSyncPathname } from "./components/torneo-express/torneoExpressNav";
import { syncPwaInstallabilityForSession } from "./lib/pwa/pwaInstallability";
import {
  navigateAppTo,
  navigateToAppHome,
  navigateToReta,
  normalizeAppPathname,
  parseRetaIdFromPath,
  PATH_SYNC_EVENT,
  resolveAppViewFromPath,
  type AppView,
} from "./lib/appRouting";
import {
  parsePublicAmericanoVistaPublicaPath,
  resolvePublicVistaPublicaRedirect,
} from "./lib/publicVistaPublica";
import {
  continueTournament,
  getRouteForTournament,
} from "./lib/tournamentRouting";

// Types
import { Tournament, Player, getTournamentById, upsertTournamentPublicConfig } from "./lib/database";
import { ensureTournamentStartedIfMatchesExist } from "./lib/reta/syncTournamentStartedState";
import { isRoundRobinTournamentComplete } from "./lib/roundRobinChampionship";
import { readPersistedTournamentMode } from "./lib/gameModeMapping";
import { loadTeamConfigForTournament, resolveEffectiveTeamConfig } from "./lib/teamConfigDisplay";

// Custom Hooks
import { useTournamentData } from "./hooks/useTournamentData";
import { usePairManagement } from "./hooks/usePairManagement";
import { useTournamentActions } from "./hooks/useTournamentActions";
import { useToastNotifications } from "./hooks/useToastNotifications";
import { useWinnerCalculation } from "./hooks/useWinnerCalculation";
import { ErrorBoundary } from "./components/ErrorBoundary";

const TorneoExpressRouter = lazy(() =>
  import("./components/torneo-express/TorneoExpressRouter").then((module) => ({
    default: module.TorneoExpressRouter,
  }))
);
const LigaRouter = lazy(() =>
  import("./components/liga/LigaRouter").then((module) => ({
    default: module.LigaRouter,
  }))
);
const Duelo2v2Router = lazy(() =>
  import("./components/duelo-2v2/Duelo2v2Router").then((module) => ({
    default: module.Duelo2v2Router,
  }))
);
const JugadoresRouter = lazy(() =>
  import("./components/jugadores/JugadoresRouter").then((module) => ({
    default: module.JugadoresRouter,
  }))
);
const RewardsRouter = lazy(() =>
  import("./components/rewards/RewardsRouter").then((module) => ({
    default: module.RewardsRouter,
  }))
);
const CoachingRouter = lazy(() =>
  import("./components/coaching/CoachingRouter").then((module) => ({
    default: module.CoachingRouter,
  }))
);
const AmericanoDinamicoScreen = lazy(() =>
  import("./components/AmericanoDinamico/AmericanoDinamicoScreen").then(
    (module) => ({
      default: module.AmericanoDinamicoScreen,
    })
  )
);
const AdminDashboard = lazy(() =>
  import("./components/admin/AdminDashboard").then((module) => ({
    default: module.AdminDashboard,
  }))
);
const AdminUserManagePage = lazy(() =>
  import("./components/admin/AdminUserManagePage").then((module) => ({
    default: module.AdminUserManagePage,
  }))
);
const AdminPlayerDebugPage = lazy(() =>
  import("./components/admin/AdminPlayerDebugPage").then((module) => ({
    default: module.AdminPlayerDebugPage,
  }))
);
const PublicTournamentView = lazy(
  () => import("./components/PublicTournamentView")
);
const PublicAmericanoView = lazy(
  () => import("./components/PublicAmericanoView")
);
const PublicAmericanoResultsBoard = lazy(
  () => import("./components/PublicAmericanoResultsBoard")
);
const RivieraCamPage = lazy(() =>
  import("./components/rivieracam/RivieraCamPage").then((module) => ({
    default: module.RivieraCamPage,
  }))
);

const RetaAbiertaPublicPage = lazy(
  () => import("./components/reta-abierta/RetaAbiertaPublicPage")
);

function parsePublicAmericanoTournamentId(pathname: string): string | null {
  const m = pathname.match(/^\/public\/americano\/([^/?#]+)/i);
  const raw = m?.[1];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).trim() || null;
  } catch {
    return raw.trim() || null;
  }
}

function parsePublicAmericanoBoardTournamentId(pathname: string): string | null {
  return parsePublicAmericanoVistaPublicaPath(pathname);
}

function AppContent() {
  const { user, loading: authLoading, isStudentOnly, isCoachOnly } = useUser();
  const { isAdminLoggedIn, loading: adminLoading } = useAdmin();
  const appPathname = useSyncPathname();

  useEffect(() => {
    syncPwaInstallabilityForSession({
      pathname: appPathname,
      hasUserSession: Boolean(user),
      isAdminLoggedIn,
      authReady: !authLoading && !adminLoading,
    });
  }, [appPathname, user, isAdminLoggedIn, authLoading, adminLoading]);

  useEffect(() => {
    const redirect = resolvePublicVistaPublicaRedirect(appPathname);
    if (!redirect) return;
    const normalized = normalizeAppPathname(redirect);
    if (normalizeAppPathname(appPathname) === normalized) return;
    window.history.replaceState({}, "", normalized + window.location.search);
    window.dispatchEvent(new CustomEvent(PATH_SYNC_EVENT));
  }, [appPathname]);

  // Estados básicos
  const [selectedTournament, setSelectedTournament] =
    useState<Tournament | null>(null);

  // Inicializar currentView basado en la URL actual (solo una vez)
  const [currentView, setCurrentView] = useState<AppView>(() => {
    const currentPath = normalizeAppPathname(window.location.pathname);
    if (currentPath === "/admin-login") {
      window.history.replaceState({}, "", "/");
      return "main";
    }
    return resolveAppViewFromPath(currentPath);
  });

  useEffect(() => {
    if (authLoading || !user) return;
    const path = normalizeAppPathname(appPathname);
    if (path === "/login" || currentView === "login") {
      const targetPath = isStudentOnly
        ? "/coaching/mi-coaching"
        : isCoachOnly
          ? "/coaching/mi-espacio"
          : "/";
      const targetView: AppView =
        isStudentOnly || isCoachOnly ? "coaching" : "main";
      if (normalizeAppPathname(window.location.pathname) !== targetPath) {
        window.history.replaceState({}, "", targetPath);
        window.dispatchEvent(new Event(PATH_SYNC_EVENT));
      }
      setCurrentView(targetView);
      return;
    }
    if (!isStudentOnly) return;
    if (
      path === "/" ||
      path.startsWith("/reta/") ||
      path.startsWith("/liga") ||
      path.startsWith("/torneo-express") ||
      path.startsWith("/duelo-2v2") ||
      path.startsWith("/rewards") ||
      (path.startsWith("/coaching") &&
        !path.startsWith("/coaching/mi-coaching") &&
        !path.startsWith("/coaching/alumno") &&
        !path.startsWith("/coaching/acceso-alumno"))
    ) {
      navigateAppTo("/coaching/mi-coaching");
    }
  }, [authLoading, user, isStudentOnly, isCoachOnly, appPathname, currentView]);

  const [restoringRetaFromUrl, setRestoringRetaFromUrl] = useState(() =>
    Boolean(parseRetaIdFromPath(window.location.pathname))
  );

  // Admin maestro: login normal o /admin-login → dashboard
  useEffect(() => {
    if (adminLoading || !isAdminLoggedIn) return;

    if (currentView === "admin-login") {
      window.history.replaceState({}, "", "/admin-dashboard");
      setCurrentView("admin-dashboard");
      return;
    }

    if (
      currentView === "main" &&
      normalizeAppPathname(window.location.pathname) === "/" &&
      !parseRetaIdFromPath(window.location.pathname)
    ) {
      window.history.replaceState({}, "", "/admin-dashboard");
      setCurrentView("admin-dashboard");
    }
  }, [isAdminLoggedIn, adminLoading, currentView]);

  // /admin-login sin sesión admin → login normal en /
  useEffect(() => {
    if (adminLoading || isAdminLoggedIn || currentView !== "admin-login") return;
    window.history.replaceState({}, "", "/");
    setCurrentView("main");
  }, [isAdminLoggedIn, adminLoading, currentView]);

  // Admin deslogueado: volver al inicio de sesión normal
  useEffect(() => {
    if (
      !adminLoading &&
      !isAdminLoggedIn &&
      (currentView === "admin-dashboard" || currentView === "admin-user" || currentView === "admin-dev-player-debug")
    ) {
      window.history.replaceState({}, "", "/");
      setCurrentView("main");
    }
  }, [isAdminLoggedIn, adminLoading, currentView]);

  // Redirección para cuenta tipo COACH_ONLY: hacia /coaching/mi-espacio
  useEffect(() => {
    if (authLoading || !user) return;
    if (user.user_metadata?.account_type === "COACH_ONLY") {
      const currentPath = normalizeAppPathname(window.location.pathname);
      if (
        currentPath === "/" ||
        currentPath === "/coaching" ||
        currentPath.startsWith("/coaching/coaches") ||
        currentPath.startsWith("/coaching/jugadores") ||
        currentPath.startsWith("/coaching/club")
      ) {
        window.history.replaceState({}, "", "/coaching/mi-espacio");
        setCurrentView("coaching");
        window.dispatchEvent(new CustomEvent(PATH_SYNC_EVENT));
      }
    }
  }, [user, authLoading, currentView]);

  // Inicializar ID de vista pública desde la URL para no hacer peticiones con null
  const [publicTournamentId, setPublicTournamentId] = useState<string | null>(
    () => {
      if (typeof window === "undefined") return null;
      const path = window.location.pathname;
      const norm = normalizeAppPathname(path);
      if (/^\/public\/vista-publica\/americano\//i.test(norm)) return null;
      if (/^\/public\/americano\//i.test(norm)) return null;
      if (/^\/public\/liga\//i.test(norm)) return null;
      const m = path.match(/^\/public\/([^/?#]+)/);
      const seg = m?.[1];
      if (!seg || seg === "americano" || seg === "vista-publica") return null;
      return seg;
    }
  );
  const [publicAmericanoTournamentId, setPublicAmericanoTournamentId] =
    useState<string | null>(() => {
      if (typeof window === "undefined") return null;
      return parsePublicAmericanoTournamentId(
        normalizeAppPathname(window.location.pathname)
      );
    });
  const [publicAmericanoBoardTournamentId, setPublicAmericanoBoardTournamentId] =
    useState<string | null>(() => {
      if (typeof window === "undefined") return null;
      return parsePublicAmericanoBoardTournamentId(
        normalizeAppPathname(window.location.pathname)
      );
    });
  const [forceRefresh, setForceRefresh] = useState(0);
  const [error, setError] = useState<string>("");
  const isAmericanoRoute =
    normalizeAppPathname(window.location.pathname) === "/americano-dinamico";
  const americanoSearchParams = new URLSearchParams(window.location.search);
  const americanoTournamentIdFromUrl = americanoSearchParams.get("tournamentId");
  const americanoUserId = americanoSearchParams.get("userId");
  const pathLooksAmericano =
    normalizeAppPathname(window.location.pathname) === "/americano-dinamico";
  const americanoTournamentIdFromSession =
    currentView === "americano-dinamico" || pathLooksAmericano
      ? readAmericanoTournamentIdFromSession()
      : null;
  const americanoTournamentIdFromStorage =
    currentView === "americano-dinamico" || pathLooksAmericano
      ? readAmericanoActiveTournamentId()
      : null;
  /** URL > localStorage/session > reta seleccionada en memoria. */
  const americanoTournamentId =
    currentView === "americano-dinamico"
      ? americanoTournamentIdFromUrl ??
        americanoTournamentIdFromSession ??
        americanoTournamentIdFromStorage ??
        selectedTournament?.id ??
        null
      : americanoTournamentIdFromUrl;

  useEffect(() => {
    if (!americanoTournamentId || currentView !== "americano-dinamico") return;
    try {
      sessionStorage.setItem(
        AMERICANO_SESSION_TOURNAMENT_KEY,
        americanoTournamentId
      );
    } catch {
      /* ignore */
    }
  }, [americanoTournamentId, currentView]);

  /** Si la URL perdió ?tournamentId= (p. ej. navegación manual), reescribirla para que F5 siga funcionando. */
  useEffect(() => {
    if (currentView !== "americano-dinamico" || !americanoTournamentId) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("tournamentId") === americanoTournamentId) return;
    params.set("tournamentId", americanoTournamentId);
    const uid = americanoUserId || user?.id;
    if (uid) params.set("userId", uid);
    const q = params.toString();
    window.history.replaceState(
      {},
      "",
      `/americano-dinamico${q ? `?${q}` : ""}`
    );
  }, [currentView, americanoTournamentId, americanoUserId, user?.id]);

  const retaIdFromPath = useMemo(
    () => parseRetaIdFromPath(appPathname),
    [appPathname]
  );

  // Detectar cambios en la URL (solo para rutas específicas)
  useEffect(() => {
    const checkCurrentPath = () => {
      const currentPath = normalizeAppPathname(window.location.pathname);
      const nextView = resolveAppViewFromPath(currentPath);

      setCurrentView((prev) => (prev === nextView ? prev : nextView));

      if (parseRetaIdFromPath(currentPath)) {
        setRestoringRetaFromUrl(true);
      } else if (currentPath === "/") {
        setSelectedTournament(null);
        setRestoringRetaFromUrl(false);
      }

      if (/^\/public\/vista-publica\/americano\//i.test(currentPath)) {
        setPublicAmericanoBoardTournamentId(
          parsePublicAmericanoBoardTournamentId(currentPath)
        );
        setPublicTournamentId(null);
        setPublicAmericanoTournamentId(null);
      } else if (/^\/public\/americano\//i.test(currentPath)) {
        setPublicAmericanoTournamentId(
          parsePublicAmericanoTournamentId(currentPath)
        );
        setPublicAmericanoBoardTournamentId(null);
        setPublicTournamentId(null);
      } else if (/^\/public\/liga\//i.test(currentPath)) {
        setPublicTournamentId(null);
        setPublicAmericanoTournamentId(null);
        setPublicAmericanoBoardTournamentId(null);
      } else if (/^\/public\/duelo-2v2\//i.test(currentPath)) {
        setPublicTournamentId(null);
        setPublicAmericanoTournamentId(null);
        setPublicAmericanoBoardTournamentId(null);
      } else if (currentPath.startsWith("/public/")) {
        const m = currentPath.match(/^\/public\/([^/?#]+)/);
        const seg = m?.[1];
        setPublicTournamentId(
          seg &&
            seg !== "americano" &&
            seg !== "vista-publica" &&
            seg !== "liga" &&
            seg !== "duelo-2v2"
            ? seg
            : null
        );
        setPublicAmericanoTournamentId(null);
        setPublicAmericanoBoardTournamentId(null);
      }
    };

    // Escuchar cambios en la URL
    const handlePopState = () => {
      checkCurrentPath();
    };

    window.addEventListener("popstate", handlePopState);

    // También escuchar cambios programáticos en la URL
    const originalPushState = window.history.pushState;
    const originalReplaceState = window.history.replaceState;

    window.history.pushState = function (...args) {
      originalPushState.apply(window.history, args);
      setTimeout(checkCurrentPath, 0);
    };

    window.history.replaceState = function (...args) {
      originalReplaceState.apply(window.history, args);
      setTimeout(checkCurrentPath, 0);
    };

    // Sincronizar en montaje por si algún efecto anterior (p. ej. redirección desde /login)
    // cambió la URL antes de registrar los listeners de historial.
    checkCurrentPath();

    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.history.pushState = originalPushState;
      window.history.replaceState = originalReplaceState;
    };
  }, []);

  // Estados de UI
  const [showPlayerManager, setShowPlayerManager] = useState(false);
  const [showPairManager, setShowPairManager] = useState(false);
  const [showTournamentStatus, setShowTournamentStatus] = useState(false);
  const [showDebugInfo, setShowDebugInfo] = useState(false);
  const [selectedPlayers, setSelectedPlayers] = useState<Player[]>([]);

  // Custom hooks
  const { toast, showToast, hideToast } = useToastNotifications();
  const {
    pairs,
    setPairs,
    matches,
    setMatches,
    pairStats,
    loading,
    loadTournamentData,
    championshipRevision,
    loadError,
  } = useTournamentData();

  const handleTournamentSelect = useCallback(
    (tournament: Tournament | null) => {
      if (!tournament) {
        setSelectedTournament(null);
        setPairs([]);
        setMatches([]);
        navigateToAppHome();
        return;
      }

      const route = getRouteForTournament(tournament);
      if (route !== "main" && user?.id) {
        continueTournament(tournament, {
          userId: user.id,
          onSelectMain: setSelectedTournament,
        });
        return;
      }

      setSelectedTournament(tournament);
      navigateToReta(tournament.id);
    },
    [user?.id, setPairs, setMatches]
  );

  // Restaurar reta round-robin / equipos desde /reta/:id tras F5
  useEffect(() => {
    if (authLoading) return;
    if (currentView !== "main" || !retaIdFromPath) {
      setRestoringRetaFromUrl(false);
      return;
    }
    if (!user?.id) {
      setRestoringRetaFromUrl(false);
      return;
    }
    if (selectedTournament?.id === retaIdFromPath) {
      setRestoringRetaFromUrl(false);
      return;
    }

    let cancelled = false;
    setRestoringRetaFromUrl(true);

    (async () => {
      try {
        const fetched = await getTournamentById(retaIdFromPath);
        if (cancelled) return;
        if (!fetched) {
          navigateToAppHome();
          setSelectedTournament(null);
          return;
        }

        const synced = await ensureTournamentStartedIfMatchesExist(fetched);
        if (cancelled) return;

        const route = getRouteForTournament(synced);
        if (route !== "main") {
          continueTournament(synced, {
            userId: user.id,
            onSelectMain: setSelectedTournament,
          });
          return;
        }

        setSelectedTournament(synced);
      } catch {
        if (!cancelled) {
          navigateToAppHome();
          setSelectedTournament(null);
        }
      } finally {
        if (!cancelled) setRestoringRetaFromUrl(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    authLoading,
    currentView,
    retaIdFromPath,
    user?.id,
    selectedTournament?.id,
  ]);

  const {
    tournamentWinner,
    winningTeamName,
    winningTeamStats,
    showWinnerScreen,
    calculateAndShowWinner,
    hideWinnerScreen,
  } = useWinnerCalculation();

  // Pair management
  const { deletePair, updatePairPlayers, addPair, isCreatingPair, swapPlayers } =
    usePairManagement(
    pairs,
    setPairs,
    selectedTournament,
    setSelectedPlayers,
    setError,
    showToast,
    user?.id
  );

  // Tournament actions
  const {
    startTournament,
    resetTournament,
    loading: actionLoading,
  } = useTournamentActions(
    setSelectedTournament,
    setMatches,
    (tournament?: Tournament) => {
      const target = tournament ?? selectedTournament;
      return target ? loadTournamentData(target) : undefined;
    },
    showToast,
    setError
  );

  // Detectar vista pública
  useEffect(() => {
    const path = window.location.pathname;
    const publicMatch = path.match(/^\/public\/([a-f0-9-]+)$/);

    if (publicMatch) {
      const tournamentId = publicMatch[1];
      setPublicTournamentId(tournamentId);
      setCurrentView("public");
    }
  }, []);

  // Probar conexión a Supabase (solo una vez)
  useEffect(() => {
    const testOnce = async () => {
      await testConnection();
    };
    testOnce();
  }, []);

  // Cargar datos cuando se selecciona torneo (refrescar format/team_config desde BD para que la tabla muestre equipos en producción)
  useEffect(() => {
    if (!selectedTournament) return;
    let cancelled = false;
    (async () => {
      try {
        const fetched = await getTournamentById(selectedTournament.id);
        if (cancelled) return;
        const hasTeamConfigFromDb = fetched?.format === "teams" && fetched?.team_config?.teamNames?.length && fetched?.team_config?.pairToTeam && Object.keys(fetched.team_config.pairToTeam).length > 0;
        let merged: Tournament =
          fetched && (fetched.format != null || hasTeamConfigFromDb)
            ? { ...selectedTournament, ...fetched }
            : selectedTournament;
        const persistedFormat = readPersistedTournamentMode(selectedTournament.id);
        if (!merged.format && persistedFormat) {
          merged = { ...merged, format: persistedFormat };
        }
        merged = await ensureTournamentStartedIfMatchesExist(merged);
        if (cancelled) return;
        if (merged !== selectedTournament) setSelectedTournament(merged);
        await loadTournamentData(merged);
      } catch {
        await loadTournamentData(selectedTournament);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTournament?.id]); // Solo cuando cambia el torneo seleccionado

  // Reta nueva: abrir gestión de jugadores y parejas de inmediato
  useEffect(() => {
    if (!selectedTournament || selectedTournament.is_started) return;
    setShowPlayerManager(true);
    setShowPairManager(true);
  }, [selectedTournament]);

  // Recargar datos automáticamente con debounce para evitar múltiples recargas
  useEffect(() => {
    if (selectedTournament && forceRefresh > 0) {
      // Debounce: esperar 300ms antes de recargar para agrupar múltiples actualizaciones
      const timeoutId = setTimeout(() => {
        debugLog("[app] recargando datos por forceRefresh:", forceRefresh);
        loadTournamentData(selectedTournament);
      }, 300);

      return () => clearTimeout(timeoutId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceRefresh, selectedTournament]); // loadTournamentData es estable

  useEffect(() => {
    if (loadError) {
      showToast(loadError, "error");
    }
  }, [loadError, showToast]);

  // Enlace corto: la config de equipos vive en tournament_public_config (Supabase). El hash #teams= era un respaldo; los enlaces viejos con hash siguen siendo leídos en PublicTournamentView.
  const generatePublicLink = (
    tournamentId: string,
    _teamConfig?: { teamNames: string[]; pairToTeam: Record<string, number> } | null
  ) => {
    const baseUrl = window.location.origin;
    return `${baseUrl}/public/${tournamentId}`;
  };

  const copyPublicLink = async (
    tournamentId: string,
    teamConfig?: { teamNames: string[]; pairToTeam: Record<string, number> } | null
  ) => {
    try {
      // Persistir en Supabase antes de copiar: el enlace ya no lleva #teams=; la vista pública lee tournament_public_config.
      if (teamConfig?.teamNames?.length && teamConfig?.pairToTeam) {
        await upsertTournamentPublicConfig(tournamentId, "teams", teamConfig);
      }
      const publicLink = generatePublicLink(tournamentId, teamConfig);
      const { buildSharePublicOgUrlFromPlayUrl } = await import(
        "./lib/retaAbierta/shareOgUrl"
      );
      const shareLink =
        buildSharePublicOgUrlFromPlayUrl(publicLink) || publicLink;
      await navigator.clipboard.writeText(shareLink);
      showToast("¡Enlace público copiado al portapapeles!", "success");
    } catch (err) {
      showToast("Error al copiar el enlace", "error");
    }
  };

  // Handlers
  const handleStartTournament = (opts: {
    format: "roundRobin" | "teams";
    teamsCount?: number;
    teamNames?: string[];
    pairToTeam?: Record<string, number>;
    teamLogos?: (string | null)[];
    dynamicLineups?: { enabled: boolean; totalRounds: number };
  }) => {
    return startTournament(selectedTournament!, pairs, user?.id || "", opts);
  };
  const handleReset = () => resetTournament(selectedTournament!, pairs);
  const handleShowWinner = async () => {
    const isDesktop =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 640px)").matches;
    const teamConfig = selectedTournament
      ? await loadTeamConfigForTournament(selectedTournament)
      : null;
    const isTeamsFormat = Boolean(
      teamConfig || selectedTournament?.format === "teams"
    );
    const skipViewChange = isDesktop && !isTeamsFormat;
    const tournamentForCalc =
      teamConfig && selectedTournament
        ? {
            ...selectedTournament,
            format: "teams" as const,
            team_config: teamConfig,
          }
        : selectedTournament ?? undefined;

    await calculateAndShowWinner(pairs, matches, setCurrentView, {
      tournament: tournamentForCalc,
      skipViewChange,
    });

    if (skipViewChange) {
      requestAnimationFrame(() => {
        document
          .getElementById("reta-winner-celebrate")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };
  const handleHideWinner = () => hideWinnerScreen(setCurrentView);

  const handleBackToHome = () => {
    setSelectedTournament(null);
    setPairs([]);
    setMatches([]);
    setError("");
    setCurrentView("main");
    navigateToAppHome();
    setForceRefresh(0);
    setShowDebugInfo(false);
  };

  // Computed values
  const matchesByRound = matches.reduce((acc, match) => {
    const round = match.round || 1;
    if (!acc[round]) acc[round] = [];
    acc[round].push(match);
    return acc;
  }, {} as Record<number, any[]>);

  const sortedPairs = useMemo(() => {
    return [...pairs].sort((a, b) => {
      const nameA = `${a.player1_name}/${a.player2_name}`;
      const nameB = `${b.player1_name}/${b.player2_name}`;
      return nameA.localeCompare(nameB);
    });
  }, [pairs]);

  const isTournamentFinished = useMemo(() => {
    void championshipRevision;
    return isRoundRobinTournamentComplete(matches, selectedTournament);
  }, [matches, selectedTournament, championshipRevision]);

  const winner = useMemo(() => {
    if (winningTeamName) return null;
    if (selectedTournament && resolveEffectiveTeamConfig(selectedTournament)) {
      return null;
    }
    return (
      tournamentWinner?.pair || (sortedPairs.length > 0 ? sortedPairs[0] : null)
    );
  }, [winningTeamName, selectedTournament, tournamentWinner, sortedPairs]);

  useEffect(() => {
    if (!isTournamentFinished || !selectedTournament) {
      return;
    }

    let cancelled = false;

    void (async () => {
      const teamConfig = await loadTeamConfigForTournament(selectedTournament);
      if (cancelled) return;

      const tournamentForCalc =
        teamConfig != null
          ? {
              ...selectedTournament,
              format: "teams" as const,
              team_config: teamConfig,
            }
          : selectedTournament;

      if (teamConfig) {
        if (tournamentWinner || !winningTeamName) {
          await calculateAndShowWinner(pairs, matches, () => {}, {
            tournament: tournamentForCalc,
            skipViewChange: true,
          });
        }
        return;
      }

      if (tournamentWinner || winningTeamName) {
        return;
      }

      await calculateAndShowWinner(pairs, matches, () => {}, {
        tournament: tournamentForCalc,
        skipViewChange: true,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isTournamentFinished,
    selectedTournament,
    tournamentWinner,
    winningTeamName,
    pairs,
    matches,
    calculateAndShowWinner,
  ]);

  const isTorneoExpressPublic =
    currentView === "torneo-express" && isTorneoExpressPublicPath(appPathname);

  const isLigaPublic =
    currentView === "liga" && isLigaPublicPath(appPathname);

  const isDuelo2v2Public =
    currentView === "duelo-2v2" && isDuelo2v2PublicPath(appPathname);

  const isJugadoresPublic =
    currentView === "jugadores" && isJugadoresPublicPath(appPathname);
  const isRetaAbiertaPublic =
    currentView === "reta-abierta" && isRetaAbiertaPublicPath(appPathname);
  const retaAbiertaSlug = isRetaAbiertaPublic
    ? parseRetaAbiertaSlugFromPath(appPathname)
    : null;

  const isRivieraCam = currentView === "rivieracam";

  const isPublicSpectatorView =
    currentView === "public" ||
    currentView === "public-americano" ||
    currentView === "public-vista-publica-americano" ||
    isTorneoExpressPublic ||
    isLigaPublic ||
    isDuelo2v2Public ||
    isJugadoresPublic ||
    isRetaAbiertaPublic ||
    isRivieraCam;

  // Document branding: invitaciones → madre suave (sin wipe de caché premium).
  // Ranking del propio club → conservar PCS en <html> (scope también pinta).
  // Al volver a Inicio → apply sync ANTES del paint (useLayoutEffect) para
  // cero flash Riviera. Incidente PCS Ranking→Home 2026-08-08.
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;

    const pathname = window.location.pathname;
    const intent = resolveDocumentBrandingIntent({
      pathname,
      userId: user?.id,
      isPublicSpectatorView,
      isJugadoresPublic,
      shouldKeepMotherPath: shouldKeepDocumentMotherBrand(pathname),
      pathOrganizadorId: getPublicOrganizadorIdFromPath(pathname),
    });

    if (intent.action === "mother-preserve-cache") {
      applyDocumentMotherBrandPreservingCache();
      debugLog("[branding] App.document:mother-preserve-cache", { pathname });
      return;
    }

    if (intent.action === "organizer-sync") {
      applyBrandingSyncForOrganizador(intent.organizadorId);
      void resolveAndApplyBranding(intent.organizadorId);
      debugLog("[branding] App.document:organizer-sync", {
        pathname,
        orgId: intent.organizadorId,
      });
    }
  }, [isPublicSpectatorView, isJugadoresPublic, user?.id, appPathname]);

  const showMobileAppNav =
    !authLoading &&
    Boolean(user) &&
    !isStudentOnly &&
    shouldShowMobileAppNavigation({
      pathname: appPathname,
      currentView,
      hasUser: Boolean(user),
      isPublicSpectatorView,
      userOrganizadorId: user?.id,
    });

  const isAdminShell =
    currentView === "admin-dashboard" ||
    currentView === "admin-user" ||
    currentView === "admin-login" ||
    currentView === "admin-dev-player-debug";

  const appShellClass = [
    "App",
    isPublicSpectatorView
      ? "App--public-full-width ro-public-view ro-surface-dark"
      : "",
    isAdminShell ? "App--admin ro-surface-dark" : "",
    isJugadoresPublic ? "App--jugadores-public" : "",
    currentView === "legal" ? "App--legal" : "",
    isRivieraCam ? "App--rivieracam" : "",
    showMobileAppNav ? "has-mobile-app-navigation" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const isTorneoExpressInicioPublic =
    isTorneoExpressPublic &&
    parseTorneoExpressPath(appPathname).kind === "inicio";

  const showPublicFullscreenButton =
    isPublicSpectatorView &&
    !isRetaAbiertaPublic &&
    !isJugadoresPublic &&
    !isRivieraCam &&
    !isTorneoExpressInicioPublic &&
    (!isLigaPublic || isLigaPublicFullscreenPath(appPathname));

  return (
    <div className={appShellClass}>
      {showPublicFullscreenButton ? <PublicFullscreenButton /> : null}
      <ProtectedRoute>
        {/* Solo mostrar UserHeader cuando NO estemos en vista pública NI en admin */}
        {currentView !== "public" &&
          currentView !== "login" &&
          currentView !== "public-americano" &&
          currentView !== "public-vista-publica-americano" &&
          !isTorneoExpressPublic &&
          !isLigaPublic &&
          !isDuelo2v2Public &&
          !isJugadoresPublic &&
          !isRetaAbiertaPublic &&
          !isRivieraCam &&
          currentView !== "admin-login" &&
          currentView !== "admin-dashboard" &&
          currentView !== "admin-user" && <UserHeader />}

        {currentView === "rivieracam" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <RivieraCamPage />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "torneo-express" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <TorneoExpressRouter key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "liga" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <LigaRouter key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "duelo-2v2" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <Duelo2v2Router key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "jugadores" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <JugadoresRouter key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "rewards" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <RewardsRouter key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "coaching" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <CoachingRouter key={appPathname} pathname={appPathname} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "reta-abierta" && retaAbiertaSlug && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <RetaAbiertaPublicPage key={retaAbiertaSlug} slug={retaAbiertaSlug} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "login" && user && (
          <div className="loading-container" role="status" aria-live="polite">
            <div className="loading-spinner">
              <div className="spinner" />
              <p>Abriendo AppRiviera…</p>
            </div>
          </div>
        )}

        {currentView === "legal" && <PrivacidadTerminosPage />}

        {currentView === "main" && !isAmericanoRoute && (
          <ErrorBoundary>
            <>
            {restoringRetaFromUrl && retaIdFromPath && !selectedTournament ? (
              <div className="loading-container">
                <div className="loading-spinner">
                  <div className="spinner" />
                  <p>⏳ Cargando reta…</p>
                </div>
              </div>
            ) : (
            <MainLayout
              selectedTournament={selectedTournament}
              onTournamentSelect={handleTournamentSelect}
              loading={loading || actionLoading}
              userId={user?.id}
              pairs={pairs}
              matches={matches}
              pairStats={pairStats}
              matchesByRound={matchesByRound}
              showPlayerManager={showPlayerManager}
              setShowPlayerManager={setShowPlayerManager}
              showPairManager={showPairManager}
              setShowPairManager={setShowPairManager}
              showTournamentStatus={showTournamentStatus}
              setShowTournamentStatus={setShowTournamentStatus}
              showDebugInfo={showDebugInfo}
              setShowDebugInfo={setShowDebugInfo}
              selectedPlayers={selectedPlayers}
              setSelectedPlayers={setSelectedPlayers}
              error={error}
              setError={setError}
              addPair={addPair}
              isCreatingPair={isCreatingPair}
              updatePairPlayers={updatePairPlayers}
              deletePair={deletePair}
              swapPlayers={swapPlayers}
              onReset={handleReset}
              loadTournamentData={() =>
                selectedTournament && loadTournamentData(selectedTournament)
              }
              setForceRefresh={setForceRefresh}
              forceRefresh={forceRefresh}
              onMatchUpdated={(updated) => {
                setMatches((prev) =>
                  prev.map((m) =>
                    m.id === updated.id ? { ...m, ...updated } : m
                  )
                );
              }}
              onStartTournament={handleStartTournament}
              onCopyPublicLink={copyPublicLink}
              generatePublicLink={generatePublicLink}
              isTournamentFinished={isTournamentFinished}
              winner={winner}
              tournamentWinner={tournamentWinner}
              winningTeamName={winningTeamName}
              winningTeamStats={winningTeamStats}
              onShowWinnerScreen={handleShowWinner}
              onBackToHome={handleBackToHome}
              onTournamentPatched={(t) => {
                setSelectedTournament((prev) => {
                  if (!prev || prev.id !== t.id) return t;
                  return { ...prev, ...t };
                });
              }}
            />
            )}
            </>
          </ErrorBoundary>
        )}

        {currentView === "americano-dinamico" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <AmericanoDinamicoScreen
            tournamentId={americanoTournamentId}
            userId={americanoUserId ?? user?.id ?? undefined}
            onTournamentStatusChange={(updates) => {
              if (!americanoTournamentId) return;
              setSelectedTournament((prev) => {
                if (!prev || prev.id !== americanoTournamentId) return prev;
                return { ...prev, ...updates };
              });
              if (updates.is_finished) {
                setForceRefresh((n) => n + 1);
              }
            }}
          />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "public" && publicTournamentId && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <PublicTournamentView tournamentId={publicTournamentId} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "public-americano" && publicAmericanoTournamentId && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <PublicAmericanoView tournamentId={publicAmericanoTournamentId} />
            </Suspense>
          </ErrorBoundary>
        )}

        {currentView === "public-vista-publica-americano" &&
          publicAmericanoBoardTournamentId && (
            <ErrorBoundary>
              <Suspense fallback={<LoadingFallback />}>
                <PublicAmericanoResultsBoard
                  tournamentId={publicAmericanoBoardTournamentId}
                />
              </Suspense>
            </ErrorBoundary>
          )}

        {currentView === "auth-callback" && (
          <AuthCallback
            onSuccess={(destination) => {
              if (destination && destination !== "/") {
                navigateAppTo(destination);
              } else {
                setCurrentView("main");
              }
            }}
          />
        )}

        {currentView === "auth-reset-password" && <ResetPasswordPage />}

        {currentView === "winner" && (
          <WinnerScreen
            isVisible={showWinnerScreen}
            winner={winner}
            tournamentWinner={tournamentWinner}
            winningTeamName={winningTeamName}
            winningTeamStats={winningTeamStats}
            userId={user?.id}
            torneoNombre={selectedTournament?.name}
            onBackToManager={handleHideWinner}
          />
        )}

        {currentView === "admin-dashboard" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
            <AdminRoute
              onUnauthorized={() => {
                window.history.replaceState({}, "", "/");
                setCurrentView("main");
              }}
            >
              <AdminDashboard />
            </AdminRoute>
            </Suspense>
          </ErrorBoundary>
        )}
        {currentView === "admin-dev-player-debug" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <AdminRoute
                onUnauthorized={() => {
                  window.history.replaceState({}, "", "/");
                  setCurrentView("main");
                }}
              >
                <AdminPlayerDebugPage />
              </AdminRoute>
            </Suspense>
          </ErrorBoundary>
        )}
        {currentView === "admin-user" && (
          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
            <AdminRoute
              onUnauthorized={() => {
                window.history.replaceState({}, "", "/");
                setCurrentView("main");
              }}
            >
              <AdminUserManagePage
                userId={parseAdminUserIdFromPath(appPathname) ?? ""}
              />
            </AdminRoute>
            </Suspense>
          </ErrorBoundary>
        )}
      </ProtectedRoute>

      <ModernToast
        message={toast.message}
        type={toast.type}
        isVisible={toast.isVisible}
        onClose={hideToast}
        duration={4000}
      />

      {showMobileAppNav ? <MobileAppNavigation pathname={appPathname} /> : null}
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      <UserProvider>
        <AccountFeaturesProvider>
          <AdminProvider>
            <ClubExperienceProvider>
              <BrandingDegradedBanner />
              <BrandingTransitionGate>
                <AppContent />
              </BrandingTransitionGate>
            </ClubExperienceProvider>
          </AdminProvider>
        </AccountFeaturesProvider>
      </UserProvider>
    </ThemeProvider>
  );
}

export default App;
