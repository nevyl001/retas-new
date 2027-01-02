import React, { useEffect, useRef, useState } from "react";
import { isInAppBrowser, isStandalone } from "../wallet/session";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isIosDevice(): boolean {
  const ua = navigator.userAgent + navigator.platform;
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function HomeInstall() {
  const [hidden, setHidden] = useState(() => isStandalone());
  const deferred = useRef<InstallPrompt | null>(null);
  const [guide, setGuide] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      deferred.current = event as InstallPrompt;
    };
    const installed = () => {
      deferred.current = null;
      setHidden(true);
      setDone(true);
    };
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  if (hidden && !done) return null;

  const ios = isIosDevice();
  const inApp = isInAppBrowser();

  async function install() {
    if (deferred.current) {
      const promptEvent = deferred.current;
      deferred.current = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === "accepted") {
          setHidden(true);
          setDone(true);
          setGuide(false);
          return;
        }
      } catch {
        /* El navegador no mostró el prompt: se abre la guía. */
      }
    }
    setGuide(true);
  }

  return (
    <div className="rpl-install">
      {!hidden && (
        <button type="button" className="rpl-install-btn" onClick={() => void install()}>
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 4v10m0 0 3.5-3.5M12 14 8.5 10.5M5 18h14"
            />
          </svg>
          Pon Riviera Open en tu inicio
        </button>
      )}
      {done && (
        <p className="rpl-install-done" role="status">
          Riviera Open agregada a tu inicio
        </p>
      )}
      {guide && (
        <div className="rpl-install-sheet" role="dialog" aria-modal="true" aria-labelledby="rpl-install-title">
          <div className="rpl-install-card">
            <h2 id="rpl-install-title">Agregar a inicio</h2>
            <ol>
              {ios ? (
                <>
                  {inApp && <li>Abre esta página en Safari.</li>}
                  <li>Toca Compartir (el cuadrado con la flecha hacia arriba).</li>
                  <li>Elige “Agregar a inicio”.</li>
                  <li>Toca “Agregar” y abre Riviera Open desde tu ícono.</li>
                </>
              ) : (
                <>
                  {inApp && <li>Toca ⋮ → Abrir en Chrome.</li>}
                  <li>Toca el menú ⋮ (arriba a la derecha en Chrome).</li>
                  <li>Selecciona “Instalar app” o “Agregar a pantalla principal”.</li>
                  <li>Confirma “Instalar” para tener tu acceso directo y alertas.</li>
                </>
              )}
            </ol>
            {ios && (
              <p>
                En iOS, la app puede usar almacenamiento separado de Safari.
                Al abrirla por primera vez, quizá debas ingresar tu Riviera ID y verificar tu acceso.
              </p>
            )}
            <button type="button" className="rpl-install-close" onClick={() => setGuide(false)}>
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
