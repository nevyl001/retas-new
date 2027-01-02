import {catalog,Catalog} from "./PrivilegesAdmin";
import React, { useState, useEffect } from "react";
import { request, walletError } from "./client";
import { date, Entitlement, lastIncludedDate, localDay } from "./Membership";
type Person = {
  name: string;
  rid: string;
  category: string;home?:string;activation?:string;
  active: boolean;
  s: Entitlement;
  status: string;
};
type Dashboard = {
  total: number;
  active: number;
  free: number;
  paid: number;
  gift: number;
  soon: number;
  expired: number;
  pending: number;
  income: number;
  conversion: number;
  limits: Entitlement["limits"];
  payments: boolean;
  manualPayments: boolean;
  rows?: Person[];
};
type Event = {
  op: string;
  actor: string;
  at: string;
  details: Record<string, string>;
};
const durations = {
  "30": "30 días",
  "90": "90 días",
  year: "Un año",
  date: "Fecha personalizada",
  forever: "Indefinida hasta revocación",
};
const call = <T,>(operation: string, input: Record<string, unknown>) =>
  request<T>({ admin: true, action: "memberships", operation, input });
function Player({
  person,
  manualPayments,
  canReject,
  refresh,
}: {
  person: Person;
  manualPayments: boolean;
  canReject: boolean;
  refresh: () => Promise<void>;
}) {
  const { name, rid, category, s, active } = person;
  const [clubs,setClubs]=useState<Catalog["clubs"]>([]),[club,setClub]=useState("")
  const [grant, toggle] = useState(false),
    [reason, setReason] = useState(""),
    [note, setNote] = useState(""),
    [duration, setDuration] = useState<keyof typeof durations>("30"),
    [end, setEnd] = useState("");
  const [paidUntil, setPaidUntil] = useState("");
  const [proof, setProof] = useState("");
  const retry = React.useRef<{ key: string; id: string }>();
  const earliest = s.paidEnd && localDay(s.paidEnd) > s.today ? localDay(s.paidEnd) : s.today;
  const [reference, setRef] = useState(""),
    [events, history] = useState<Event[]>(),
    [busy, wait] = useState(false),
    [msg, say] = useState("");
  async function save(op: string) {
    if (busy) return;
    const manual = op === "confirmManual";
    const ref = reference.trim().toUpperCase();
    const memo = proof.trim();
    if (manual) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidUntil) || paidUntil < earliest)
        return say("Elige un vencimiento que incluya al menos un día nuevo de vigencia.");
      if (ref && !/^[A-Z0-9_-]{6,100}$/.test(ref))
        return say("Referencia inválida. Usa de 6 a 100 letras, números, guiones o guiones bajos. También puedes dejarla vacía y registrar una nota.");
      if (!ref && memo.length < 6)
        return say("Ingresa la referencia o una nota de comprobación de al menos 6 caracteres.");
    }
    const label =
      op === "reject"
        ? "Rechazar esta solicitud sin activar BLACK ni registrar ingresos · " +
          s.pending
        : op === "gift"
          ? "BLACK de cortesía · " +
            (duration === "date" ? end + " inclusive" : durations[duration])
          : op === "remove"
            ? "Retirar la cortesía y conservar los periodos pagados"
            : op === "origin"
              ? "Confirmar el club original según los registros de alta"
              : op === "downgrade"
                ? "Cancelar BLACK y volver a ESSENTIAL sin borrar el historial"
                : "Confirmo que verifiqué el ingreso de $" + s.price + " MXN · " +
                  (ref ? "Referencia " + ref : "Nota " + memo) +
                  " · Último día incluido " + paidUntil + " (Ciudad de México)";
    if (op !== "timeline" && !window.confirm(name + " · " + rid + "\n" + label))
      return;
    wait(true);
    say("");
    try {
      if (op === "timeline") {
        history((await call<{ events: Event[] }>("timeline", { rid })).events);
        return;
      }
      if (manual) {
        const payment = {
          rid, reference: ref, note: memo, end: paidUntil, verified: true,
          mxn: s.price, previous: s.paidEnd, order: s.pending,
        };
        const key = JSON.stringify(payment);
        if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
        const result = await call<{ ok: boolean }>(op, { ...payment, request: retry.current.id });
        if (result?.ok !== true)
          throw new Error("Pago sin confirmar. Consulta el historial antes de reintentar.");
        retry.current = undefined;
        setPaidUntil("");
        setProof("");
        setRef("");
        say("Pago registrado. Periodo pagado hasta el " + paidUntil + " inclusive.");
      } else {
        await call(op, {
          rid, request: crypto.randomUUID(), duration, end, note, reason, club, order: s.pending,
        });
        toggle(false);
        setNote("");
        setReason("");
        say("Operación registrada.");
      }
      history(undefined);
      await refresh();
    } catch (e) {
      say(manual && e instanceof TypeError
        ? "No se pudo confirmar el pago. Consulta el historial o reintenta con los mismos datos."
        : walletError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset disabled={busy} className="rm-box">
      <div className="rm-split">
        <div>
          <strong>{name}</strong> · {category}
          <small>
            {rid} · {active ? "Activa" : "Sin acceso activo"}
          </small>
        </div>
        <b>{s.plan==="ID"?"ESSENTIAL":s.plan}</b>
      </div>
      <small>{person.home||"Club de registro por confirmar"} · {s.used} utilizados · {s.remaining} disponibles {person.activation&&" · Alta "+date(person.activation)}</small>
      <details><summary onClick={()=>{if(!clubs.length)void catalog().then(x=>setClubs(x.clubs||[])).catch(()=>say("No se pudo cargar el catálogo."))}}>Resolver club de registro</summary>
      <select value={club} onChange={e=>setClub(e.target.value)}><option value="">Seleccionar club</option>{clubs.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <label>Fundamento del registro<input value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={!club||!reason.trim()} onClick={()=>void save("origin")}>Guardar club de registro</button></details>
      {s.plan==="BLACK"&&<button onClick={()=>void save("downgrade")}>Revocar BLACK y volver a ESSENTIAL</button>}
      {s.gift && (
        <p>
          BLACK de cortesía ·{" "}
          {s.giftEnd ? "Hasta " + date(s.giftEnd) : "Indefinida"}
          {!active && " · Pendiente de verificación del jugador"}
        </p>
      )}
      {s.paidEnd && <small>Periodo pagado hasta {lastIncludedDate(s.paidEnd)} inclusive</small>}
      <label>
        <input
          type="checkbox"
          checked={grant}
          onChange={(e) => toggle(e.target.checked)}
        />{" "}
        Asignar BLACK de cortesía
      </label>
      {grant && (
        <>
          <div className="rm-form">
            <label>
              Vigencia{" "}
              <select
                value={duration}
                onChange={(e) =>
                  setDuration(e.target.value as keyof typeof durations)
                }
              >
                {Object.entries(durations).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {duration === "date" && (
              <label>
                Último día incluido
                <input
                  type="date"
                  min={s.today}
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
            )}
            <label>
              Motivo administrativo
              <input
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label>
              Nota privada
              <input
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          <small>
            La nueva vigencia empieza al confirmar y sustituye la cortesía
            anterior. Los periodos pagados se conservan.
          </small>
          <button
            disabled={duration === "date" && !end}
            onClick={() => void save("gift")}
          >
            {s.gift ? "Cambiar vigencia" : "Confirmar cortesía"}
          </button>
        </>
      )}
      <div className="rm-split">
        {s.gift && (
          <button onClick={() => void save("remove")}>Retirar cortesía</button>
        )}
        <button onClick={() => void save("timeline")}>
          Historial de membresía
        </button>
      </div>
      <div>
        <p>BLACK · ${s.price} MXN por ciclo</p>
        {s.pending && <code>{s.pending}</code>}
        {s.pendingAt && <p>Solicitada el {date(s.pendingAt)}</p>}
        {!active ? (
          <small>El jugador debe activar su tarjeta antes de registrar un pago.</small>
        ) : !manualPayments ? (
          <small>El registro manual de pagos no está habilitado en este entorno.</small>
        ) : (
          <>
            <p>Confirma el ingreso y la identidad del titular. Registra una referencia o una nota de comprobación.</p>
            <div className="rm-form">
              <label>
                Último día pagado incluido (Ciudad de México)
                <input type="date" min={earliest} value={paidUntil}
                  onChange={(e) => setPaidUntil(e.target.value)} />
              </label>
              <label>
                Referencia verificada del pago
                <input value={reference} onChange={(e) => setRef(e.target.value)} maxLength={100} />
              </label>
              <label>
                Nota de comprobación del pago
                <input value={proof} onChange={(e) => setProof(e.target.value)} maxLength={500} />
              </label>
            </div>
            <small>La renovación comienza al terminar el periodo pagado vigente. No incluyas datos bancarios en la nota.</small>
            <button type="button" onClick={() => void save("confirmManual")}>
              {s.plan === "BLACK" ? "Renovar BLACK por pago verificado" : "Activar BLACK por pago verificado"}
            </button>
          </>
        )}
        {canReject && s.pending && (
          <button type="button" onClick={() => void save("reject")}>Rechazar solicitud</button>
        )}
      </div>
      <small role="status">{msg}</small>
      {events?.map((e, i) => (
        <div key={i}>
          <b>
            {date(e.at)} · {e.op}
          </b>
          <small>{e.actor || "Jugador"}</small>
          {e.details.lastDay && <small>Último día incluido · {e.details.lastDay}</small>}
          {["starts", "ends", "reason", "note", "reference", "mxn", "order"].map(
            (k) =>
              e.details[k] && (
                <small key={k}>
                  {k} · {e.details[k]}
                </small>
              ),
          )}
        </div>
      ))}
      {events && !events.length && <p>Sin cambios registrados.</p>}
    </fieldset>
  );
}
export function MembershipFocus({
  rid,
  onChanged,
}: {
  rid: string;
  onChanged?: () => void;
}) {
  const [data, set] = useState<Dashboard>(),
    [msg, say] = useState("");
  const load = React.useCallback(async () => {
    say("");
    try {
      set(await call<Dashboard>("dashboard", { search: rid, offset: 0 }));
    } catch (e) {
      say(walletError(e));
    }
  }, [rid]);
  useEffect(() => {
    void load();
  }, [load]);
  const person = data?.rows?.find((p) => p.rid === rid);
  if (msg) return <p role="alert">{msg}</p>;
  if (!data) return <p role="status">Cargando membresía…</p>;
  if (!person) return <p>Este Riviera ID aún no tiene identidad oficial.</p>;
  return (
    <Player
      person={person}
      key={person.rid}
      manualPayments={data.manualPayments}
      canReject={data.payments}
      refresh={async () => {
        await load();
        onChanged?.();
      }}
    />
  );
}
export default function MembershipAdmin() {
  const [data, set] = useState<Dashboard>(),
    [msg, say] = useState(""),
    [busy, wait] = useState(false);
  const [search, find] = useState(""),
    [club, byClub] = useState(""),
    [filter, byState] = useState(""),
    [offset, page] = useState(0);
  useEffect(() => {
    let live = true;
    call<Dashboard>("dashboard", {})
      .then((d) => {
        if (live) set(d);
      })
      .catch((e) => {
        if (live) say(walletError(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function load(n = offset, limits?: FormData, pendingOnly = false) {
    wait(true);
    say("");
    try {
      if (limits)
        await call("limits", {
          request: crypto.randomUUID(),
          ID: Number(limits.get("ID")),
          BLACK: Number(limits.get("BLACK")),
        });
      set(
        await call<Dashboard>(
          "dashboard",
          pendingOnly
            ? { filter: "pending", offset: 0 }
            : { search, club, filter, offset: n },
        ),
      );
      page(n);
      if (limits) say("Límites registrados.");
    } catch (e) {
      say(walletError(e));
    } finally {
      wait(false);
    }
  }
  const d = data;
  return (
    <section className="rm">
      <h3>RIVIERA MEMBERSHIPS</h3>
      <p role="status">{msg}</p>
      {d && (
        <>
          <button
            disabled={busy}
            type="button"
            onClick={() => {
              find("");
              byClub("");
              byState("pending");
              void load(0, undefined, true);
            }}
          >
            Solicitudes BLACK pendientes · {d.pending}
          </button>
          <div className="rm-metrics">
            {Object.entries({
              Jugadores: d.total,
              "Credenciales activas": d.active,
              Essential: d.free,
              "BLACK pagadas": d.paid,
              Cortesías: d.gift,
              "Vencen en 5 días": d.soon,
              Vencidas: d.expired,
              "Pagos pendientes": d.pending,
              "Ingresos MXN": "$" + d.income,
              "Conversión a pago": d.conversion + "%",
            }).map(([k, v]) => (
              <div className="rm-box" key={k}>
                <small>{k}</small>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <small>
            Los periodos pagados y las cortesías pueden coincidir. La conversión
            cuenta credenciales activas con pago vigente.
          </small>
          <details>
            <summary>Límites mensuales de la red</summary>
            <form
              className="rm-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (window.confirm("¿Cambiar los límites para toda la red?"))
                  void load(0, new FormData(e.currentTarget));
              }}
            >
              {(["ID", "BLACK"] as const).map((k) => (
                <label key={k}>
                  {k}
                  <input
                    required
                    name={k}
                    type="number"
                    min={1}
                    max={10000}
                    defaultValue={d.limits[k]}
                  />
                </label>
              ))}
              <button
                disabled={
                  busy || process.env.REACT_APP_RIVIERA_RESTRICTED === "true"
                }
              >
                Guardar límites
              </button>
            </form>
          </details>
          <form
            className="rm-form"
            onSubmit={(e) => {
              e.preventDefault();
              void load(0);
            }}
          >
            <label>
              Nombre, ID o categoría
              <input value={search} onChange={(e) => find(e.target.value)} />
            </label>
            <label>
              Club
              <input value={club} onChange={(e) => byClub(e.target.value)} />
            </label>
            <select
              aria-label="Estado u origen"
              value={filter}
              onChange={(e) => byState(e.target.value)}
            >
              {Object.entries({
                "": "Todos",
                ID: "Essential",
                gift: "Cortesía",
                paid: "Pago vigente",
                pending: "Pago pendiente",
                soon: "Por vencer",
                expired: "Vencida",
                active: "Activa",
                inactive: "Sin activar",
              }).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
            <button disabled={busy}>Buscar</button>
          </form>
          {d.rows?.map((person) => (
            <Player
              key={person.rid}
              person={person}
              manualPayments={d.manualPayments}
              canReject={d.payments}
              refresh={() => load()}
            />
          ))}
          {!d.rows?.length && <p>Sin coincidencias.</p>}
          {!!offset && (
            <button disabled={busy} onClick={() => void load(offset - 25)}>
              Anterior
            </button>
          )}
          {d.rows?.length === 25 && (
            <button disabled={busy} onClick={() => void load(offset + 25)}>
              Siguiente
            </button>
          )}
        </>
      )}
    </section>
  );
}
