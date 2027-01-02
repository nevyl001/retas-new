import React, { useState, useRef, useEffect } from "react";
import { Membership, View } from "./Membership";
import {
  DesktopCardGate,
  useIsDesktopCardViewport,
} from "./DesktopCardGate";
import {
  request,
  SessionRequired,
  walletError,
  AccessRestricted,
  IdentityMismatch,
} from "./client";
import {
  cardPath,
  currentSession,
  forgetRid,
  isInAppBrowser,
  isStandalone,
  markAccountSwitch,
  openPath,
  rememberRid,
} from "./session";
import "./wallet.css";
import "./membership.css";
export default function PlayerWallet({
  rivieraId,
  shortcut = false,
  variant = "default",
}: {
  rivieraId: string;
  shortcut?: boolean;
  variant?: "default" | "editorial";
}) {
  const editorial = variant === "editorial";
  const desktop = useIsDesktopCardViewport();
  const cardAccess = shortcut || isStandalone();
  const switching = useRef(false);
  const restricted = process.env.REACT_APP_RIVIERA_RESTRICTED === "true";
  const [invited, allow] = useState<boolean | null>(restricted ? null : true);
  const [statusPending, setStatusPending] = useState(true);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [otherRid, setOtherRid] = useState<string | null>(null);
  const [inApp] = useState(isInAppBrowser);
  const opener = useRef<HTMLButtonElement>(null);
  const launched = useRef(false);
  useEffect(() => {
    if (desktop || statusPending) return;
    if (invited && shortcut && !launched.current && opener.current) {
      launched.current = true;
      opener.current.click();
    }
  }, [desktop, invited, shortcut, statusPending]);
  const [open, setOpen] = useState(false);
  const [welcome, greet] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  const [code, setCode] = useState("");
  const [retryView, setRetryView] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"contact" | "otp" | "mismatch">("contact");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (desktop && shortcut) return;
    let live = true;
    generation.current++;
    launched.current = false;
    switching.current = false;
    greet(false);
    setView(null);
    setActive(false);
    setHasSession(null);
    setStatusPending(true);
    setStale(false);
    setUnavailable(false);
    setStatusFailed(false);
    setOtherRid(null);
    setRetryView(false);
    setLogoutPending(false);
    setMessage("");
    setCode("");
    setEmail("");
    setPhone("");
    setStep("contact");
    setCooldown(0);
    allow(restricted ? null : true);
    request<{ active: boolean; hasSession?: boolean }>({
      action: "status",
      rivieraId,
    })
      .then((v) => {
        if (live) {
          setActive(v.active);
          if (typeof v.hasSession === "boolean") setHasSession(v.hasSession);
          allow(true);
          setStatusPending(false);
          if (v.hasSession === false)
            currentSession()
              .then((owner) => {
                if (live && owner && owner !== rivieraId) setOtherRid(owner);
              })
              .catch(() => undefined);
        }
      })
      .catch((e) => {
        if (live) {
          if (restricted) {
            allow(false);
            setUnavailable(!(e instanceof AccessRestricted));
          } else if (!(e instanceof AccessRestricted)) {
            setStatusFailed(true);
          }
          setStatusPending(false);
        }
      });
    return () => {
      live = false;
    };
  }, [desktop, shortcut, rivieraId, restricted, statusAttempt]);
  useEffect(() => {
    if (!view || desktop) return;
    const current = generation.current;
    let latest = 0;
    let pending = false;
    let checkedAt = Date.now();
    const offline = () => {
      latest++;
      setStale(true);
    };
    const refresh = () => {
      if (document.hidden || busy || pending || !navigator.onLine) return;
      pending = true;
      checkedAt = Date.now();
      const attempt = ++latest;
      request<View>({ action: "compact", rivieraId })
        .then((v) => {
          if (
            current === generation.current &&
            attempt === latest &&
            v.card.rid === rivieraId
          ) {
            setStale(false);
            setView(v);
            setActive(v.state.selected);
          }
        })
        .catch((error) => {
          if (current !== generation.current || attempt !== latest) return;
          if (error instanceof SessionRequired) {
            setView(null);
            setHasSession(false);
          }
          else setStale(true);
        })
        .finally(() => {
          pending = false;
        });
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", refresh);
    const interval = setInterval(refresh, view.state.arrivals?.length ? 15000 : 60000);
    const revisit = () => {
      if (Date.now() - checkedAt >= 30000) refresh();
    };
    document.addEventListener("visibilitychange", revisit);
    return () => {
      latest++;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", refresh);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", revisit);
    };
  }, [desktop, rivieraId, view, busy]);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.hasAttribute("open")) {
      dialog.current.showModal?.();
    }
  }, [open]);
  useEffect(() => {
    if (desktop || (!open && !shortcut)) return;
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    const prevTheme = meta?.getAttribute("content") ?? null;
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    if (meta) meta.setAttribute("content", "#0B0B0E");
    document.documentElement.style.backgroundColor = "#0B0B0E";
    document.body.style.backgroundColor = "#0B0B0E";
    return () => {
      if (meta && prevTheme !== null) meta.setAttribute("content", prevTheme);
      document.documentElement.style.backgroundColor = prevHtmlBg;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, [desktop, open, shortcut]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  function reset() {
    generation.current++;

    setCode("");
    setEmail("");
    setPhone("");
    setMessage("");
    setStep("contact");
    greet(false);
    setView(null);
  }
  async function run(action: string) {
    if (busy) return;
    // Oculta los datos privados e invalida las lecturas anteriores antes de revocar.
    if (action === "logout") reset();
    const reqGen = ++generation.current;
    setBusy(true);
    setPendingAction(action);
    setRetryView(false);
    let verified = false;
    setMessage("");
    try {
      if (action === "logout") {
        setHasSession(false);
        setOtherRid(null);
        forgetRid(rivieraId);
        markAccountSwitch();
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 15_000);
        try {
          const result = await request<{ ok: boolean }>({ action, rivieraId }, controller.signal);
          if (reqGen !== generation.current) return;
          if (result?.ok !== true) throw new Error("Cierre sin confirmar");
        } finally {
          window.clearTimeout(timeout);
        }
        setLogoutPending(false);
        setMessage("Sesión cerrada.");
        if (switching.current) markAccountSwitch(true);
        if (cardAccess) openPath("/", true);
        return;
      }
      if (action === "confirmOtp") {
        await request<{ ok: boolean }>({
          action,
          rivieraId,
          code,
        });
        if (reqGen !== generation.current) return;
        setCode("");
        setPhone("");
        setEmail("");
        setHasSession(true);
        verified = true;
        greet(true);
        setStep("contact");
      }
      if (action === "sendOtp") {
        const delivery = await request<{ ok: boolean; accepted: boolean }>({
          action,
          rivieraId,
          email,
          phone,
        });
        if (reqGen !== generation.current) return;
        if (delivery?.ok !== true || delivery.accepted !== true)
          throw new Error(
            "El envío de códigos no está disponible temporalmente. Vuelve a intentarlo en un minuto.",
          );
        setStep("otp");
        setCode("");
        setCooldown(60);
        return;
      }
      const current = await request<View>({
        action:
          action === "confirmOtp" || action === "view" ? "compact" : action,
        rivieraId,
      });
      if (reqGen !== generation.current) return;
      if (action !== "confirmOtp") greet(false);
      setActive(current.state.selected);
      setHasSession(true);
      if (current.card.rid !== rivieraId)
        throw new Error("La credencial no corresponde a este perfil.");
      setStale(false);
      setView(current);
      setOtherRid(null);
      rememberRid(rivieraId);
      if (action !== "view") dialog.current?.scrollTo(0, 0);
    } catch (err) {
      if (reqGen !== generation.current) return;
      if (action === "logout") {
        setLogoutPending(true);
        return;
      }
      if (action === "sendOtp") {
        setCode("");
        setStep(err instanceof IdentityMismatch ? "mismatch" : "contact");
        dialog.current?.scrollTo(0, 0);
        if (!(err instanceof IdentityMismatch)) setMessage(walletError(err));
        return;
      }
      if (
        !view &&
        (verified || (retryView && action === "view")) &&
        !(err instanceof SessionRequired)
      ) {
        setRetryView(true);
        setMessage(
          "No se pudo cargar la tarjeta. Vuelve a intentar con la misma sesión.",
        );
        return;
      }
      if (err instanceof SessionRequired) {
        setView(null);
        setHasSession(false);
      } else if (view) {
        setStale(true);
      }
      if (action !== "view" || view || !(err instanceof SessionRequired))
        setMessage(walletError(err));
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  }

  function switchAccount() {
    if (busy || logoutPending) return;
    // Con acceso verificado, esperar la revocación igual que al cerrar acceso.
    // En el formulario OTP solo se descarta la referencia local de esta ficha.
    if (hasSession || view) {
      switching.current = true;
      void run("logout");
      return;
    }
    forgetRid(rivieraId);
    markAccountSwitch(true);
    openPath("/", true);
  }

  function openAccess() {
    reset();
    setOpen(true);
    if (desktop) return;
    // Si el servidor ya confirmó que no hay cookie de sesión activa, abre directo
    // el acceso OTP sin disparar un 401 ruidoso ni esperar otra ida a la red.
    if (logoutPending || hasSession === false || (cardAccess && hasSession !== true)) return;
    void run("view");
  }

  const editorialStatusText =
    invited === false
      ? unavailable
        ? "No disponible"
        : "En pausa"
      : statusPending && invited === null
        ? "Verificando"
        : active
          ? "Activa"
          : "Disponible";

  const toggleLabel =
    invited === null
      ? editorial
        ? "Verificando acceso…"
        : "Consultando credencial…"
      : active
        ? "Ingresar a Mi Espacio"
        : "Obtener mi Riviera Privileges";

  if (desktop && shortcut)
    return (
      <section
        className="rid-wallet rid-wallet--player rid-wallet--desktop-only"
        aria-label="Riviera ID Digital"
      >
        <DesktopCardGate rivieraId={rivieraId} mode="page" />
      </section>
    );

  const switchButton = (
    <div className="rid-wallet__session-note">
      <button type="button" onClick={switchAccount}>Usar otro Riviera ID</button>
    </div>
  );

  if (!invited && shortcut)
    return (
      <div className="rid-wallet rid-wallet--player">
        <p role="status">
          {invited === null
            ? "Comprobando acceso…"
            : unavailable
              ? "No pudimos verificar tu acceso. Revisa tu conexión."
              : "Piloto no disponible para esta credencial."}
        </p>
        {unavailable && (
          <button type="button" onClick={() => setStatusAttempt((n) => n + 1)}>
            Reintentar
          </button>
        )}
        {invited === false && switchButton}
      </div>
    );
  return (
    <section
      className={`rid-wallet rid-wallet--player${editorial ? " rid-wallet--editorial" : ""}`}
      aria-label="Riviera ID Digital"
    >
      <div className="rid-entry">
        <span className="rid-entry__mark">
          <img src="/riviera-open-isotipo-white.png" alt="Riviera Open" />
        </span>
        <div className="rid-entry__copy">
          <div className="rid-entry__title-row">
            <strong>{editorial ? "RIVIERA PRIVILEGES" : "Riviera Privileges"}</strong>
            {editorial && (
              <span
                className={`rid-entry__pill${
                  statusPending && invited === null
                    ? " rid-entry__pill--loading"
                    : active
                      ? " rid-entry__pill--active"
                      : ""
                }`}
              >
                {editorialStatusText}
              </span>
            )}
          </div>
          <small>Tu identidad deportiva digital.</small>
        </div>
      </div>
      <button
        type="button"
        ref={opener}
        className={`rid-wallet__toggle${
          invited === null ? " rid-wallet__toggle--loading" : ""
        }`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={busy || invited === null}
        disabled={busy || !invited}
        onClick={openAccess}
      >
        <span>{logoutPending ? "Revisar cierre pendiente" : toggleLabel}</span>
        {editorial && invited !== null && (
          <span className="rid-wallet__toggle-arrow" aria-hidden="true">
            →
          </span>
        )}
      </button>
      {invited === false ? (
        <small role="status" className="rid-wallet__footnote">
          {unavailable
            ? "Servicio no disponible. Vuelve a intentarlo más tarde."
            : "El servicio está en pausa. Inténtalo más tarde."}
        </small>
      ) : (
        !editorial &&
        active && (
          <small>
            Ingresa desde cualquier dispositivo con un código de acceso.
          </small>
        )
      )}
      {statusFailed && (
        <div className="rid-wallet__session-note" role="status">
          <span>No pudimos verificar tu sesión. Revisa tu conexión.</span>
          <button
            type="button"
            onClick={() => setStatusAttempt((n) => n + 1)}
          >
            Reintentar
          </button>
        </div>
      )}
      {otherRid && !open && (
        <div className="rid-wallet__session-note" role="status">
          <span>Tienes sesión activa como {otherRid}.</span>
          <a href={cardPath(otherRid)}>Abrir mi Riviera Privileges</a>
        </div>
      )}
      {cardAccess && !open && !busy && !statusPending && !logoutPending && !hasSession && switchButton}
      {open && (
        <dialog
          ref={dialog}
          className={desktop ? "rid-dialog--desktop-gate" : undefined}
          aria-labelledby={desktop ? "rc29-desktop-gate-title" : "rid-title"}
          onClick={(e) => {
            if (e.target === dialog.current && !busy) dialog.current?.close();
          }}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => {
            reset();
            setOpen(false);
          }}
        >
          {desktop ? (
            <DesktopCardGate
              rivieraId={rivieraId}
              mode="modal"
              onClose={() => dialog.current?.close()}
            />
          ) : (
            <div className="rid-wallet__body" aria-busy={busy}>
            <header>
              <span className="rid-dialog-title">
                <img
                  src="/riviera-open-isotipo-white.png"
                  alt=""
                  aria-hidden="true"
                  className="rid-dialog-mark"
                />
                <span className="rid-dialog-heading">
                  <span className="rid-dialog-brand">Riviera Open</span>
                  <strong id="rid-title">
                    {view ? "Riviera Privileges" : "Riviera ID · " + rivieraId}
                  </strong>
                </span>
              </span>
              <button
                type="button"
                className="rid-dialog-close"
                disabled={busy}
                aria-label="Cerrar"
                onClick={() => dialog.current?.close()}
              >
                ×
              </button>
            </header>
            {busy && (
              <p role="status">
                {pendingAction === "sendOtp"
                  ? "Enviando código…"
                  : pendingAction === "confirmOtp"
                    ? "Verificando código…"
                    : pendingAction === "view"
                      ? "Cargando Riviera Privileges…"
                      : pendingAction === "logout"
                        ? "Cerrando sesión…"
                        : "Procesando…"}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            {!busy && logoutPending && (
              <>
                <p role="alert">
                  Cierre pendiente. Tu sesión podría seguir activa en el servidor.
                  Si usas un dispositivo compartido, confirma el cierre antes de dejarlo.
                </p>
                <button
                  className="rid-wallet__primary"
                  type="button"
                  onClick={() => void run("logout")}
                >
                  Reintentar cierre de sesión
                </button>
              </>
            )}
            {!view && !busy && retryView && (
              <button type="button" onClick={() => void run("view")}>
                Reintentar carga
              </button>
            )}
            {!view && !busy && step === "mismatch" && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setStep("contact");
                }}
              >
                <h2 role="alert">No pudimos validar tus datos</h2>
                <p>
                  La información proporcionada no coincide con tu registro en
                  Riviera Open. Verifica tus datos o comunícate con nosotros
                  para recibir asistencia.
                </p>
                <button className="rid-wallet__primary" type="submit">
                  Intentar nuevamente
                </button>
                <div className="rid-wallet__details">
                  <a
                    href="https://wa.me/525514745677"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Contactar a Riviera Open
                  </a>
                </div>
              </form>
            )}
            {!view && !busy && !logoutPending && !retryView && step !== "mismatch" && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(step === "contact" ? "sendOtp" : "confirmOtp");
                }}
              >
                {otherRid && (
                  <div className="rid-wallet__session-note" role="status">
                    <span>Tienes sesión activa como {otherRid}.</span>
                    <a href={cardPath(otherRid)}>Abrir mi Riviera Privileges</a>
                  </div>
                )}
                <h2>
                  {step === "contact"
                    ? active
                      ? "Ingresar a Mi Espacio"
                      : "Activar mi Riviera Privileges"
                    : "Revisa tu correo"}
                </h2>
                {step === "contact" ? (
                  <>
                    <p>
                      Usa tu correo y teléfono registrados para recibir un
                      código de acceso.
                    </p>
                    {!active && (
                      <small>
                        Al activar tu acceso a Riviera Privileges aceptas los{" "}
                        <a href="/privacidad-terminos" target="_blank" rel="noopener noreferrer">términos y el aviso de privacidad</a>{" "}
                        y recibir avisos e invitaciones de los clubes que visites. Las alertas del celular son opcionales.
                      </small>
                    )}
                    {inApp && (
                      <p className="rid-wallet__inapp" role="note">
                        Estás dentro del navegador de otra app. Para conservar
                        tu sesión, abre este enlace en Safari o Chrome.
                      </p>
                    )}
                    <label>
                      Correo electrónico registrado
                      <input
                        type="email"
                        autoComplete="email"
                        required
                        maxLength={254}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </label>
                    <label>
                      Teléfono registrado
                      <input
                        type="tel"
                        autoComplete="tel"
                        required
                        maxLength={32}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <p>
                      Tus datos coinciden con tu registro en Riviera Open. Hemos
                      enviado un código de seis dígitos a tu correo registrado.
                      El código vence en cinco minutos.
                    </p>
                    <label>
                      Código de un solo uso
                      <input
                        autoComplete="one-time-code"
                        required
                        autoCapitalize="none"
                        spellCheck={false}
                        inputMode={step === "otp" ? "numeric" : "text"}
                        maxLength={step === "otp" ? 6 : 32}
                        pattern={step === "otp" ? "[0-9]{6}" : undefined}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </label>
                  </>
                )}
                <button className="rid-wallet__primary" type="submit">
                  {step === "contact" ? "Enviar código" : "Verificar correo"}
                </button>
                {step === "otp" && (
                  <button
                    type="button"
                    disabled={cooldown > 0}
                    onClick={() => void run("sendOtp")}
                  >
                    Reenviar código{cooldown ? " · " + cooldown + " s" : ""}
                  </button>
                )}
                {step !== "contact" && (
                  <button type="button" onClick={reset}>
                    Volver a mis datos
                  </button>
                )}
                <small>
                  Si tus datos están incompletos o perdiste acceso a tu correo,
                  solicita ayuda a Riviera Open.
                </small>
              </form>
            )}
            {cardAccess && !view && !busy && !logoutPending && switchButton}
            {view && view.card.rid === rivieraId && (
              <>
                {stale ? (
                  <p role="status">
                    No pudimos verificar tu saldo. Al recuperar la conexión
                    actualizaremos tu tarjeta.
                  </p>
                ) : (
                  <Membership
                    key={view.card.rid + view.state.plan}
                    welcome={welcome}
                    view={view}
                    busy={busy}
                    run={run}
                    onSwitchAccount={cardAccess ? switchAccount : undefined}
                    embedded={!shortcut}
                    onClose={() => dialog.current?.close()}
                  />
                )}
                {stale && (
                  <>
                    <button onClick={() => run("view")}>
                      Actualizar estado
                    </button>
                    {cardAccess && !busy && switchButton}
                    <button onClick={() => run("logout")}>{cardAccess ? "Cerrar acceso" : "Cerrar sesión"}</button>
                  </>
                )}
              </>
            )}
            </div>
          )}
        </dialog>
      )}
    </section>
  );
}
