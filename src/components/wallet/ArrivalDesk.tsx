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
    <div className="rn-arrivals__head">
      <div className="rn-kicker">Recepción · GPS</div>
      <h3>Por validar <span>{serverAt ? open.length : "—"}</span></h3>
      <p>Verifica la presencia del jugador antes de validar. Cada solicitud vence en 30 minutos.</p>
    </div>
    {!serverAt ? <p className="rn-arrivals__loading">Consultando solicitudes…</p> : !open.length && <div className="rn-clear">
      <span className="rn-clear__icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9.5" /><path d="m8.2 12.2 2.6 2.6 5.2-5.4" />
        </svg>
      </span>
      <div><strong>Sin solicitudes pendientes</strong><small>Las nuevas llegadas aparecerán aquí.</small></div>
    </div>}
    {open.map(row => {
      const seconds = Math.ceil((Date.parse(row.expires)-now)/1000);
      return <div className="rn-arrival" key={row.id}>
        <div><strong>{row.name}</strong><small>{row.riviera_id} · GPS</small></div>
        <span>Quedan {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span>
        <button type="button" className="rn-arrival__cta" disabled={!!busy} onClick={() => void validate(row.id)}>
          {busy === row.id ? "Validando…" : "Validar check-in"}
        </button>
      </div>;
    })}
    <div role="status">{message}</div>
  </section>;
}
