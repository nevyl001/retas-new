import React, { useEffect, useState } from "react";
import { request, walletError } from "./client";

export type Arrival = {id: string; name: string; riviera_id: string; expires: string};
export function ArrivalDesk({ rows, serverAt, refresh }: {
  rows?: Arrival[] | null;
  serverAt?: string;
  refresh: () => void;
}) {
  const [now, tick] = useState(() => Date.parse(serverAt || ""));
  const [message, say] = useState("");
  const [busy, wait] = useState("");
  useEffect(() => {
    if (!serverAt) return;
    const base = Date.parse(serverAt) - performance.now();
    tick(Date.parse(serverAt));
    if (!rows?.length) return;
    const clock = window.setInterval(() => tick(base + performance.now()), 1000);
    return () => window.clearInterval(clock);
  }, [serverAt,rows]);
  const open = rows?.filter(row => Date.parse(row.expires) > now) || [];
  async function validate(visit: string) {
    if (busy) return;
    wait(visit);
    say("");
    try {
      const result = await request<{id?: string; repeated?: boolean}>({action:"network",operation:"approve",visit});
      if (!result.repeated && result.id !== visit) throw Error("Revisa el historial antes de repetir.");
      say(result.repeated ? "La visita ya estaba validada." : "Check-in validado.");
    } catch (e) {
      say(walletError(e));
    } finally {
      wait("");
      refresh();
    }
  }
  return <section className="rn-arrivals" aria-label="Validación de check-ins">
    <h3>Por validar <span>{serverAt ? open.length : "—"}</span></h3>
    <p>Confirma que el jugador está presente. Tienes 30 minutos desde su solicitud.</p>
    {!serverAt ? <p>Consultando solicitudes…</p> : !open.length && <p>Sin solicitudes pendientes</p>}
    {open.map(row => {
      const seconds = Math.ceil((Date.parse(row.expires)-now)/1000);
      return <div className="rn-arrival" key={row.id}>
        <div><strong>{row.name}</strong><small>{row.riviera_id} · GPS</small></div>
        <span>Quedan {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span>
        <button type="button" disabled={!!busy} onClick={() => void validate(row.id)}>
          {busy === row.id ? "Validando…" : "Validar check-in"}
        </button>
      </div>;
    })}
    <div role="status">{message}</div>
  </section>;
}
