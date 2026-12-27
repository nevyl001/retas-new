import React, { useEffect, useState } from "react";
import { request } from "./client";

type Training = {
  club: string;
  next: { starts: string; focus: string | null; message: string | null } | null;
  history: { starts: string; focus: string | null; progress: string | null; goals: string | null }[];
};

const date = (value: string) => new Date(value).toLocaleString("es-MX", {
  dateStyle: "medium", timeStyle: "short",
});

export function CardCoaching({ rid, close }: { rid: string; close: () => void }) {
  const [records, setRecords] = useState<Training[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    request<{records: Training[]}>({ action: "coaching", rivieraId: rid }, controller.signal)
      .then(result => {
        if (!Array.isArray(result.records)) throw new Error();
        if (current) setRecords(result.records);
      })
      .catch(() => { if (current) setFailed(true); });
    const hide = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      current = false;
      controller.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [rid, attempt, close]);

  return (
    <section className="rm-box rc29-coaching" aria-label="Riviera Coaching">
      <button type="button" className="rc29-inline-link" onClick={close}>← Volver</button>
      <h2>Riviera Coaching</h2>
      {failed ? (
        <div role="alert">
          <p>No se pudo verificar el acceso. Revisa tu sesión y la vigencia de BLACK.</p>
          <button type="button" className="rc29-inline-link" onClick={() => {
            setFailed(false);
            retry(n => n + 1);
          }}>Reintentar</button>
        </div>
      ) : !records ? <p role="status">Consultando tu expediente…</p> :
        records.length === 0 ? (
          <div>
            <h3>Sin coach vinculado</h3>
            <p>Solicita a tu club que asigne un coach a tu Riviera ID y acepta la invitación en tu correo.</p>
            <button type="button" className="rc29-inline-link" onClick={() => {
              setRecords(undefined);
              retry(n => n + 1);
            }}>Ya acepté la invitación · Verificar</button>
          </div>
        ) : records.map(({club, next, history}, index) => (
          <article key={index}>
            <h3>{club} · Coach {index + 1}</h3>
            <strong>Próxima clase</strong>
            {next ? <p>{date(next.starts)} · {next.focus || "Entrenamiento"}<br />{next.message}</p>
              : <p>Sin clases programadas.</p>}
            <strong>Seguimiento reciente</strong>
            {!history.length && <p>Aún no hay clases completadas.</p>}
            {history.map((item, i) => (
              <div key={i}>
                <p>{date(item.starts)} · {item.focus || "Entrenamiento"}</p>
                {item.progress && <p>{item.progress}</p>}
                {item.goals && <p>Próximos objetivos · {item.goals}</p>}
              </div>
            ))}
          </article>
        ))}
    </section>
  );
}
