/* global globalThis */
// Network only. Never intercept API calls, QR, images or other applications.

globalThis.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.mode !== "navigate" || url.origin !== globalThis.location.origin ||
      !/^\/mi-riviera-card\/RIV-\d{8}\/?$/.test(url.pathname)) return;
  event.respondWith(fetch(request, { cache: "no-store" }).catch(() =>
    new Response('<!doctype html><html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Riviera Card</title><main><h1>Sin conexión</h1><p>Conéctate para consultar tu tarjeta.</p><a href="">Reintentar</a></main></html>', {
      headers: { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'" },
      status: 503
    })
  ));
});

globalThis.addEventListener("push", event => {
  const rid = event.data?.json()?.rid;
  if (!/^RIV-\d{8}$/.test(rid)) return;
  event.waitUntil(globalThis.registration.showNotification("Riviera Open", {
    body: "Tienes una invitación nueva en Riviera Card.",
    tag: "riviera-clubs",
    data: { rid }
  }));
});

globalThis.addEventListener("notificationclick", event => {
  event.notification.close();
  const rid = event.notification.data?.rid;
  if (/^RIV-\d{8}$/.test(rid))
    event.waitUntil(globalThis.clients.openWindow("/mi-riviera-card/" + rid + "#mensajes"));
});
