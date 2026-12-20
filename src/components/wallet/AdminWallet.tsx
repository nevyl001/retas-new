import PilotControl from "./PilotControl";
import MembershipAdmin from "./MembershipAdmin";
import React, { useState } from "react";
import { request, walletError } from "./client";
import { isValidRivieraId } from "../../lib/rivieraJugadores/rivieraIdDisplay";
import "./wallet.css";
import { MasterNetwork } from "./Network";

type Contact = { name: string; rid: string; email: boolean; phone: boolean };
type Row = {
  id: string;
  riviera_id: string;
  created_at: string;
  activated_at: string | null;
  selected_at: string | null;
  revoked_at: string | null;
};
type Operation = {
  at: string;
  operation: string;
  actor: string | null;
  provider: string | null;
  error_code: string | null;
};
const date = (s: string | null) =>
  s ? new Date(s).toLocaleString("es-MX") : "—";
const labels: Record<string, string> = {
  authorize: "Código autorizado",
  activate: "Activación",
  issue: "Emisión",
  sync: "Sincronización",
  revoke: "Revocación",
  superseded: "Cambio posterior",
  verify: "Verificación QR",
};

export default function AdminWallet() {
  const [open, setOpen] = useState(false);
  const [rid, setRid] = useState("");
  const [qr, setQr] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reference, setReference] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [page, setPage] = useState(0);
  const [player, setPlayer] = useState<{
    id: string;
    nombre: string;
    email: boolean;
    phone: boolean;
  } | null>(null);
  const [history, setHistory] = useState<{
    id: string;
    events: Operation[];
  } | null>(null);
  const call = <T,>(action: string, params: Record<string, unknown> = {}) =>
    request<T>({ admin: true, action, ...params });
  async function list(start: number) {
    const result = await call<{ rows: Row[] }>("list", {
      rivieraId: rid,
      offset: start,
    });
    setRows(result.rows);
    setOffset(start);
  }
  async function act(action: string, id?: string, start = 0) {
    if (busy) return;
    if (
      action === "revoke" &&
      !window.confirm(
        "¿Revocar esta credencial en todos los dispositivos? El QR dejará de ser válido.",
      )
    )
      return;
    if (
      action === "authorize" &&
      !window.confirm(
        "Confirmo que verifiqué personalmente la identidad de " +
          player?.nombre +
          " y comprobé en persona la recepción de una llamada al número registrado y la referencia en su dispositivo. No autorizar sin ambas comprobaciones.",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    setReference("");
    setHistory(null);
    try {
      if (action === "completeContact" && player) {
        if (
          !window.confirm(
            "Confirmo que comprobé presencialmente la titularidad de " +
              rid +
              " y que el jugador autorizó completar únicamente los datos faltantes.",
          )
        )
          return;
        const email = player.email
          ? undefined
          : window.prompt("Correo del titular");
        const phone = player.phone
          ? undefined
          : window.prompt("Teléfono del titular");
        if (email === null || phone === null) return;
        await call(action, {
          id: player.id,
          rivieraId: rid,
          email,
          phone,
          verified: true,
        });
        setPlayer(null);
        setNotice(
          "Datos completados. El jugador debe verificar el correo y su teléfono.",
        );
      } else if (action === "contacts") {
        const result = await call<{ rows: Contact[] }>("contacts", {
          offset: start,
        });
        setContacts(result.rows);
        setPage(start);
      } else if (action === "lookup")
        setPlayer(await call("lookup", { rivieraId: rid }));
      else if (action === "history" && id) {
        const result = await call<{ events: Operation[] }>("history", { id });
        setHistory({ id, events: result.events });
      } else if (action === "verify") {
        const result = await call<{ name: string; rid: string }>("verify", {
          qr: qr.trim(),
        });
        setQr("");
        setNotice("Credencial vigente · " + result.rid + " · " + result.name);
      } else {
        if (action === "authorize") {
          await call("authorize", {
            reference,
            id,
            rivieraId: rid,
            verified: true,
            phoneVerified: true,
          });
          setNotice("Acceso autorizado en el dispositivo solicitante.");
          setPlayer(null);
        }
        if (action === "revoke" || action === "sync") {
          await call(action, { id });
          setNotice(
            action === "sync"
              ? "Actualización solicitada."
              : "Credencial revocada.",
          );
        }
        await list(start);
      }
    } catch (err) {
      setNotice(walletError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="rid-wallet rid-wallet--admin"
      aria-label="Gestión de credenciales"
    >
      <button
        className="rid-wallet__toggle"
        type="button"
        disabled={busy}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setReference("");
          setPlayer(null);
          setQr("");
          setHistory(null);
          if (!open) void act("list");
        }}
      >
        RIVIERA MEMBERSHIPS <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="rid-wallet__body">
          {process.env.REACT_APP_RIVIERA_RESTRICTED === "true" && (
            <PilotControl />
          )}
          <MembershipAdmin />
          <MasterNetwork />
          <fieldset disabled={busy}>
            <label>
              Riviera ID
              <input
                value={rid}
                placeholder="RIV-XXXXXXXX"
                onChange={(e) => {
                  setRid(e.target.value.trim().toUpperCase());
                  setPlayer(null);
                  setReference("");
                  setRows([]);
                  setOffset(0);
                  setNotice("");
                }}
              />
            </label>
            <div className="rid-wallet__actions">
              <button
                type="button"
                disabled={!!rid && !isValidRivieraId(rid)}
                onClick={() => void act("list")}
              >
                Consultar credenciales
              </button>
              <button
                type="button"
                disabled={!isValidRivieraId(rid)}
                onClick={() => void act("lookup")}
              >
                Identificar titular
              </button>
            </div>
            <details>
              <summary>Datos de contacto por identidad</summary>
              <button type="button" onClick={() => void act("contacts")}>
                Consultar jugadores
              </button>
              {contacts.map((c) => (
                <p key={c.rid}>
                  {c.name} · {c.rid} · Correo {c.email ? "sí" : "no"} · Teléfono{" "}
                  {c.phone ? "sí" : "no"}
                </p>
              ))}
              {page > 0 && (
                <button
                  type="button"
                  onClick={() => void act("contacts", undefined, page - 25)}
                >
                  Anterior
                </button>
              )}
              {contacts.length === 25 && (
                <button
                  type="button"
                  onClick={() => void act("contacts", undefined, page + 25)}
                >
                  Siguiente
                </button>
              )}
            </details>
            {player && (
              <div>
                <p>
                  {player.nombre} · {rid} · Correo {player.email ? "sí" : "no"}{" "}
                  · Teléfono {player.phone ? "sí" : "no"}
                </p>
                {(!player.email || !player.phone) && (
                  <button
                    type="button"
                    onClick={() => void act("completeContact")}
                  >
                    Completar datos faltantes en persona
                  </button>
                )}
                <label>
                  Referencia de solicitud presencial
                  <input
                    autoComplete="off"
                    value={reference}
                    onChange={(e) => setReference(e.target.value.trim())}
                    maxLength={64}
                  />
                </label>
                <button
                  type="button"
                  disabled={!/^[a-f0-9]{64}$/.test(reference)}
                  onClick={() => void act("authorize", player.id)}
                >
                  Autorizar activación o recuperación
                </button>
              </div>
            )}
            <details>
              <summary>Verificar QR</summary>
              <label>
                Contenido del QR
                <input value={qr} onChange={(e) => setQr(e.target.value)} />
              </label>
              <button
                type="button"
                disabled={!qr.trim()}
                onClick={() => void act("verify")}
              >
                Verificar vigencia
              </button>
            </details>
            <div role="status">{busy ? "Consultando…" : notice}</div>
            {!busy && !rows.length && <p>Sin credenciales para mostrar.</p>}
            {rows.map((row) => (
              <article className="rid-wallet__record" key={row.id}>
                <strong>
                  {row.riviera_id} ·{" "}
                  {row.revoked_at
                    ? "Revocada"
                    : row.selected_at && row.activated_at
                      ? "Activa · Identidad verificada"
                      : "Sin emitir"}
                </strong>
                <small>
                  {row.selected_at
                    ? "Emisión · " + date(row.selected_at)
                    : "Solicitud · " + date(row.created_at)}
                </small>
                <div className="rid-wallet__actions">
                  <button
                    type="button"
                    onClick={() => void act("history", row.id)}
                  >
                    Historial
                  </button>
                  {!row.revoked_at && (
                    <button
                      type="button"
                      onClick={() => void act("revoke", row.id, offset)}
                    >
                      Revocar
                    </button>
                  )}
                </div>
                {history?.id === row.id &&
                  history.events.map((ev, i) => (
                    <small key={i}>
                      {date(ev.at)} · {labels[ev.operation] || ev.operation}{" "}
                      {ev.provider} {ev.error_code}{" "}
                      {ev.actor && "· Admin " + ev.actor}
                    </small>
                  ))}
              </article>
            ))}
            <div className="rid-wallet__actions">
              {offset > 0 && (
                <button
                  type="button"
                  onClick={() => void act("list", undefined, offset - 25)}
                >
                  Anterior
                </button>
              )}
              {rows.length === 25 && (
                <button
                  type="button"
                  onClick={() => void act("list", undefined, offset + 25)}
                >
                  Siguiente
                </button>
              )}
            </div>
          </fieldset>
        </div>
      )}
    </section>
  );
}
