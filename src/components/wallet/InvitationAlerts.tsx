import React, { useCallback, useEffect, useRef, useState } from "react";
import { request } from "./client";
import { isStandalone } from "./session";

function supported() {
  return window.location.pathname.startsWith("/mi-riviera-card/") &&
    !!window.PushManager && !!window.Notification && !!navigator.serviceWorker;
}

function iosBrowser() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return ios && !isStandalone();
}

function stored(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Private browsing */ }
}

// Preference belongs to this browser and player. OS permission is independent.
export function useInvitationAlerts(rid: string, publicKey?: string | null, push?: boolean) {
  const key = "rc.invitationAlerts." + rid;
  const [enabled, enable] = useState(() => stored(key) !== "off");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [linked, link] = useState(false);
  const syncing = useRef(false);
  const asked = useRef(false);
  const syncedEndpoint = useRef("");
  const sync = useCallback(async (next: boolean, gesture: boolean) => {
    if (syncing.current) return;
    syncing.current = true;
    setBusy(true);
    setError("");
    try {
      const update = (subscription?: PushSubscriptionJSON) =>
        request({ action: "clubInbox", operation: "push", rivieraId: rid, subscription });
      if (!next) {
        await update();
        syncedEndpoint.current = "";
        link(false);
      } else if (supported() && publicKey) {
        let permission = Notification.permission;
        if (gesture && permission === "default") {
          asked.current = true;
          save(key + ".asked", "yes");
          permission = await Notification.requestPermission();
        }
        if (permission === "granted") {
          const registration = await navigator.serviceWorker.getRegistration("/mi-riviera-card/");
          if (!registration?.active) throw new Error();
          const existing = await registration.pushManager.getSubscription();
          const subscription = existing || await registration.pushManager.subscribe({
            userVisibleOnly: true, applicationServerKey: publicKey,
          });
          if (gesture || !existing || (!push && syncedEndpoint.current !== subscription.endpoint)) {
            await update(subscription.toJSON());
          }
          syncedEndpoint.current = subscription.endpoint;
          link(true);
        } else link(false);
      }
      enable(next);
      save(key, next ? "on" : "off");
    } catch {
      setError("No se pudieron sincronizar las alertas.");
    } finally {
      syncing.current = false;
      setBusy(false);
    }
  }, [key, publicKey, push, rid]);

  useEffect(() => {
    if (!enabled || !publicKey || !supported()) return;
    const resume = () => {
      if (Notification.permission === "granted") void sync(true, false);
      else link(false);
    };
    resume();
    window.addEventListener("focus", resume);
    return () => window.removeEventListener("focus", resume);
  }, [enabled, publicKey, sync]);

  function promptOnce() {
    if (enabled && supported() && publicKey && Notification.permission === "default" &&
        !asked.current && !stored(key + ".asked")) void sync(true, true);
  }
  const toggle = (
    <button type="button" role="switch" aria-checked={enabled} disabled={busy}
      onClick={() => void sync(!enabled, true)}>
      Alertas <span aria-hidden="true" />
    </button>
  );
  const preferences = (
    <div className="ci-settings">
      {!enabled ? "Alertas desactivadas en este dispositivo." :
        linked ? "Avisos en este celular y en Riviera Privileges." :
        "Recibes las invitaciones en Riviera Privileges."}
      {enabled && !window.location.pathname.startsWith("/mi-riviera-card/") ?
        <a href={"/mi-riviera-card/" + rid + "#mensajes"}>Abrir tarjeta para configurar alertas →</a> :
        enabled && !supported() && iosBrowser() ?
          <span>En iPhone, los avisos llegan solo con Riviera Privileges en tu pantalla de inicio: toca Compartir → Agregar a inicio.</span> :
        enabled && supported() && Notification.permission === "denied" ?
          <span>Permite las notificaciones en los ajustes del dispositivo.</span> :
          enabled && supported() && publicKey && !linked &&
            <button type="button" disabled={busy} onClick={() => void sync(true, true)}>Activar en este celular</button>}
    </div>
  );
  return { toggle, preferences, promptOnce, error };
}
