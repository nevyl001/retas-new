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
  const [player, select] = useState<Player>();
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
    select(undefined);
    show(undefined);
    write("");
    if (save) await clubCall("rule", { minimum: Number(minimum) });
    const data = await clubCall<Audience>("audience", {
      search: save ? "" : search.trim().toUpperCase(),
    });
    if (save) filter("");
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
              {audience.players.length ? (
                <label>
                  Elegir jugador · Últimos 20 elegibles
                  <select
                    value={player?.rid || ""}
                    onChange={(e) => {
                      select(
                        audience.players.find((p) => p.rid === e.target.value),
                      );
                      write("");
                      show(undefined);
                      say("");
                    }}
                  >
                    <option value="">Seleccionar</option>
                    {audience.players.map((p) => (
                      <option value={p.rid} key={p.rid}>
                        {p.name} · {p.rid} · {p.visits} visitas
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>Aún no hay jugadores disponibles para esta consulta.</p>
              )}
              {player && (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const result = await clubCall<{
                          limited?: boolean;
                          push?: string;
                        }>("send", { rid: player.rid, body });
                        if (result.limited) {
                          say(
                            "El jugador alcanzó el límite semanal. No se envió otra invitación.",
                          );
                          return;
                        }
                        write("");
                        show(undefined);
                        say(
                          "Entregada en Riviera Card." +
                            (result.push === "failed"
                              ? " La alerta móvil no se pudo enviar."
                              : ""),
                        );
                      });
                    }}
                  >
                    <label>
                      Invitación para {player.name}
                      <textarea
                        rows={3}
                        maxLength={360}
                        required
                        placeholder="Te esperamos en la cancha. Este viernes disfruta un 10% de descuento y una bebida."
                        value={body}
                        onChange={(e) => write(e.target.value)}
                      />
                    </label>
                    <small>{body.length} / 360 · Primero en Riviera Card</small>
                    <button className="rn-main" disabled={!body.trim()}>
                      Enviar a Riviera Card
                    </button>
                  </form>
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
    </div>
  );
}

export function PlayerInbox({ rid }: { rid: string }) {
  const [open, toggle] = useState(() => window.location.hash === "#mensajes");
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
