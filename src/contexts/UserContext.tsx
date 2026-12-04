import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { User, Session, AuthChangeEvent } from "@supabase/supabase-js";
import {
  clearTenantBranding,
  getAppliedBranding,
  resolveAndApplyBranding,
} from "../branding/BrandingService";
import { shouldKeepDocumentMotherBrand } from "../branding/documentMotherBrandPath";
import { debugLog } from "../lib/debug/debugLog";
import {
  beginBrandingTransition,
  endBrandingTransition,
  getIsBrandingReady,
  type BrandingTransitionReason,
} from "../branding/brandingTransition";
import { supabase } from "../lib/supabaseClient";
import { AUTH_CONFIG, getAuthEmailRedirectUrl } from "../config/auth";
import {
  fetchMasterAdminByAuthId,
  navigateToAdminDashboard,
} from "../lib/admin/masterAdminAuth";
import {
  confirmSessionExit,
  normalizeAppPathname,
  resetProtectedPathToAppHome,
  PATH_SYNC_EVENT,
} from "../lib/appRouting";
import { shouldSilentSameUserAuthRefresh } from "./sessionAuthRefresh";

interface UserProfile {
  id: string;
  email: string;
  name: string;
  avatar_url?: string;
  created_at: string;
  updated_at: string;
}

interface UserContextType {
  user: User | null;
  userProfile: UserProfile | null;
  session: Session | null;
  loading: boolean;
  initError: string | null;
  retrySessionInit: () => Promise<void>;
  isStudentOnly: boolean;
  isCoachOnly: boolean;
  signUp: (
    email: string,
    password: string,
    name: string
  ) => Promise<{ error: any }>;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error: any }>;
  updatePassword: (password: string) => Promise<{ error: any }>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ error: any }>;
}

export const UserContext = createContext<UserContextType | undefined>(undefined);

interface UserProviderProps {
  children: React.ReactNode;
}

function resolveSessionTransitionReason(
  event: AuthChangeEvent | "init",
  previousUserId: string | null,
  nextUserId: string | null
): BrandingTransitionReason {
  if (!nextUserId) {
    return event === "init" ? "bootstrap" : "session-logout";
  }
  if (!previousUserId) {
    return event === "SIGNED_IN" ? "session-login" : "session-restore";
  }
  if (previousUserId !== nextUserId) return "user-change";
  return "session-restore";
}

function normalizeUserId(userId: string | null | undefined): string | null {
  const normalized = userId?.trim().toLowerCase();
  return normalized || null;
}

function brandingAlreadyAppliedForUser(userId: string): boolean {
  const applied = getAppliedBranding();
  return (
    normalizeUserId(applied?.organizadorId) === userId &&
    getIsBrandingReady()
  );
}

