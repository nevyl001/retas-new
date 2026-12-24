import React, { useState, useEffect } from "react";
import { request } from "./client";
import "./clubInbox.css";

type Player = { rid: string; name: string; visits: number };
type Audience = { minimum: number | null; players: Player[] };
type Contact = {
  locked?: boolean;
  email?: string;
  phone?: string;
  drafted?: boolean;
};
type Preferences = {
  club: string;
  name: string;
  invitations: boolean;
  email: boolean;
  phone: boolean;
};
type Inbox = {
  clubs: Preferences[];
  messages: {
    name: string;
    body: string;
    id: string;
    read_at: string | null;
    sent_at: string;
  }[];
  push: boolean;
  publicKey: string | null;
};

const clubCall = <T,>(command: string, args = {}) =>
  request<T>({ action: "network", operation: "inbox", command, ...args });
export function ClubInvitations() {
  const [open, toggle] = useState(false);
  return (
    <details
      className="ci-panel"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>Invitaciones a jugadores</summary>
      {open && <Composer />}
    </details>
  );
}

function Composer() {
  const [audience, set] = useState<Audience>();
  const [minimum, edit] = useState("");
  const [search, filter] = useState("");
  const [selected, select] = useState<Player[]>([]);
  const player = selected.length === 1 ? selected[0] : undefined;
  const [report, reportResults] = useState<string[]>([]);
  const [review, confirm] = useState(false);
  function choose(next: Player[]) {
    select(next);
    show(undefined);
    confirm(false);
    say("");
    reportResults([]);
  }
  function personalize(text: string, p: Player) {
    return text.trim().replace(/\{nombre\}/g, () => p.name);
  }
  const [body, write] = useState("");
  const [contact, show] = useState<Contact>();
  const [busy, wait] = useState(false);
  const [status, say] = useState("");
  async function run(task: () => Promise<void>) {
    if (busy) return;
    wait(true);
    say("");
    try {
      await task();
    } catch {
      show(undefined);
      say(
        "No se pudo confirmar la operación. Revisa los permisos y vuelve a consultar.",
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let active = true;
    clubCall<Audience>("audience")
      .then((a) => {
        if (active) {
          set(a);
          edit(String(a.minimum || ""));
        }
      })
      .catch(() => {
        if (active)
          say(
            "No se pudo cargar la configuración. Cierra y vuelve a abrir esta sección.",
          );
      });
    return () => {
      active = false;
    };
  }, []);
  async function query(save: boolean) {
    if (save) choose([]);
    confirm(false);
    show(undefined);
    if (save) await clubCall("rule", { minimum: Number(minimum) });
    const data = await clubCall<Audience>("audience", {
      search: save ? "" : search.trim().toUpperCase(),
    });
    if (save) filter("");
    if (data.minimum !== audience?.minimum) choose([]);
    set(data);
    edit(String(data.minimum || ""));
    if (save) say("Mínimo guardado para este club.");
  }
  return (
    <div className="ci-content">
      {audience ? (
        <fieldset disabled={busy}>
          <form
            className="ci-line"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => query(true));
            }}
          >
            <label>
              Visitas válidas en este club
              <input
                type="number"
                required
                min={1}
                max={999}
                value={minimum}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button disabled={Number(minimum) === audience.minimum}>
              Guardar mínimo
            </button>
          </form>
          <small>
            Solo aparecen jugadores que aceptan invitaciones y cumplen el
            mínimo. Una por jugador cada 7 días.
          </small>
          {audience.minimum && Number(minimum) === audience.minimum && (
            <>
              <form
                className="ci-line"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => query(false));
                }}
              >
                <label>
                  Riviera ID
                  <input
                    value={search}
                    pattern="[Rr][Ii][Vv]-[0-9]{8}"
                    placeholder="RIV-00000000"
                    onChange={(e) => filter(e.target.value)}
                  />
                </label>
                <button>Buscar</button>
              </form>
              <small>
                Últimos 20 elegibles · Busca por ID para agregar a otros
                jugadores.
              </small>
              <div className="ci-players">
                {audience.players.map((p) => {
                  const checked = selected.some((x) => x.rid === p.rid);
                  return (
                    <label key={p.rid}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selected.length >= 20}
                        onChange={() =>
                          choose(
                            checked
                              ? selected.filter((x) => x.rid !== p.rid)
                              : [...selected, p],
                          )
                        }
                      />
                      <span>
                        <strong>{p.name}</strong>
                        <small>
                          {p.rid} · {p.visits}{" "}
                          {p.visits === 1 ? "visita" : "visitas"}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>
              {!audience.players.length && (
                <p>
                  Sin coincidencias elegibles. Revisa el ID, las visitas y el
                  permiso del jugador.
                </p>
              )}
              {selected.length > 0 && (
                <>
                  <div className="ci-selection">
                    <strong>{selected.length} de 20 seleccionados</strong>
                    {selected.map((p) => (
                      <button
                        type="button"
                        key={p.rid}
                        aria-label={"Quitar " + p.rid}
                        onClick={() =>
                          choose(selected.filter((x) => x.rid !== p.rid))
                        }
                      >
                        {p.name} · {p.rid} ×
                      </button>
                    ))}
                    <button type="button" onClick={() => choose([])}>
                      Limpiar selección
                    </button>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (
                        !selected.length ||
                        selected.some(
                          (p) =>
                            !personalize(body, p) ||
                            personalize(body, p).length > 360,
                        )
                      )
                        return;
                      if (!review) {
                        confirm(true);
                        return;
                      }
                      void run(async () => {
                        const pending: Player[] = [];
                        const rows: string[] = [];
                        const queue = selected.slice();
                        show(undefined);
                        reportResults([]);
                        async function deliver() {
                          while (queue.length) {
                            const p = queue.shift();
                            if (!p) return;
                            let outcome = "";
                            try {
                              const result = await clubCall<{
                                ok?: boolean;
                                limited?: boolean;
                                push?: string;
                              }>("send", {
                                rid: p.rid,
                                body: personalize(body, p),
                              });
                              if (result.limited)
                                outcome = "Límite semanal · Sin envío";
                              else if (result.ok)
                                outcome =
                                  "En Riviera Card" +
                                  (result.push === "accepted"
                                    ? " · Alerta aceptada por el servicio"
                                    : result.push === "failed"
                                      ? " · Falló la alerta móvil"
                                      : " · Sin alerta móvil");
                              else throw Error();
                            } catch {
                              pending.push(p);
                              outcome =
                                "Sin confirmar · Revisa antes de reintentar";
                            }
                            rows.push(p.rid + " · " + outcome);
                            reportResults([...rows]);
                          }
                        }
                        await Promise.all(
                          Array.from(
                            { length: Math.min(3, selected.length) },
                            deliver,
                          ),
                        );
                        confirm(false);
                        if (!pending.length) write("");
                        if (!player || pending.length) select(pending);
                        say(
                          "Proceso terminado. Consulta el resultado por Riviera ID.",
                        );
                      });
                    }}
                  >
                    <label>
                      Invitación para{" "}
                      {player ? player.name : selected.length + " jugadores"}
                      <textarea
                        rows={3}
                        maxLength={360}
                        required
                        placeholder="Hola {nombre}, este viernes disfruta un 10 % de descuento y una bebida."
                        value={body}
                        onChange={(e) => {
                          write(e.target.value);
                          confirm(false);
                          reportResults([]);
                          say("");
                        }}
                      />
                    </label>
                    <small>
                      Usa {"{nombre}"} para personalizar cada mensaje. Hasta 360
                      caracteres por invitación.
                    </small>
                    {selected.some(
                      (p) => personalize(body, p).length > 360,
                    ) && (
                      <p role="alert">
                        Acorta el mensaje para que quepan todos los nombres.
                      </p>
                    )}
                    {review && (
                      <div className="ci-preview">
                        <strong>
                          Vista previa · Cada jugador recibe solo su invitación
                        </strong>
                        {selected.map((p) => (
                          <p key={p.rid}>
                            <strong>{p.rid}</strong>
                            <br />
                            {personalize(body, p)}
                          </p>
                        ))}
                      </div>
                    )}
                    <button
                      className="rn-main"
                      disabled={selected.some(
                        (p) =>
                          !personalize(body, p) ||
                          personalize(body, p).length > 360,
                      )}
                    >
                      {review
                        ? "Enviar a Riviera Card · " + selected.length
                        : "Revisar invitación"}
                    </button>
                  </form>
                </>
              )}
              {player && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void run(async () =>
                        show(
                          await clubCall<Contact>("contact", {
                            rid: player.rid,
                          }),
                        ),
                      )
                    }
                  >
                    Consultar contacto autorizado
                  </button>
                  {contact && (
                    <div>
                      {contact.locked ? (
                        <p>
                          Requiere una invitación leída y vigente en Riviera
                          Card.
                        </p>
                      ) : (
                        <>
                          <p>Correo · {contact.email || "No disponible"}</p>
                          <p>Teléfono · {contact.phone || "No disponible"}</p>
                          {contact.email && !contact.drafted && (
                            <button
                              type="button"
                              onClick={() =>
                                void run(async () => {
                                  const draft = await clubCall<{
                                    email: string;
                                    body: string;
                                  }>("email", { rid: player.rid });
                                  show(undefined);
                                  if (!draft.email) throw Error();
                                  const subject = encodeURIComponent(
                                    "Tu invitación en Riviera Open",
                                  );
                                  window.location.href =
                                    "mailto:" +
                                    encodeURIComponent(draft.email).replace(
                                      "%40",
                                      "@",
                                    ) +
                                    "?subject=" +
                                    subject +
                                    "&body=" +
                                    encodeURIComponent(draft.body);
                                  say(
                                    "Borrador preparado. Revisa y confirma el envío en tu aplicación de correo.",
                                  );
                                })
                              }
                            >
                              Preparar copia en mi correo
                            </button>
                          )}
                          {contact.drafted && (
                            <small>
                              Ya se preparó una copia de esta invitación.
                            </small>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </fieldset>
      ) : (
        !status && <p>Consultando jugadores…</p>
      )}
      <div role="status">{busy ? "Procesando…" : status}</div>
      {report.length > 0 && (
        <ul>
          {report.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PlayerInbox({ rid }: { rid: string }) {
  const [open, toggle] = useState(() =>
    /^#mensajes(?:\/|$)/.test(window.location.hash),
  );
  return (
    <details
      className="rm-box ci-player"
      open={open}
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>Mensajes de clubes</summary>
      {open && <InboxContent rid={rid} />}
    </details>
  );
}

function InboxContent({ rid }: { rid: string }) {
  const [data, set] = useState<Inbox>();
  const target = window.location.hash.split("/")[1];
  const focused = React.useRef(false);
  useEffect(() => {
    if (!data || !target || focused.current) return;
    focused.current = true;
    const item = document.getElementById("invitation-" + target);
    if (item instanceof HTMLDetailsElement) {
      item.open = true;
      item.scrollIntoView?.({ block: "center" });
    } else say("Esta invitación ya no está disponible.");
  }, [data, target]);
  const [busy, wait] = useState(false);
  const [status, say] = useState("");
  const call = <T,>(operation: string, args = {}) =>
    request<T>({ action: "clubInbox", rivieraId: rid, operation, ...args });
  useEffect(() => {
    let live = true;
    const load = () =>
      request<Inbox>({
        action: "clubInbox",
        rivieraId: rid,
        operation: "inbox",
      })
        .then((v) => {
          if (!Array.isArray(v?.messages) || !Array.isArray(v?.clubs))
            throw new Error();
          if (live) set(v);
        })
        .catch(() => {
          if (live) say("No se pudieron cargar tus mensajes.");
        });
    void load();
    return () => {
      live = false;
    };
  }, [rid]);
  const available =
    typeof window !== "undefined" &&
    "PushManager" in window &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    window.location.pathname.startsWith("/mi-riviera-card/");
  async function change(operation: string, args = {}) {
    if (busy) return;
    wait(true);
    say("");
    try {
      if (operation === "push" && !data?.push) {
        if (!data?.publicKey || !available) return;
        if ((await Notification.requestPermission()) !== "granted") {
          say("Permiso de notificaciones desactivado en este dispositivo.");
          return;
        }
        const reg =
          await navigator.serviceWorker.getRegistration("/mi-riviera-card/");
        if (!reg?.active) {
          say("Vuelve a abrir tu tarjeta e inténtalo de nuevo.");
          return;
        }
        const subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: data.publicKey,
        });
        args = { subscription: subscription.toJSON() };
      }
      await call(operation, args);
      set(await call<Inbox>("inbox"));
      if (operation === "preferences" || operation === "push")
        say("Preferencias guardadas.");
    } catch {
      say("No se pudo confirmar el cambio. Vuelve a abrir Mi actividad.");
    } finally {
      wait(false);
    }
  }
  return (
    <div>
      {data ? (
        <fieldset disabled={busy}>
          {data.messages.length === 0 ? (
            <p>Aquí recibirás las invitaciones que autorices.</p>
          ) : (
            data.messages.map((m) => (
              <details
                key={m.id}
                id={"invitation-" + m.id}
                onToggle={(e) => {
                  if (e.currentTarget.open && !m.read_at)
                    void change("read", { id: m.id });
                }}
              >
                <summary>
                  {!m.read_at && "Nuevo · "}
                  {m.name} · {new Date(m.sent_at).toLocaleDateString("es-MX")}
                </summary>
                <p>{m.body}</p>
                <button onClick={() => void change("hide", { id: m.id })}>
                  Descartar
                </button>
              </details>
            ))
          )}
          <details>
            <summary>Preferencias de invitaciones</summary>
            <small>
              Hasta 3 invitaciones por semana. Guardamos las 10 últimas visibles
              durante 30 días.
            </small>
            {!data.clubs.length && (
              <p>Los clubes aparecen después de tu primera visita validada.</p>
            )}
            {data.clubs.map((c) => (
              <div key={c.club} className="ci-choice">
                <strong>{c.name}</strong>
                {(["invitations", "email", "phone"] as const).map(
                  (k) =>
                    (k === "invitations" || c.invitations) && (
                      <label key={k}>
                        <input
                          type="checkbox"
                          checked={c[k]}
                          onChange={() =>
                            void change("preferences", { ...c, [k]: !c[k] })
                          }
                        />
                        {k === "invitations"
                          ? "Recibir invitaciones en Riviera Card"
                          : k === "email"
                            ? "Compartir mi correo y permitir una copia"
                            : "Compartir mi teléfono"}
                      </label>
                    ),
                )}
                {c.invitations && (
                  <small>
                    El club verá solo los datos autorizados cuando leas su
                    invitación. Puedes retirar el permiso aquí.
                  </small>
                )}
              </div>
            ))}
            {data.publicKey && (available || data.push) ? (
              <button onClick={() => void change("push")}>
                {data.push
                  ? "Desactivar alertas móviles"
                  : "Activar alertas en este celular"}
              </button>
            ) : data.publicKey &&
              window.location.pathname.startsWith("/mi-riviera-card/") ? (
              <small>
                Abre la tarjeta instalada en tu celular para activar alertas en
                un navegador compatible.
              </small>
            ) : data.publicKey ? (
              <a href={"/mi-riviera-card/" + rid + "#mensajes"}>
                Abrir Riviera Card para configurar alertas
              </a>
            ) : (
              <small>Alertas móviles aún no disponibles.</small>
            )}
          </details>
        </fieldset>
      ) : (
        !status && <p>Consultando mensajes…</p>
      )}
      <div role="status">{status}</div>
    </div>
  );
}
