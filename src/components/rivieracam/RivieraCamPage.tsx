import React, { useCallback, useEffect, useState } from "react";
import {
  fetchRivieraCamSession,
  loginRivieraCam,
  logoutRivieraCam,
} from "../../lib/rivieracam/rivieracamApi";
import { PATH_SYNC_EVENT } from "../../lib/appRouting";
import { buildRivieraCamUrl } from "../../lib/rivieracam/navState";
import type {
  RivieraCamCommunityAvatar,
  RivieraCamPlayerPass,
} from "../../lib/rivieracam/types";
import { RivieraCamExperience } from "./RivieraCamExperience";
import "./rivieracam.css";
import { RivieraCamIntro } from "./RivieraCamIntro";

type Step = "welcome" | "authed";

export const RivieraCamPage: React.FC = () => (
  <>
    <RivieraCamIntro />
    <RivieraCamContent />
  </>
);

const RivieraCamContent: React.FC = () => {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [rivieraId, setRivieraId] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [playerPass, setPlayerPass] = useState<RivieraCamPlayerPass | null>(
    null
  );
  const [communityPlayers, setCommunityPlayers] = useState<
    RivieraCamCommunityAvatar[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const checkSession = useCallback(async (isCancelled?: () => boolean) => {
    setBootstrapping(true);
    setSessionError(null);
    try {
      // Solo localhost: atajo de revisión visual sin sesión real.
      const host =
        typeof window !== "undefined" ? window.location.hostname : "";
      const preview =
        (host === "localhost" || host === "127.0.0.1") &&
        new URLSearchParams(window.location.search).get("previewExperience") ===
          "1";
      if (preview) {
        if (!isCancelled?.()) {
          setDisplayName("Cam Jugador A");
          setPlayerPass({
            rivieraId: "RIV-00000011",
            fullName: "Cam Jugador A",
            handle: "Jugador",
            photoUrl: null,
            category: "5ta Fuerza",
            clubName: "Padelito Warehouse",
            rating: 3.45,
            clipsCount: 4,
            matchesCount: 12,
          });
          setCommunityPlayers([]);
          setStep("authed");
        }
        return;
      }
      const session = await fetchRivieraCamSession();
      if (isCancelled?.()) return;
      if (session.authenticated) {
        setDisplayName(session.displayName);
        setPlayerPass(session.playerPass ?? null);
        setCommunityPlayers(session.communityPlayers ?? []);
        setStep("authed");
        return;
      }
      if (session.networkError) {
        setSessionError(
          session.error ||
            "No se pudo validar tu sesión. Revisa tu conexión e intenta de nuevo."
        );
        return;
      }
      setStep("welcome");
    } catch {
      if (!isCancelled?.()) {
        setSessionError(
          "No se pudo validar tu sesión. Revisa tu conexión e intenta de nuevo."
        );
      }
    } finally {
      if (!isCancelled?.()) setBootstrapping(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void checkSession(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [checkSession]);

  const onEnter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await loginRivieraCam({ rivieraId, email });
      if (!res.ok) {
        setError(
          res.error ||
            "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro"
        );
        return;
      }
      setDisplayName(res.displayName || "Jugador");
      setPlayerPass(res.playerPass ?? null);
      setCommunityPlayers(res.communityPlayers ?? []);
      setStep("authed");
    } finally {
      setSubmitting(false);
    }
  };

  const onLogout = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await logoutRivieraCam();
      setDisplayName("");
      setPlayerPass(null);
      setCommunityPlayers([]);
      setStep("welcome");
      setError(null);
      if (typeof window !== "undefined") {
        const cleanUrl = buildRivieraCamUrl(
          {
            view: "clubs",
            clubId: null,
            courtId: null,
            cameraId: null,
            date: null,
            minutes: null,
          },
          window.location.search
        );
        window.history.replaceState({}, "", cleanUrl);
        window.dispatchEvent(new Event(PATH_SYNC_EVENT));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onSessionExpired = useCallback(() => {
    setDisplayName("");
    setPlayerPass(null);
    setCommunityPlayers([]);
    setStep("welcome");
    setError("Tu sesión expiró. Vuelve a entrar.");
  }, []);

  if (bootstrapping) {
    return (
      <div className="rcam">
        <div className="rcam__shell">
          <p className="rcam__status" role="status">
            Cargando…
          </p>
        </div>
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="rcam">
        <div className="rcam__shell">
          <div className="rcam__card">
            <h1 className="rcam__title">Riviera Cam</h1>
            <p className="rcam__error" role="alert">
              {sessionError}
            </p>
            <button
              type="button"
              className="rcam__btn rcam__btn--primary"
              onClick={() => void checkSession()}
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (step === "authed") {
    return (
      <RivieraCamExperience
        playerName={displayName || "Jugador"}
        playerPass={playerPass}
        communityPlayers={communityPlayers}
        onLogout={onLogout}
        onSessionExpired={onSessionExpired}
        loggingOut={submitting}
      />
    );
  }

  return (
    <div className="rcam rcam--welcome">
      <div className="rcam__shell">
        <header className="rcam__brand">
          <img
            className="rcam__logo-img"
            src="/logo-riviera.png"
            alt="Riviera Open"
            width={176}
            height={48}
          />
        </header>

        <form className="rcam__card" onSubmit={onEnter} noValidate>
          <h1 className="rcam__title">Bienvenido a Riviera Cam</h1>
          <p className="rcam__lead">
            Ingresa tu Riviera ID y el correo con el que te registraste en
            Riviera Open para acceder a las cámaras
          </p>

          <label className="rcam__field">
            <span className="rcam__label">Riviera ID</span>
            <input
              className="rcam__input"
              name="rivieraId"
              autoComplete="username"
              inputMode="text"
              placeholder="RIV-00000309"
              value={rivieraId}
              onChange={(e) => setRivieraId(e.target.value)}
              required
              disabled={submitting}
            />
          </label>

          <label className="rcam__field">
            <span className="rcam__label">Correo registrado</span>
            <input
              className="rcam__input"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={submitting}
            />
          </label>

          {error ? (
            <p className="rcam__error" role="alert">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            className="rcam__btn rcam__btn--primary"
            disabled={submitting}
          >
            {submitting ? "Entrando…" : "Entrar a Riviera Cam"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default RivieraCamPage;
