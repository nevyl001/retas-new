import React, { useEffect, useState } from "react";

type Prompt = Event & { prompt(): Promise<void> };
let deferred: Prompt | undefined;
let installed = false;
const standalone = () => installed || window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone;

export function prepareCard(rid: string) {
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = "/api/wallet?manifest=" + encodeURIComponent(rid);
  document.head.appendChild(link);
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferred = e as Prompt;
  });
  window.addEventListener("appinstalled", () => { installed = true; deferred = undefined; });
  if ("serviceWorker" in navigator)
    void navigator.serviceWorker.register("/mi-riviera-card/sw.js", {
      scope: "/mi-riviera-card/", updateViaCache: "none"
    }).catch(() => undefined);
}

export function InstallCard({ rid }: { rid: string }) {
  const [hidden, hide] = useState(() => !!standalone());
  const [guide, show] = useState(false);
  useEffect(() => {
    const finish = () => hide(true);
    window.addEventListener("appinstalled", finish);
    return () => window.removeEventListener("appinstalled", finish);
  }, []);
  if (hidden || !window.isSecureContext) return null;
  const path = "/mi-riviera-card/" + rid;
  if (window.location.pathname.replace(/\/$/, "") !== path)
    return (
      <a className="rc29-install-link" href={path}>
        Instalar mi Riviera Privileges
      </a>
    );
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent + navigator.platform) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return (
    <div className="rc29-install">
      <button
        type="button"
        className="rc29-install-btn"
        onClick={async () => {
          const event = deferred;
          if (!event) return show(!guide);
          deferred = undefined;
          try {
            await event.prompt();
          } catch {
            show(true);
          }
        }}
      >
        Instalar mi Riviera Privileges
      </button>
      {guide && (
        <small role="status" className="rc29-install-hint">
          {ios
            ? "Safari → Compartir ↑ → Agregar a inicio. En iOS, la app puede usar almacenamiento separado de Safari y pedirte verificar tu acceso la primera vez."
            : "Menú ⋮ → Instalar aplicación"}
        </small>
      )}
    </div>
  );
}
