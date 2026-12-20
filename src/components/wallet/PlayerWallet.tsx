import React, { useState, useRef, useEffect } from "react";
import { Membership, View } from "./Membership";
import {
  request,
  SessionRequired,
  walletError,
  AccessRestricted,
} from "./client";
import "./wallet.css";
import "./membership.css";
export default function PlayerWallet({
  rivieraId,
  shortcut = false,
}: {
  rivieraId: string;
  shortcut?: boolean;
}) {
  const restricted = process.env.REACT_APP_RIVIERA_RESTRICTED === "true";
  const [invited, allow] = useState<boolean | null>(restricted ? null : true);
  const [unavailable, setUnavailable] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const launched = useRef(false);
  useEffect(() => {
    if (invited && shortcut && !launched.current && opener.current) {
      launched.current = true;
      opener.current.click();
    }
  }, [invited, shortcut]);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    let live = true;
    request<{ active: boolean }>({ action: "status", rivieraId })
      .then((v) => {
        if (live) {
          setActive(v.active);
          allow(true);
        }
      })
      .catch((e) => {
        if (live && restricted) {
          allow(false);
          setUnavailable(!(e instanceof AccessRestricted));
        }
      });
    return () => {
      live = false;
    };
  }, [rivieraId, restricted]);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    if (!view) return;
    const current = generation.current;
    const refresh = () => {
      if (document.hidden || busy) return;
      request<View>({ action: "view", rivieraId })
        .then((v) => {
          if (current === generation.current && v.card.rid === rivieraId) {
            setView(v);
            setActive(v.state.selected);
          }
        })
        .catch(() => {
          if (current === generation.current) setView(null);
        });
    };
    const interval = setInterval(refresh, 45000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [rivieraId, view, busy]);
  const [reference, setReference] = useState("");
  const [code, setCode] = useState("");

  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"contact" | "otp" | "admin">("contact");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (open) dialog.current?.showModal?.();
  }, [open]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  function reset() {
    generation.current++;
    setReference("");
    setCode("");
    setEmail("");
    setPhone("");
    setMessage("");
    setStep("contact");
    setView(null);
  }
  async function run(action: string) {
    generation.current++;
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "logout") {
        reset();
        await request({ action, rivieraId });
        return;
      }
      if (action === "confirmOtp") {
        const result = await request<{ reference: string }>({
          action,
          rivieraId,
          code,
        });
        setCode("");
        setPhone("");
        setEmail("");
        setReference(result.reference);
        setStep("admin");
        return;
      }
      if (action === "sendOtp") {
        await request({ action, rivieraId, email, phone });
        setStep("otp");
        setCode("");
        setCooldown(60);
        return;
      }
      if (action === "activate") {
        await request({ action, rivieraId, code: code.trim() });
        reset();
      }
      const current = await request<View>({
        action: action === "activate" ? "view" : action,
        rivieraId,
      });
      setActive(current.state.selected);
      if (current.card.rid !== rivieraId)
        throw new Error("La credencial no corresponde a este perfil.");
      setView(current);
      if (action !== "view") dialog.current?.scrollTo(0, 0);
    } catch (err) {
      if (action !== "order" || err instanceof SessionRequired) setView(null);
      if (action !== "view" || view || !(err instanceof SessionRequired))
        setMessage(walletError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!invited && shortcut)
    return (
      <p role="status">
        {invited === null
          ? "Comprobando acceso…"
          : "Piloto no disponible para esta credencial."}
      </p>
    );
  return (
    <section
      className="rid-wallet rid-wallet--player"
      aria-label="Riviera ID Digital"
    >
      <div className="rid-entry">
        <img src="/riviera-open-isotipo-white.png" alt="Riviera Open" />
        <div>
          <strong>Riviera Card</strong>
          <small>Tu identidad deportiva digital</small>
        </div>
      </div>
      <button
        type="button"
        ref={opener}
        className="rid-wallet__toggle"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={busy || !invited}
        onClick={() => {
          reset();
          setOpen(true);
          void run("view");
        }}
      >
        {invited === null
          ? "Consultando credencial…"
          : active
            ? "Acceder a mi Riviera Card"
            : "Descargar mi Riviera Card"}
      </button>
      {invited === false ? (
        <small role="status">
          {unavailable
            ? "Servicio no disponible. Vuelve a intentarlo más tarde."
            : "Piloto limitado a jugadores autorizados."}
        </small>
      ) : (
        active && (
          <small>
            Recupera el acceso desde cualquier dispositivo verificando tu
            identidad.
          </small>
        )
      )}
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby="rid-title"
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => {
            reset();
            setOpen(false);
          }}
        >
          <div className="rid-wallet__body" aria-busy={busy}>
            <header>
              <strong id="rid-title">Riviera ID · {rivieraId}</strong>
              <button
                type="button"
                disabled={busy}
                aria-label="Cerrar"
                onClick={() => dialog.current?.close()}
              >
                ×
              </button>
            </header>
            {busy && <p role="status">Procesando…</p>}
            {message && <p role="status">{message}</p>}
            {!view && !busy && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(
                    step === "contact"
                      ? "sendOtp"
                      : step === "otp"
                        ? "confirmOtp"
                        : "activate",
                  );
                }}
              >
                <h2>
                  {step === "contact"
                    ? active
                      ? "Recuperar mi Riviera Card"
                      : "Activar mi Riviera Card"
                    : step === "otp"
                      ? "Revisa tu correo"
                      : "Acceso administrativo"}
                </h2>
                {step === "contact" ? (
                  <>
                    <p>
                      Usa los datos registrados en tu perfil deportivo para
                      recibir un código de acceso. Durante el piloto, un
                      administrador también comprobará en persona que recibes
                      una llamada en ese número.
                    </p>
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
                ) : step === "admin" ? (
                  <>
                    <p>
                      El correo está verificado. Confirma la recepción de una
                      llamada al teléfono registrado en presencia del
                      administrador. Muestra esta referencia en tu dispositivo.
                      Cuando confirme tu identidad, abre la credencial aquí. La
                      solicitud vence en cinco minutos.
                    </p>
                    <code>{reference}</code>
                  </>
                ) : (
                  <>
                    <p>
                      Si los datos coinciden, recibirás un código de seis
                      dígitos. Vence en cinco minutos.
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
                  {step === "contact"
                    ? "Enviar código"
                    : step === "otp"
                      ? "Verificar correo"
                      : "Abrir mi credencial"}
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
                  Si faltan datos, solicita al administrador que verifique tu
                  identidad en persona antes de actualizarlos.
                </small>
              </form>
            )}
            {view && (
              <>
                {view.state.selected && restricted && !shortcut && (
                  <details className="rid-save">
                    <summary>Guardar acceso en mi celular</summary>
                    <p>
                      Abre{" "}
                      <a href={"/mi-riviera-card/" + rivieraId}>
                        Mi Riviera Card
                      </a>
                      . En Safari usa Compartir y en Chrome el menú de opciones.
                      Elige Añadir a pantalla de inicio o guarda la página en
                      favoritos. Al vencer la sesión deberás verificarte otra
                      vez.
                    </p>
                  </details>
                )}
                <Membership view={view} busy={busy} run={run} />
                <div className="rid-wallet__actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run("view")}
                  >
                    Actualizar estado
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run("logout")}
                  >
                    Cerrar acceso
                  </button>
                </div>
              </>
            )}
          </div>
        </dialog>
      )}
    </section>
  );
}
