const [rivieraId, ticket] = window.location.hash.slice(1).split(".");
window.history.replaceState(null, "", window.location.pathname);
const button = document.querySelector("button");
button.onclick = async () => {
  button.disabled = true;
  try {
    if (!/^RIV-\d{8}$/.test(rivieraId) || !/^[\w-]{32}$/.test(ticket))
      throw Error();
    const res = await fetch("/api/wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ action: "redeem", rivieraId, ticket }),
    });
    if (!res.ok || !(await res.json()).ok) throw Error();
    window.location.replace("/ranking/jugador/" + rivieraId + "#wallet-pilot");
  } catch {
    document.querySelector("p").textContent =
      "Solicitud no válida o caducada. Genera un QR nuevo en tu computadora.";
  }
};
