import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { supabase } from "../../lib/supabaseClient";
import { navigateAppTo } from "../../lib/appRouting";
import {
  accountSwitchPending,
  cardPath,
  cardRouteEnabled,
  clearAccountSwitch,
  currentSession,
  isRivieraId,
  isStandalone,
  lastRid,
  openPath,
  profilePath,
  rememberRid,
} from "../wallet/session";
import { PadelCourtIllustration } from "./PadelCourtIllustration";
import { HomeInstall } from "./HomeInstall";
import "./PublicRivieraIdLanding.css";

const NOT_FOUND_MESSAGE =
  "No encontramos un perfil público con ese Riviera ID";
const CONNECTION_ERROR_MESSAGE =
  "No pudimos conectarnos para consultar ese Riviera ID. Verifica tu conexión e intenta nuevamente.";
const CARD_ID_REQUIRED_MESSAGE =
  "Escribe tu Riviera ID para acceder a Riviera Privileges.";
const SPACE_ID_INVALID_MESSAGE =
  "Escribe un Riviera ID válido, por ejemplo RIV-00000011.";
const SESSION_RECHECK_MS = 30000;
const CHROME_COLOR = "#000000";

export function normalizeRivieraIdInput(raw: string): string {
  return raw.trim().toUpperCase();
}

