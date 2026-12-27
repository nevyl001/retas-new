/* global globalThis */
// Shared by the site and the narrower Riviera Card worker. No cached routes or profiles.
(() => {
  const messageId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const cardId = /^RIV-\d{8}$/;
  const valid = (pattern, value) => typeof value === "string" && pattern.test(value);

  const eventPath = path => typeof path === "string" && (
    /^\/jugar\/[\w-]+(?:\.[\w-]+)*$/.test(path) ||
    /^\/public\/(?:(?:duelo-2v2|americano)\/)?[a-f0-9-]{36}$/.test(path) ||
    /^\/public\/liga\/[a-f0-9-]{36}\/jornada\/[1-9]\d*$/.test(path)
  );

  globalThis.addEventListener("push", (event) => {
    let id, notice;
    try {
      notice = event.data?.json();
      id = notice?.id;
    } catch {
      return;
    }
    if (!valid(messageId, id)) return;
    if (notice.type === "enrollment") {
      if (!eventPath(notice.cta_url) || typeof notice.title !== "string") return;
      event.waitUntil(globalThis.registration.showNotification("Riviera Open", {
        body: "Has sido inscrito en una convocatoria.\nToca para ver la convocatoria.",
        tag: "riviera-enrollment-" + id,
        data: { id, cta_url: notice.cta_url },
      }));
      return;
    }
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
    const path = event.notification.data?.cta_url;
    if (valid(messageId, id) && event.notification.tag === "riviera-enrollment-" + id && eventPath(path)) {
      event.notification.close();
      event.waitUntil((async () => {
        const clients = globalThis.clients;
        try {
          const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
          const current = windows.find(w => w.url === globalThis.location.origin + path);
          if (current) return await current.focus();
        } catch { /* Fall through if the window closed. */ }
        return clients.openWindow(path);
      })());
      return;
    }
    if (!valid(messageId, id) || event.notification.tag !== "riviera-clubs-" + id) return;
    event.notification.close();
    event.waitUntil(openMessage(id));
  });
})();
