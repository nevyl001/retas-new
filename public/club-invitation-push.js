/* global globalThis */
// Shared by the site and the narrower Riviera Card worker. No cached routes or profiles.
(() => {
  const messageId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const cardId = /^RIV-\d{8}$/;
  const valid = (pattern, value) => typeof value === "string" && pattern.test(value);

  globalThis.addEventListener("push", (event) => {
    let id;
    try {
      id = event.data?.json()?.id;
    } catch {
      return;
    }
    if (!valid(messageId, id)) return;
    event.waitUntil(globalThis.registration.showNotification("Riviera Open", {
      body: "Recibiste una invitación de un club. Toca para verla en Riviera Privileges.",
      tag: "riviera-clubs-" + id,
      renotify: false,
      data: { id },
    }));
  });

  async function openMessage(id) {
    // Resolve identity on this device, never from the push payload.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let rid;
    try {
      const response = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify({ action: "session" }),
      });
      if (response.ok) {
        const session = await response.json();
        if (session?.active === true) rid = session.rivieraId;
      }
    } catch {
      // Without an active session, only open the public entry point.
    } finally {
      clearTimeout(timer);
    }
    const clients = globalThis.clients;
    if (!valid(cardId, rid)) return clients.openWindow("/");
    const path = "/mi-riviera-card/" + rid;
    const destination = path + "#mensajes/" + id;
    try {
      const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
      const card = windows.find(client => {
        const url = new URL(client.url);
        return url.origin === globalThis.location.origin && url.pathname.replace(/\/$/, "") === path;
      });
      if (card) {
        const target = await card.navigate(destination);
        if (target) return await target.focus();
      }
    } catch {
      // A window may have closed while the session was being resolved.
    }
    return clients.openWindow(destination);
  }

  globalThis.addEventListener("notificationclick", event => {
    const id = event.notification.data?.id;
    if (!valid(messageId, id) || event.notification.tag !== "riviera-clubs-" + id) return;
    event.notification.close();
    event.waitUntil(openMessage(id));
  });
})();
