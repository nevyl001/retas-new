import React, { useState } from "react";
import type { View } from "./Membership";
import type { Provider } from "./client";
export function NativeSave({ view, black }: { view: View; black: boolean }) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  const touch =
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.("(pointer: coarse)").matches;
  const apple =
    touch &&
    (/iPhone|iPad|Mac/.test(navigator.platform) || "ApplePaySession" in window);
  const options: Provider[] = apple ? ["apple", "google"] : ["google", "apple"];
  const offered = view.nativeWallet?.providers ?? view.native;
  const status =
    view.nativeWallet?.status ??
    (view.nativeExclusive
      ? "black_required"
      : offered?.google || offered?.apple
        ? "ready"
        : "not_configured");
  const providers =
    black && status === "ready"
      ? options.filter(
          (p) =>
            offered?.[p] && (p !== "apple" || apple) && window.isSecureContext,
        )
      : [];
  const exclusive =
    status === "black_required" || (!black && status === "ready");
  async function save(provider: Provider) {
    set(true);
    fail("");
    try {
      const r = await fetch("/api/wallet", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "issue",
          provider,
          rivieraId: view.card.rid,
        }),
      });
      if (!r.ok) throw Error(String(r.status));
      if (provider === "google") {
        const { link } = await r.json();
        if (!/^https:\/\/pay\.google\.com\/gp\/v\/save\/[\w.-]+$/.test(link))
          throw Error();
        window.location.assign(link);
      } else {
        if (r.headers.get("content-type") !== "application/vnd.apple.pkpass")
          throw Error();
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = "Riviera.pkpass";
        document.body.append(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      fail(
        code === "503"
          ? "Wallet no está disponible por ahora. Tu tarjeta web y el check-in siguen activos."
          : code === "401"
            ? "Tu sesión venció. Vuelve a verificar tu correo para continuar."
            : code === "403"
              ? "Añadir a Wallet requiere Riviera BLACK vigente."
              : code === "409"
                ? "Tu pase ya se está preparando. Inténtalo en unos segundos."
                : "No se pudo preparar el pase. Actualiza tu tarjeta e inténtalo nuevamente.",
      );
    } finally {
      set(false);
    }
  }
  const badge = (p: Provider) => (
    <button
      key={p}
      className="rc-badge"
      disabled={busy}
      onClick={() => save(p)}
    >
      <img
        alt={p === "apple" ? "Añadir a Apple Wallet" : "Añadir a Google Wallet"}
        src={"/wallet/" + p + ".svg"}
      />
    </button>
  );
  return (
    <>
      {providers.map((p) =>
        apple && p === "google" ? (
          <details key={p}>
            <summary>Otras opciones</summary>
            {badge(p)}
          </details>
        ) : (
          badge(p)
        ),
      )}
      {busy && <small role="status">Preparando pase…</small>}
      {error && <p role="alert">{error}</p>}
      {exclusive && (
        <small className="rc-web" role="note">
          Añadir a Wallet es un beneficio exclusivo de Riviera BLACK. Tu
          tarjeta web y el check-in siguen activos.
        </small>
      )}
      {status === "pending_confirmation" && (
        <small className="rc-web" role="note">
          Confirma tus datos con el código de tu correo para habilitar Wallet.
        </small>
      )}
      {status === "not_configured" && (
        <small className="rc-web" role="note">
          Wallet no está disponible por ahora. Tu tarjeta web y el check-in
          siguen activos.
        </small>
      )}
      {status === "ready" && black && !providers.length && (
        <small className="rc-web">
          Tarjeta web · Guarda el acceso desde Mi cuenta.
        </small>
      )}
    </>
  );
}
