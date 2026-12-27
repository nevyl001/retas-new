import React, { useState } from "react";
import { request } from "./client";

export type Enrollment = {
  type: "enrollment";
  id: string;
  title: string;
  name: string;
  sent_at: string;
  read_at: string | null;
  cta_url: string;
};

export function EnrollmentNotices({ items, rid, update }: {
  items: Enrollment[];
  rid: string;
  update: React.Dispatch<React.SetStateAction<Enrollment[]>>;
}) {
  const [error, setError] = useState(false);
  async function change(id: string, operation: "read" | "hide") {
    setError(false);
    try {
      await request({ action: "clubInbox", operation, rivieraId: rid, enrollment: true, id });
      update(rows => operation === "hide" ? rows.filter(row => row.id !== id) :
        rows.map(row => row.id === id ? { ...row, read_at: new Date().toISOString() } : row));
    } catch { setError(true); }
  }
  return <>
    {items.map(row => (
      <article key={row.id} className="rc29-notif-item rc29-enrollment">
        <small>{row.name} · <time dateTime={row.sent_at}>{new Date(row.sent_at).toLocaleString("es-MX")}</time></small>
        <strong>{row.title}</strong>
        <a href={row.cta_url}>Ver convocatoria →</a>
        <div>
          {!row.read_at && <button type="button" className="rc29-inline-link"
            onClick={() => void change(row.id, "read")}>Marcar como leída</button>}
          <button type="button" className="rc29-inline-link"
            onClick={() => void change(row.id, "hide")}>Descartar</button>
        </div>
      </article>
    ))}
    {error && <small role="alert">No se pudo actualizar el aviso.</small>}
  </>;
}
