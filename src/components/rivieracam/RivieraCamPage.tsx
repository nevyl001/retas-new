import React, { useEffect, useState } from "react";
import {
  fetchRivieraCamSession,
  loginRivieraCam,
  logoutRivieraCam,
} from "../../lib/rivieracam/rivieracamApi";
import "./rivieracam.css";

type Step = "welcome" | "authed";

export const RivieraCamPage: React.FC = () => {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [step, setStep] = useState<Step>("welcome");
  const [rivieraId, setRivieraId] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await fetchRivieraCamSession();
        if (cancelled) return;
        if (session.authenticated) {
          setDisplayName(session.displayName);
          setStep("authed");
        }
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
      setStep("welcome");
      setError(null);
    } finally {
      setSubmitting(false);
    }
  };

  if (bootstrapping) {
    return (
      <div className="rcam">
        <div className="rcam__shell">
          <p className="rcam__status">Cargando…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rcam">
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

        {step === "welcome" ? (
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
        ) : null}

        {step === "authed" ? (
          <section className="rcam__card rcam__card--authed">
            <h1 className="rcam__title">Bienvenido, {displayName}</h1>
            <p className="rcam__lead">
              Tu acceso a Riviera Cam está verificado
            </p>
            <button
              type="button"
              className="rcam__btn rcam__btn--primary"
              onClick={onLogout}
              disabled={submitting}
            >
              {submitting ? "Cerrando…" : "Cerrar sesión"}
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
};

export default RivieraCamPage;
