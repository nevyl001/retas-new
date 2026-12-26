import React, { useState } from "react";
import { request } from "./client";
import { catalog, Catalog } from "./PrivilegesAdmin";

const kinds = {
  promotions: "Promociones de Privileges",
  birthday: "Felicitaciones de cumpleaños",
  reviews: "Reseñas después de visitas",
};
type Kind = keyof typeof kinds;
type Data = {
  preferences?: Record<Kind, boolean>;
  prizes?: string[];
  messages?: { title: string; link?: string; id: string }[];
  offers?: { id: string; title: string }[];
  rows?: { kind: Kind; id: string; starts: string; ends: string }[];
};
export function Messages({ rid }: { rid?: string }) {
  const [data, set] = useState<Data>(),
    [clubs, list] = useState<Catalog>(),
    [kind, pick] = useState<Kind>("promotions"),
    [error, fail] = useState(false),
    [busy, wait] = useState(false);
  async function call(operation: string, input: object = {}) {
    wait(true);
    fail(false);
    try {
      if (!rid && !clubs) list(await catalog());
      set(
        await request<Data>({
          action: "messages",
          admin: !rid,
          rivieraId: rid,
          operation,
          input,
        }),
      );
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="rm-box"
      onToggle={(e) => {
        if (e.currentTarget.open) void call(rid ? "read" : "manage");
      }}
    >
      <summary>
        {rid ? "Avisos y preferencias" : "Programar avisos en Riviera Privileges"}
      </summary>
      {error && <p role="alert">No se pudo completar la operación.</p>}
      {busy && <small role="status">Consultando…</small>}
      {data &&
        !busy &&
        (rid ? (
          <>
            <p>
              Solo dentro de Riviera Privileges. Puedes cambiar tus preferencias
              cuando quieras.
            </p>
            {data.prizes?.map((p, i) => <p key={i}>Premio reservado · {p}</p>)}
            {data.messages?.map((m) => (
              <div key={m.id}>
                <p>{m.title}</p>
                {m.link && (
                  <a href={m.link} target="_blank" rel="noreferrer">
                    Compartir mi opinión
                  </a>
                )}
                <button onClick={() => call("dismiss", { id: m.id })}>
                  Descartar
                </button>
              </div>
            ))}
            {(Object.keys(kinds) as Kind[]).map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={!!data.preferences?.[k]}
                  onChange={(e) =>
                    call("preferences", {
                      promotions: false,
                      birthday: false,
                      reviews: false,
                      ...data.preferences,
                      [k]: e.target.checked,
                    })
                  }
                />
                {kinds[k]}
                {k === "birthday" ? " con mi fecha registrada" : ""}
              </label>
            ))}
          </>
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void call("create", {
                  ...Object.fromEntries(f.entries()),
                  id: crypto.randomUUID(),
                  starts: new Date(String(f.get("starts"))).toISOString(),
                  ends: new Date(String(f.get("ends"))).toISOString(),
                });
              }}
            >
              <label>
                Tipo
                <select
                  name="kind"
                  value={kind}
                  onChange={(e) => pick(e.target.value as Kind)}
                >
                  {Object.entries(kinds).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {kind === "promotions" && (
                <label>
                  Beneficio
                  <select name="benefit" required>
                    <option value="">Seleccionar</option>
                    {data.offers?.map((o) => (
                      <option value={o.id} key={o.id}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {kind === "reviews" && (
                <label>
                  Enlace oficial de reseñas en Google
                  <input type="url" required name="link" />
                </label>
              )}
              <label>
                Membresía
                <select name="plan">
                  <option value="">Todas</option>
                  <option value="ID">ESSENTIAL</option>
                  <option>BLACK</option>
                </select>
              </label>
              <label>
                Club de registro
                <select name="club">
                  <option value="">Todos</option>
                  {clubs?.clubs.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Categoría exacta (opcional)
                <input name="category" maxLength={80} />
              </label>
              <label>
                Desde · hora local
                <input type="datetime-local" name="starts" required />
              </label>
              <label>
                Hasta · hora local
                <input type="datetime-local" name="ends" required />
              </label>
              <button>Programar aviso interno</button>
            </form>
            {data.rows?.map((n) => (
              <div key={n.id}>
                {kinds[n.kind]} · {new Date(n.starts).toLocaleString()} –{" "}
                {new Date(n.ends).toLocaleString()}{" "}
                <button onClick={() => call("stop", { id: n.id })}>
                  Desactivar
                </button>
              </div>
            ))}
          </>
        ))}
    </details>
  );
}