export const UserProvider: React.FC<UserProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [initAttempt, setInitAttempt] = useState(0);
  const userIdRef = useRef<string | null>(null);
  const applySessionGenerationRef = useRef(0);

  const fetchUserProfile = useCallback(async (userId: string, userEmail?: string, userName?: string) => {
    try {
      const { data, error } = await supabase
        .from("users")
        .select("*")
        .eq("id", userId)
        .single();

      if (error) {
        console.error("Error obteniendo perfil:", error);
        if (error.code === "PGRST116") {
          const { data: newProfile, error: createError } = await supabase
            .from("users")
            .insert({
              id: userId,
              email: userEmail || userId,
              name: userName || "Usuario",
            })
            .select()
            .single();

          if (createError) {
            console.error("Error creando perfil:", createError);
            return;
          }

          setUserProfile(newProfile);
        }
        return;
      }

      setUserProfile(data);
    } catch (error) {
      console.error("Error obteniendo perfil:", error);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const applySession = async (
      nextSession: Session | null,
      event: AuthChangeEvent | "init"
    ) => {
      const generation = ++applySessionGenerationRef.current;
      const nextUserId = normalizeUserId(nextSession?.user?.id);
      const previousUserId = userIdRef.current;
      const reason = resolveSessionTransitionReason(
        event,
        previousUserId,
        nextUserId
      );

      if (event === "init" && !nextUserId && getIsBrandingReady()) {
        setSession(null);
        setUser(null);
        setUserProfile(null);
        userIdRef.current = null;
        setLoading(false);
        debugLog("[branding] UserContext.applySession:skip-init-anonymous", {});
        return;
      }

      // Mismo usuario (TOKEN_REFRESHED / restore al volver de pestaña): no
      // desmontar UI. /rivieracam pone appliedBranding=null (madre) y antes
      // eso forzaba beginBrandingTransition → BrandingTransitionGate null.
      if (
        nextSession?.user &&
        shouldSilentSameUserAuthRefresh({
          event,
          previousUserId,
          nextUserId,
          reason,
        })
      ) {
        if (!isMounted || generation !== applySessionGenerationRef.current) {
          return;
        }
        setSession(nextSession);
        setUser(nextSession.user);
        userIdRef.current = nextUserId;
        setLoading(false);
        debugLog("[branding] UserContext.applySession:silent-same-user", {
          event,
          orgId: nextUserId,
        });
        return;
      }

      if (
        event === "init" &&
        nextUserId &&
        nextSession?.user &&
        brandingAlreadyAppliedForUser(nextUserId)
      ) {
        const masterAdminEarly = await fetchMasterAdminByAuthId(nextUserId);
        if (!masterAdminEarly) {
          const isCoachOnly = nextSession.user.user_metadata?.account_type === "COACH_ONLY";
          if (isCoachOnly) {
            clearTenantBranding();
          }
          setSession(nextSession);
          setUser(nextSession.user);
          userIdRef.current = nextUserId;
          setLoading(false);
          fetchUserProfile(
            nextSession.user.id,
            nextSession.user.email,
            nextSession.user.user_metadata?.name
          );
          const atAppHome =
            typeof window !== "undefined" &&
            normalizeAppPathname(window.location.pathname) === "/";
          if (isCoachOnly && atAppHome) {
            window.history.replaceState({}, "", "/coaching/mi-espacio");
            window.dispatchEvent(new PopStateEvent("popstate"));
            window.dispatchEvent(new Event(PATH_SYNC_EVENT));
          }
          debugLog("[branding] UserContext.applySession:skip-init-restored", {
            orgId: nextUserId,
            isCoachOnly,
          });
          return;
        }
      }

      setLoading(true);
      const skipVisualTransition =
        (reason === "bootstrap" || reason === "session-restore") &&
        !!nextUserId &&
        brandingAlreadyAppliedForUser(nextUserId);
      if (!skipVisualTransition) {
        beginBrandingTransition(reason);
      }

      debugLog("[branding] UserContext.applySession:start", {
        event,
        reason,
        orgId: nextUserId,
        previousOrgId: previousUserId,
      });

      try {
        if (nextUserId && nextSession?.user) {
          if (
            previousUserId &&
            previousUserId !== nextUserId &&
            (event === "SIGNED_IN" || event === "USER_UPDATED")
          ) {
            resetProtectedPathToAppHome();
          }

          const masterAdmin = await fetchMasterAdminByAuthId(nextUserId);
          if (masterAdmin) {
            clearTenantBranding();
            if (!isMounted || generation !== applySessionGenerationRef.current) {
              return;
            }

            setSession(nextSession);
            setUser(nextSession.user);
            userIdRef.current = nextUserId;
            fetchUserProfile(
              nextSession.user.id,
              nextSession.user.email,
              nextSession.user.user_metadata?.name
            );

            const adminPath =
              typeof window !== "undefined"
                ? normalizeAppPathname(window.location.pathname)
                : "/";
            if (
              (adminPath === "/" || adminPath === "/login") &&
              (event === "SIGNED_IN" || event === "init")
            ) {
              navigateToAdminDashboard();
            }
          } else {
            const isCoachOnly =
              nextSession.user.user_metadata?.account_type === "COACH_ONLY" ||
              nextSession.user.app_metadata?.account_type === "COACH_ONLY" ||
              nextSession.user.app_metadata?.role === "coach";
            const isStudentOnly =
              nextSession.user.user_metadata?.account_type === "STUDENT_ONLY" ||
              nextSession.user.app_metadata?.account_type === "STUDENT_ONLY" ||
              nextSession.user.app_metadata?.role === "student";

            const path =
              typeof window !== "undefined" ? window.location.pathname : "/";
            if (isCoachOnly || isStudentOnly || shouldKeepDocumentMotherBrand(path)) {
              clearTenantBranding();
              debugLog("[branding] UserContext.applySession:restricted-or-mother-path", {
                orgId: nextUserId,
                isCoachOnly,
                isStudentOnly,
                path,
              });
            } else {
              const branding = await resolveAndApplyBranding(nextUserId);
              if (!isMounted || generation !== applySessionGenerationRef.current) {
                return;
              }

              debugLog("[branding] UserContext.applySession:branding-ready", {
                orgId: nextUserId,
                brandingKey: branding.brandingKey,
              });
            }

            if (!isMounted || generation !== applySessionGenerationRef.current) {
              return;
            }

            setSession(nextSession);
            setUser(nextSession.user);
            userIdRef.current = nextUserId;
            fetchUserProfile(
              nextSession.user.id,
              nextSession.user.email,
              nextSession.user.user_metadata?.name
            );

            const normalizedPath =
              typeof window !== "undefined"
                ? normalizeAppPathname(window.location.pathname)
                : "/";
            const atAppHome = normalizedPath === "/";
            const atLogin = normalizedPath === "/login";
            const atStudentAccess = normalizedPath.startsWith("/coaching/acceso-alumno");
            const hasStudentActivationToken =
              typeof window !== "undefined" &&
              new URLSearchParams(window.location.search).has("token");

            if (
              isCoachOnly &&
              (atAppHome || atLogin) &&
              (event === "SIGNED_IN" || event === "init")
            ) {
              window.history.replaceState({}, "", "/coaching/mi-espacio");
              window.dispatchEvent(new PopStateEvent("popstate"));
              window.dispatchEvent(new Event(PATH_SYNC_EVENT));
            } else if (
              isStudentOnly &&
              (atAppHome || atLogin || (atStudentAccess && !hasStudentActivationToken)) &&
              (event === "SIGNED_IN" || event === "init")
            ) {
              window.history.replaceState({}, "", "/coaching/mi-coaching");
              window.dispatchEvent(new PopStateEvent("popstate"));
              window.dispatchEvent(new Event(PATH_SYNC_EVENT));
            }
          }
        } else {
          clearTenantBranding();
          if (!isMounted || generation !== applySessionGenerationRef.current) {
            return;
          }

          setSession(null);
          setUser(null);
          setUserProfile(null);
          userIdRef.current = null;

          if (event === "SIGNED_OUT") {
            resetProtectedPathToAppHome();
          }
        }
      } finally {
        if (isMounted && generation === applySessionGenerationRef.current) {
          if (!skipVisualTransition) {
            endBrandingTransition(reason);
          }
          setLoading(false);
          debugLog("[branding] UserContext.applySession:done", {
            orgId: nextUserId,
            event,
          });
        }
      }
    };

    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession }, error: sessionError }) => {
        if (!isMounted) return;
        if (sessionError) {
          setInitError(
            "No pudimos verificar tu sesión. Revisa tu conexión e intenta nuevamente."
          );
          endBrandingTransition("bootstrap");
          setLoading(false);
          return;
        }
        setInitError(null);
        void applySession(initialSession, "init");
      })
      .catch(() => {
        if (!isMounted) return;
        setInitError(
          "No pudimos inicializar AppRiviera. Revisa tu conexión e intenta nuevamente."
        );
        endBrandingTransition("bootstrap");
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      setInitError(null);
      void applySession(nextSession, event);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [fetchUserProfile, initAttempt]);

  const retrySessionInit = useCallback(async () => {
    setInitError(null);
    setLoading(true);
    setInitAttempt((n) => n + 1);
  }, []);

  const signUp = async (_email: string, _password: string, _name: string) => {
    return {
      error: new Error(
        "El registro público no está habilitado. Solo cuentas autorizadas pueden iniciar sesión."
      ),
    };
  };

  const signIn = async (email: string, password: string) => {
    try {
      setLoading(true);
      beginBrandingTransition("session-login");

      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        endBrandingTransition("session-login");
        setLoading(false);
        return { error };
      }

      return { error: null };
    } catch (error) {
      endBrandingTransition("session-login");
      setLoading(false);
      return { error };
    }
  };

  const signOut = async () => {
    // Pantallas con cambios sin guardar piden confirmación ANTES de cerrar la sesión.
    // Sin guardas registradas resuelve de inmediato y el flujo es idéntico al anterior.
    if (!(await confirmSessionExit())) return;

    try {
      setLoading(true);
      beginBrandingTransition("session-logout");

      const { error } = await supabase.auth.signOut();
      if (error) {
        endBrandingTransition("session-logout");
        setLoading(false);
        console.error("Error al cerrar sesión:", error);
        throw error;
      }

      resetProtectedPathToAppHome();
    } catch (error) {
      console.error("Error al cerrar sesión:", error);
      throw error;
    }
  };

  const requestPasswordReset = async (email: string) => {
    try {
      const redirectTo = getAuthEmailRedirectUrl(
        AUTH_CONFIG.PASSWORD_RESET_REDIRECT
      );
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo }
      );
      return { error: error ?? null };
    } catch (error) {
      return { error };
    }
  };

  const updatePassword = async (password: string) => {
    try {
      const { error } = await supabase.auth.updateUser({ password });
      return { error: error ?? null };
    } catch (error) {
      return { error };
    }
  };

  const updateProfile = async (updates: Partial<UserProfile>) => {
    if (!user) {
      return { error: new Error("No user logged in") };
    }

    try {
      const { data, error } = await supabase
        .from("users")
        .update(updates)
        .eq("id", user.id)
        .select()
        .single();

      if (error) {
        return { error };
      }

      setUserProfile(data);
      return { error: null };
    } catch (error) {
      return { error };
    }
  };

  const isCoachOnly = Boolean(
    user?.user_metadata?.account_type === "COACH_ONLY" ||
    user?.app_metadata?.account_type === "COACH_ONLY" ||
    user?.app_metadata?.role === "coach"
  );

  const isStudentOnly = Boolean(
    user?.user_metadata?.account_type === "STUDENT_ONLY" ||
    user?.app_metadata?.account_type === "STUDENT_ONLY" ||
    user?.app_metadata?.role === "student"
  );

  const value = {
    user,
    userProfile,
    session,
    loading,
    initError,
    retrySessionInit,
    isStudentOnly,
    isCoachOnly,
    signUp,
    signIn,
    signOut,
    requestPasswordReset,
    updatePassword,
    updateProfile,
  };

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};
