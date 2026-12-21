(async () => {
  const qr = window.location.hash.slice(1);
  window.history.replaceState(null, "", window.location.pathname);
  const status = document.querySelector("p");
  try {
    const res = await fetch("/api/wallet", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "authenticity", qr }),
    });
    if (res.status === 403) {
      status.textContent = "Credencial inválida o inactiva.";
      return;
    }
    if (!res.ok) throw Error();
    const { active, url } = await res.json();
    if (!active || new URL(url).origin !== window.location.origin)
      throw Error();
    status.textContent =
      "Credencial vigente. Compara la fotografía del perfil con la persona presente.";
    const a = document.querySelector("a");
    a.href = url;
    a.hidden = false;
  } catch {
    status.textContent = "No se pudo verificar. Vuelve a escanear el código.";
  }
})();
