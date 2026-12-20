import React, { useState, useEffect } from "react";
import { request, walletError } from "./client";

type Pilot = {
  enabled: boolean;
  ids: string[];
  audit: {
    at: string;
    actor: string;
    details: { enabled: boolean; rid: string | null };
  }[];
};
const pilot = (operation: string, enabled?: boolean, rivieraId?: string) =>
  request<Pilot>({
    admin: true,
    action: "pilot",
    operation,
    enabled,
    rivieraId,
  });

export default function PilotControl() {
  const [state, set] = useState<Pilot>(),
    [target, select] = useState(""),
    [name, show] = useState(""),
    [notice, say] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    let live = true;
    pilot("read")
      .then((s) => {
        if (live) set(s);
      })
      .catch((e) => {
        if (live) say(walletError(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function act(operation: string, enabled?: boolean, id?: string) {
    if (busy) return;
    if (
      operation !== "lookup" &&
      !window.confirm(
        (enabled ? "Habilitar" : "Deshabilitar") +
          " · " +
          (id || "piloto completo") +
          (enabled ? "" : " · Se cerrará el acceso privado."),
      )
    )
      return;
    wait(true);
    say("");
    try {
      if (operation === "lookup") {
        const result = await request<{ nombre: string }>({
          admin: true,
          action: "lookup",
          rivieraId: target,
        });
        show(result.nombre);
      } else {
        set(await pilot(operation, enabled, id));
        say("Permisos actualizados.");
        show("");
        select("");
      }
    } catch (err) {
      say(walletError(err));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="rm">
      <h3>Piloto restringido</h3>
      <p role="status">{notice}</p>
      {state && (
        <fieldset className="rm-box" disabled={busy}>
          <div className="rm-split">
            <strong>
              {state.enabled ? "Piloto abierto" : "Piloto cerrado"} · Sin cobros
            </strong>
            <button
              type="button"
              onClick={() => void act("switch", !state.enabled)}
            >
              {state.enabled ? "Desactivar piloto" : "Activar piloto"}
            </button>
          </div>
          <label>
            Riviera ID oficial del participante
            <input
              value={target}
              maxLength={12}
              placeholder="RIV-XXXXXXXX"
              onChange={(e) => {
                select(e.target.value.trim().toUpperCase());
                show("");
              }}
            />
          </label>
          <button
            type="button"
            disabled={!/^RIV-\d{8}$/.test(target)}
            onClick={() => void act("lookup")}
          >
            Buscar jugador piloto
          </button>
          {name && (
            <button
              type="button"
              disabled={state.ids.includes(target)}
              onClick={() => void act("player", true, target)}
            >
              Autorizar a {name} · {target}
            </button>
          )}
          {state.ids.map((id) => (
            <div key={id} className="rm-split">
              <a href={"/mi-riviera-card/" + id}>{id}</a>
              <button
                type="button"
                onClick={() => void act("player", false, id)}
              >
                Retirar del piloto
              </button>
            </div>
          ))}
          <details>
            <summary>Últimos cambios del piloto</summary>
            {state.audit.map((e) => (
              <p key={e.at}>
                {new Date(e.at).toLocaleString("es-MX")} ·{" "}
                {e.details.rid || "Piloto"} ·{" "}
                {e.details.enabled ? "Habilitado" : "Deshabilitado"} · {e.actor}
              </p>
            ))}
          </details>
        </fieldset>
      )}
    </section>
  );
}
