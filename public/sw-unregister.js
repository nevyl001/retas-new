/**
 * Compatibilidad con un index.html viejo todavía cacheado.
 * El HTML actual ya no referencia este archivo: carga public/pwa-scope.js
 * en el head. Se conserva por si ese HTML antiguo sigue pidiendo
 * /sw-unregister.js al final del body.
 */
(function () {
  var w = window;
  if (typeof w.__rivieraAllowPwaInstall !== "boolean") {
    w.__rivieraAllowPwaInstall = false;
  }

  w.addEventListener("beforeinstallprompt", function (event) {
    if (w.__rivieraAllowPwaInstall === true) return;
    event.preventDefault();
  });

  function stripManifest() {
    if (w.__rivieraAllowPwaInstall === true) return;
    var links = document.querySelectorAll('link[rel="manifest"]');
    for (var i = 0; i < links.length; i++) {
      if (w.location && /^\/mi-riviera-card\/RIV-\d{8}\/?$/.test(w.location.pathname) &&
          links[i].getAttribute("href") === "/api/wallet?manifest=" + w.location.pathname.split("/")[2]) continue;
      if (links[i].parentNode) links[i].parentNode.removeChild(links[i]);
    }
  }

  function unregisterServiceWorkers() {
    try {
      if (!("serviceWorker" in navigator) || !navigator.serviceWorker) return;
      var pending = navigator.serviceWorker.getRegistrations();
      if (!pending || typeof pending.then !== "function") return;
      pending
        .then(function (registrations) {
          var jobs = [];
          for (var i = 0; i < registrations.length; i++) {
            if (w.location && registrations[i].scope === w.location.origin + "/mi-riviera-card/") continue;
            jobs.push(registrations[i].unregister());
          }
          return Promise.all(jobs);
        })
        .catch(function () {});
    } catch (e) {}
  }

  stripManifest();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", stripManifest);
  }
  w.addEventListener("load", function () {
    stripManifest();
    unregisterServiceWorkers();
  });
})();
