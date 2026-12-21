import React, { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import "./WebPublications.css";

type EventOption = { id: string; name: string };
type Entry = {
  id?: string;
  revision?: string;
  tournament_id: string | null;
  name: string;
  image: string;
  website: string;
  description: string;
  club: string;
  location: string;
  event_date: string | null;
  genre: string | null;
  status: string | null;
  registration_open: boolean;
  categories: string[];
  visible: boolean;
};
const table = "riviera_web_publications";
const empty: Entry = {
  tournament_id: null,
  name: "",
  image: "",
  website: "",
  description: "",
  club: "",
  location: "",
  event_date: null,
  genre: null,
  status: null,
  registration_open: false,
  categories: [],
  visible: false,
};
const btn = "admin-cc__btn";
export function WebPublications() {
  const [list, setList] = useState<Entry[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [entry, edit] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(true);
  const [message, notify] = useState("");
  async function load() {
    setBusy(true);
    try {
      const [a, b] = await Promise.all([
        supabase.from(table).select("*").order("name"),
        supabase.rpc("riviera_web_events"),
      ]);
      if (a.error || b.error) throw new Error();
      setList(a.data || []);
      setEvents(b.data || []);
    } catch {
      notify(
        "No se pudo actualizar el listado. Vuelve a cargarlo antes de editar.",
      );
      setList([]);
      setEvents([]);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save(item: Entry, visible: boolean) {
    setBusy(true);
    notify("");
    try {
      const { id, revision, ...fields } = item;
      const values = {
        ...fields,
        visible,
        name: item.name.trim(),
        revision: crypto.randomUUID(),
      };
      const query = id
        ? supabase
            .from(table)
            .update(values)
            .eq("id", id)
            .eq("revision", revision)
        : supabase.from(table).insert(values);
      const { error } = await query.select("id").single();
      if (error) {
        notify(
          error.code === "23505"
            ? "Ya existe una ficha. Edita la existente."
            : "No se guardó. Verifica las URL HTTPS, los campos y la versión de la ficha.",
        );
        return;
      }
      edit(null);
      notify(visible ? "Ficha publicada." : "Ficha guardada y oculta.");
      await load();
    } catch {
      notify("No se confirmó el guardado. Recarga antes de reintentar.");
    } finally {
      setBusy(false);
    }
  }
  function field(
    key:
      | "name"
      | "club"
      | "location"
      | "image"
      | "website"
      | "description"
      | "event_date",
    label: string,
    type = "text",
    required = true,
  ) {
    return (
      entry && (
        <label>
          {label}
          <input
            type={type}
            required={required}
            pattern={type === "url" ? "https://.*" : undefined}
            value={entry[key] ?? ""}
            onChange={(e) => edit({ ...entry, [key]: e.target.value })}
          />
        </label>
      )
    );
  }
  const available = (x: Entry) =>
    !x.tournament_id || events.some((t) => t.id === x.tournament_id);
  return (
    <section className="admin-dash__section-stack ro-web">
      <article className="admin-dash__panel">
        <h2>Torneos y patrocinadores</h2>
        <p>
          Solo las fichas publicadas aparecen en Riviera Open. Editarlas no
          cambia la competencia.
        </p>
        <div className="ro-web-actions">
          <button
            disabled={busy}
            className={btn}
            onClick={() =>
              edit({
                ...empty,
                tournament_id: "",
                genre: "Open",
                status: "upcoming",
              })
            }
          >
            Nuevo torneo
          </button>
          <button
            disabled={busy}
            className={btn}
            onClick={() => edit({ ...empty })}
          >
            Nuevo patrocinador
          </button>
          <button
            className={btn}
            disabled={busy}
            onClick={() => {
              notify("");
              edit(null);
              void load();
            }}
          >
            Recargar
          </button>
        </div>
        <div role="status">{busy ? "Actualizando…" : message}</div>
      </article>
      {entry && (
        <form
          className="admin-dash__panel"
          onSubmit={(e) => {
            e.preventDefault();
            const submit = (e.nativeEvent as SubmitEvent).submitter;
            void save(entry, submit?.getAttribute("value") === "publish");
          }}
        >
          <h3>{entry.tournament_id === null ? "Patrocinador" : "Torneo"}</h3>
          {entry.tournament_id !== null && (
            <>
              <label>
                Torneo Express público
                <select
                  required
                  disabled={!!entry.id}
                  value={entry.tournament_id}
                  onChange={(e) =>
                    edit({
                      ...entry,
                      tournament_id: e.target.value,
                      name:
                        events.find((t) => t.id === e.target.value)?.name ?? "",
                    })
                  }
                >
                  <option value="">Selecciona una competencia</option>
                  {events.map((t) => (
                    <option
                      key={t.id}
                      value={t.id}
                      disabled={list.some(
                        (x) => x.tournament_id === t.id && entry.id !== x.id,
                      )}
                    >
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              {field("event_date", "Fecha", "date")}
              {field("club", "Club")}
              {field("location", "Ubicación")}
              <label>
                Rama
                <select
                  value={entry.genre ?? ""}
                  onChange={(e) => edit({ ...entry, genre: e.target.value })}
                >
                  <option>Open</option>
                  <option value="Women">Femenil</option>
                </select>
              </label>
              <label>
                Estado
                <select
                  value={entry.status ?? ""}
                  onChange={(e) => edit({ ...entry, status: e.target.value })}
                >
                  <option value="upcoming">Próximo</option>
                  <option value="in-progress">En curso</option>
                  <option value="completed">Finalizado</option>
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={entry.registration_open}
                  onChange={(e) =>
                    edit({ ...entry, registration_open: e.target.checked })
                  }
                />{" "}
                Inscripción abierta
              </label>
              <div className="ro-web-actions">
                Categorías{" "}
                {["Open", "1", "2", "3", "4", "5", "6"].map((c) => (
                  <label key={c}>
                    <input
                      type="checkbox"
                      checked={entry.categories.includes(c)}
                      onChange={(e) =>
                        edit({
                          ...entry,
                          categories: e.target.checked
                            ? [...entry.categories, c]
                            : entry.categories.filter((k) => k !== c),
                        })
                      }
                    />{" "}
                    {c}
                  </label>
                ))}
              </div>
              {field("description", "Descripción", "text", false)}
            </>
          )}
          {field("name", "Nombre público")}
          {field(
            "image",
            entry.tournament_id === null
              ? "Logo público HTTPS"
              : "Foto pública HTTPS (opcional)",
            "url",
            entry.tournament_id === null,
          )}
          {entry.tournament_id === null &&
            field("website", "Sitio web HTTPS", "url")}
          <div className="ro-web-actions">
            <button className={btn} disabled={busy} value="hide">
              Guardar y ocultar
            </button>
            <button
              className={btn + " admin-cc__btn--primary"}
              disabled={busy || !available(entry)}
              value="publish"
            >
              Guardar y publicar
            </button>
            <button type="button" className={btn} onClick={() => edit(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {!busy && !list.length && <p>No hay fichas guardadas.</p>}
      {list.map((x) => (
        <article key={x.id} className="admin-dash__panel">
          <strong>{x.name}</strong>
          <span>
            {x.tournament_id ? "Torneo" : "Patrocinador"} ·{" "}
            {x.visible && available(x) ? "Publicado" : "Oculto"}
            {!available(x) ? " · Competencia no disponible" : ""}
          </span>
          <div className="ro-web-actions">
            <button
              className={btn}
              disabled={busy}
              onClick={() => {
                edit(x);
                notify("");
              }}
            >
              Editar
            </button>
            <button
              className={btn}
              disabled={busy || (!x.visible && !available(x))}
              onClick={() => void save(x, !x.visible)}
            >
              {x.visible ? "Ocultar" : "Publicar"}
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