export const PublicRivieraIdLanding: React.FC = () => {
  const [pending] = useState(accountSwitchPending);
  const changingId = pending === "switch";
  const [rivieraIdInput, setRivieraIdInput] = useState(() => pending ? "" : lastRid() ?? "");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [standalone] = useState(isStandalone);
  const [autoEntry] = useState(
    () => {
      if (window.location.pathname !== "/" || pending) return false;
      const navigation = performance.getEntriesByType?.("navigation")[0] as
        PerformanceNavigationTiming | undefined;
      return navigation?.type !== "back_forward";
    }
  );
  const [booting, setBooting] = useState(autoEntry);
  const [sessionRid, setSessionRid] = useState<string | null>(null);
  const resumeRid = changingId ? null : sessionRid;
  const [sessionFailed, setSessionFailed] = useState(false);
  const checkedAt = useRef(0);
  const checking = useRef(false);
  const mounted = useRef(false);
  const [mode, setMode] = useState<"profile" | "space">(changingId ? "space" : "profile");
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    const prevTheme = meta?.getAttribute("content") ?? null;
    root.dataset.chrome = "dark";
    meta?.setAttribute("content", CHROME_COLOR);
    return () => {
      delete root.dataset.chrome;
      if (meta && prevTheme !== null) meta.setAttribute("content", prevTheme);
    };
  }, []);

  const checkSession = useCallback(
    async (entry: boolean) => {
      if (checking.current) return;
      checking.current = true;
      checkedAt.current = Date.now();
      let failed = false;
      let owner: string | null = null;
      try {
        owner = await currentSession();
      } catch {
        failed = true;
      }
      checking.current = false;
      if (!mounted.current) return;
      setSessionFailed(failed && standalone);
      setSessionRid(owner);
      const redirect = entry && window.location.pathname === "/";
      if (redirect && owner) {
        openPath(cardPath(owner), true);
        return;
      }
      // Un fallo de red no confirma que la sesión anterior haya caducado.
      const saved = redirect && !(standalone && failed) ? lastRid() : null;
      if (saved) {
        const path = standalone && cardRouteEnabled() ? cardPath(saved) : profilePath(saved);
        openPath(path, true);
        return;
      }
      setBooting(false);
    },
    [standalone]
  );

  useEffect(() => {
    mounted.current = true;
    clearAccountSwitch();
    void checkSession(autoEntry);
    const revisit = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - checkedAt.current >= SESSION_RECHECK_MS
      )
        void checkSession(false);
    };
    document.addEventListener("visibilitychange", revisit);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", revisit);
    };
  }, [checkSession, autoEntry]);

  const openCard = () => {
    const typed = normalizeRivieraIdInput(rivieraIdInput);
    if (!isRivieraId(typed)) {
      setErrorMessage(typed ? SPACE_ID_INVALID_MESSAGE : CARD_ID_REQUIRED_MESSAGE);
      inputRef.current?.focus();
      return;
    }
    openPath(cardPath(typed));
  };

  const enterSpaceMode = () => {
    if (resumeRid) {
      openPath(cardPath(resumeRid));
      return;
    }
    setErrorMessage(null);
    setMode("space");
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const space = mode === "space";

  if (booting)
    return (
      <main className="rpl-boot" role="status" aria-live="polite">
        <img src="/logo-riviera.png" alt="" width={44} height={44} />
        <span>Cargando Riviera Privileges…</span>
      </main>
    );

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;
    if (resumeRid) {
      openPath(cardPath(resumeRid));
      return;
    }
    if (space) {
      openCard();
      return;
    }

    const normalized = normalizeRivieraIdInput(rivieraIdInput);
    if (!normalized) {
      setErrorMessage(NOT_FOUND_MESSAGE);
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      // Misma resolución que la ficha pública: identidad activa por Riviera ID.
      // No exige visible_publico (eso solo afecta listados/ranking).
      const { data, error } = await supabase.rpc(
        "resolve_public_player_identity",
        { p_jugador_id: null, p_riviera_id: normalized }
      );

      if (error) {
        setErrorMessage(CONNECTION_ERROR_MESSAGE);
        setLoading(false);
        return;
      }

      const rows = Array.isArray(data) ? data : [];
      const first = rows[0] as
        | {
            canonical_jugador_id?: unknown;
            anchor_jugador_id?: unknown;
          }
        | undefined;
      const jugadorId = String(
        first?.canonical_jugador_id ?? first?.anchor_jugador_id ?? ""
      ).trim();
      if (!jugadorId) {
        setErrorMessage(NOT_FOUND_MESSAGE);
        setLoading(false);
        return;
      }

      rememberRid(normalized);
      navigateAppTo(`/ranking/jugador/${encodeURIComponent(normalized)}`);
    } catch {
      setErrorMessage(CONNECTION_ERROR_MESSAGE);
      setLoading(false);
    }
  };

  return (
    <main className="rpl-page">
      <div className="rpl-shell">
        <section className="rpl-content" aria-labelledby="rpl-heading">
          <div className="rpl-brand-block">
            <img
              src="/logo-riviera.png"
              alt="Riviera Open"
              className="rpl-logo"
              width={52}
              height={52}
            />

            <header className="rpl-header">
              <h1 id="rpl-heading" className="rpl-title">
                Riviera Open
              </h1>
              <p className="rpl-tagline">Elevando el nivel del pádel.</p>
              <p className="rpl-subtitle">
                {space
                  ? "Ingresa tu Riviera ID para entrar a Mi Espacio."
                  : "Ingresa tu Riviera ID para consultar tu perfil y tu ranking."}
              </p>
            </header>
          </div>

          <form className="rpl-form" onSubmit={handleSubmit} noValidate>
            <div className="rpl-field">
              <label className="rpl-label" htmlFor="riviera-id-input">
                Riviera ID
              </label>
              <input
                id="riviera-id-input"
                ref={inputRef}
                name="rivieraId"
                type="text"
                className="rpl-input"
                value={rivieraIdInput}
                onChange={(e) => {
                  setRivieraIdInput(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="RIV-00000011"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                disabled={loading}
                aria-invalid={errorMessage ? "true" : "false"}
                aria-describedby={errorMessage ? "riviera-id-error" : undefined}
              />

              {errorMessage && (
                <p
                  id="riviera-id-error"
                  className="rpl-error"
                  role="alert"
                >
                  {errorMessage}
                </p>
              )}
            </div>

            {resumeRid || space ? (
              <button
                type="submit"
                className="rpl-submit"
                disabled={loading}
              >
                Ingresar a Mi Espacio
              </button>
            ) : (
              <>
                <button
                  type="submit"
                  className="rpl-submit"
                  disabled={loading}
                >
                  {loading ? "Consultando…" : "Ver mi perfil"}
                </button>
                <button
                  type="button"
                  className="rpl-secondary"
                  disabled={loading}
                  onClick={enterSpaceMode}
                >
                  Ingresar a Mi Espacio
                </button>
              </>
            )}
            {space && !resumeRid && (
              <button
                type="button"
                className="rpl-back"
                onClick={() => {
                  setErrorMessage(null);
                  setMode("profile");
                }}
              >
                Mejor ver mi perfil público
              </button>
            )}
            {sessionRid && (
              <div className="rpl-session" role="status">
                <span>Tienes sesión activa como {sessionRid}.</span>
                <button
                  type="button"
                  onClick={() => openPath(cardPath(sessionRid))}
                >
                  Abrir mi Riviera Privileges
                </button>
              </div>
            )}
            {sessionFailed && (
              <div className="rpl-session" role="status">
                <span>No pudimos verificar tu sesión. Revisa tu conexión.</span>
                <button type="button" onClick={() => void checkSession(autoEntry)}>
                  Reintentar
                </button>
              </div>
            )}
          </form>
          <HomeInstall />
        </section>

        <div className="rpl-visual">
          <PadelCourtIllustration />
        </div>
      </div>
    </main>
  );
};
