// Service Worker para Riviera Open — v1.0.4 (limpieza de caché vieja y paso directo a red)

// Install: activar de inmediato sin pre-cachear HTML ni datos de tarjeta.
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

// Activate: purgar cualquier caché heredada para evitar servir Riviera Card o bundles viejos.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(cacheNames.map((cacheName) => caches.delete(cacheName)))
      )
      .then(() => self.clients.claim())
  );
});

// Fetch: no interceptar API, navegaciones ni rutas de Riviera Card/ranking/públicas.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (event.request.mode === "navigate") return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  const path = requestUrl.pathname;
  if (
    path === "/" ||
    path === "/index.html" ||
    path === "/sw.js" ||
    path === "/manifest.json" ||
    path.startsWith("/api/") ||
    path.startsWith("/mi-riviera-card/") ||
    path === "/riviera-network-check-in" ||
    path.startsWith("/ranking/") ||
    path.startsWith("/public/") ||
    path.startsWith("/wallet/")
  ) {
    return;
  }

  // Mantener la red como fuente única de verdad (sin fallback a caché obsoleta).
  return;
});
