import React, { useState, useEffect } from "react";
import { request, walletError } from "./client";

const control = (operation: "read" | "switch", enabled?: boolean) =>
  request<{ enabled: boolean }>({
    action: "pilot",
    admin: true,
    operation,
    enabled,
  });

export default function PilotControl() {
  const [enabled, set] = useState<boolean>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    control("read")
      .then((v) => set(v.enabled))
      .catch((err) => fail(walletError(err)));
  }, []);
  async function toggle() {
    if (
      enabled === undefined ||
      busy ||
      !window.confirm(
        enabled
          ? "¿Pausar Riviera Privileges para todos? Se cerrarán las sesiones y se invalidarán los códigos pendientes."
          : "¿Reactivar Riviera Privileges para todos los jugadores registrados?",
      )
    )
      return;
    wait(true);
    fail("");
    try {
      set((await control("switch", !enabled)).enabled);
    } catch (err) {
      fail(walletError(err));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="rm-box">
      <h3>Acceso general a Riviera Privileges</h3>
      {enabled !== undefined && (
        <>
          <p>{enabled ? "Servicio activo" : "Servicio en pausa"}</p>
          <button type="button" disabled={busy} onClick={() => void toggle()}>
            {enabled ? "Desactivar Riviera Privileges" : "Reactivar Riviera Privileges"}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
