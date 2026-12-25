import { ClubInvitations } from "./ClubInbox";
import { isRivieraOwnAccountName } from "../../club-experience/motherBrand";
import { Arrival, ArrivalDesk } from "./ArrivalDesk";
import { createPortal } from "react-dom";
import { watchActivity } from "./networkSync";
import React, { useState, useEffect, useRef } from "react";
import { VenueSettings, Venue } from "./GeoCheckin";
import { request, walletError } from "./client";
import "./wallet.css";
import "./network.css";
import { DashboardActionCard } from "../home/dashboard/DashboardActionCard";

type Scope = "player" | "club" | "master";
type Activity = {
  pending?: Arrival[] | null;
  serverAt?: string;
  black: number;
  essential: number;
  total: number;
  unique: number;
  day: number;
  week: number;
  month: number;
  year: number;
  last: string;
  repeat: number;
  first: number;
  average: number;
  clubs?: { name: string; total: number; last: string }[];
  days?: { d: string; n: number }[];
  hours?: { h: number; n: number }[];
  rows?: {
    id: string;
    name: string;
    riviera_id: string;
    visited_at: string;
    zone?: string;
    next_at?: string;
    voided_at: string | null;
    method: string;
    plan?: string;
    photo?: string;
  }[];
};
type Review = {
  plan: string;
  available: boolean;
  remaining?: number;
  name: string;
  rid: string;
  category: string;
  photo: string;
  previous: number;
  last: string;
  proof: string;
  visit: string;
  expires: number;
  method: string;
  qr: string;
};
type Dashboard = {
  venues?: Record<string, Venue>;
  allowed: boolean;
  settings: { enabled: boolean; interval_minutes: number | null };
  clubs?: { id: string; name: string; enabled: boolean; total: number }[];
  google: boolean;
  apple: boolean;
  active: number;
  issued: number;
  revoked: number;
  providers?: {
    provider: string;
    issued: number;
    installed: number;
    errors: number;
    retries: number;
  }[];
  audit?: {
    id: number;
    at: string;
    operation: string;
    actor: string;
    club: string;
    visit: string;
  }[];
};
const call = <T,>(operation: string, params: Record<string, unknown> = {}) =>
  request<T>({ action: "network", operation, ...params });
const when = (date: string, zone?: string) =>
  date
    ? new Date(date).toLocaleString("es-MX", {
        timeZone: zone || "America/Mexico_City",
      })
    : "—";
const OFFICIAL_ISOTIPO = "/riviera-open-isotipo-white.png";

function VisitAvatar({
  src,
  alt = "",
  className = "rn-avatar",
}: {
  src?: string | null;
  alt?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);
  const showPhoto = Boolean(src && !broken);
  return (
    <span
      className={
        className + "-frame" + (showPhoto ? "" : " " + className + "-frame--fallback")
      }
    >
      <img
        alt={alt}
        className={className + (showPhoto ? "" : " " + className + "--fallback")}
        loading="lazy"
        referrerPolicy="no-referrer"
        src={showPhoto ? (src as string) : OFFICIAL_ISOTIPO}
        onError={() => {
          if (!broken) setBroken(true);
        }}
      />
    </span>
  );
}

function Metrics({ items }: { items: Record<string, number | string> }) {
  return (
    <dl>
      {Object.entries(items).map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const visitDate = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City", day: "2-digit", month: "short",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function ActivityPanel({
  scope,
  rid,
  clubs,
  account,
  overview,
  desk,
}: {
  desk?: HTMLDivElement | null;
  overview?: HTMLDivElement | null;
  account?: string;
  scope: Scope;
  rid?: string;
  clubs?: Dashboard["clubs"];
}) {
  const [a, set] = useState<Activity>(),
    [club, setClub] = useState(""),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [plan, setPlan] = useState(""),
    [method, setMethod] = useState(""),
    [player, setPlayer] = useState(""),
    [offset, page] = useState(0),
    [notice, say] = useState(""),
    [busy, wait] = useState(false);
  const individual = !!account || scope === "club";
  const panel = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(individual);
  const locked = useRef(false);
  const dirty = useRef(false);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    reload.current = () => {
      if ((!desk && !panel.current?.open) || document.hidden || !navigator.onLine) return;
      if (locked.current) dirty.current = true;
      else void load(offset);
    };
  });
  useEffect(() => {
    if (!opened && !desk) return;
    return watchActivity(scope, account, () => reload.current());
  }, [opened, scope, account, rid, desk]);
  async function load(n: number, visit?: string) {
    if (locked.current) return;
    const reason = visit
      ? window.prompt("Motivo de anulación sin datos personales")
      : null;
    if (visit && !reason) return;
    locked.current = true;
    wait(true);
    say("");
    try {
      if (visit) await call("void", { visit, reason });
      const result =
        scope === "player"
          ? await request<Activity>({
              action: "visits",
              rivieraId: rid,
              offset: n,
            })
          : await call<Activity>(scope === "club" ? "insights" : "all", {
              club: account || club,
              filter: {
                start,
                end,
                player,
                ...(plan ? { plan } : {}),
                ...(method ? { method } : {}),
                offset: n,
              },
            });
      set(result);
      page(n);
    } catch (e) {
      say(walletError(e));
      set(undefined);
    } finally {
      locked.current = false;
      wait(false);
      if (dirty.current) {
        dirty.current = false;
        reload.current();
      }
    }
  }
  const metrics = a ? (
    <>
      {" "}
      <Metrics
        items={{
          "Visitas válidas": a.total,
          Hoy: a.day,
          Semana: a.week,
          Mes: a.month,
          Año: a.year,
          ...(scope === "player"
            ? { ...(a.clubs ? { Clubes: a.clubs.length } : {}) }
            : {
                "Jugadores únicos": a.unique,
                Essential: a.essential,
                BLACK: a.black,
                Recurrentes: a.repeat,
                Nuevos: a.first,
                "Media por jugador": a.average,
              }),
        }}
      />
      {a.last && <p>Última visita · {when(a.last)}</p>}
      {scope === "player" ? (
        <>
          {a.clubs?.length ? (
            <strong>Más visitado · {a.clubs[0].name}</strong>
          ) : null}
          {a.clubs?.map((c, i) => (
            <p key={i}>
              {c.name} · {c.total} · {when(c.last)}
            </p>
          ))}
        </>
      ) : (
        <>
          <p>
            Horas con más actividad ·{" "}
            {a.hours
              ?.slice(0, 3)
              .map((h) => h.h + " h (" + h.n + ")")
              .join(" · ") || "—"}
          </p>
          <details>
            <summary>Evolución diaria</summary>
            {a.days?.map((d) => (
              <p key={d.d}>
                {d.d} · {d.n} <meter min={0} max={a.total} value={d.n} />
              </p>
            ))}
          </details>
        </>
      )}
    </>
  ) : null;
  return (
    <details
      className="rid-network"
      onToggle={(e) => {
        setOpened(e.currentTarget.open);
      }}
      open={individual}
      ref={panel}
    >
      <summary>
        {scope === "player"
          ? "Consultar mis visitas"
          : individual
            ? "Visitas del club"
            : "Actividad global de la red"}
      </summary>
      {desk && scope === "club" && createPortal(
        notice && !a ? <p role="alert">{notice}</p> :
        <ArrivalDesk rows={a?.pending} serverAt={a?.serverAt} refresh={() => reload.current()} />, desk
      )}
      {overview &&
        createPortal(
          <>
            <div className="rn-overview__intro">
              <h3>Actividad del club</h3>
              <small role="status">
                {busy
                  ? "Consultando…"
                  : notice ||
                    (a
                      ? a.total
                        ? "Datos actualizados"
                        : "Sin visitas para esta consulta."
                      : "Esperando conexión…")}
              </small>
            </div>
            {a && (
              <div className="rn-today">
                <span>
                  Hoy<strong>{a.day}</strong>
                </span>
                <span>
                  Esta semana<strong>{a.week}</strong>
                </span>
                <span>
                  Este mes<strong>{a.month}</strong>
                </span>
              </div>
            )}
            <details>
              <summary>Ver estadísticas</summary>
              {metrics}
            </details>
          </>,
          overview,
        )}
      {individual && (
        <p>Actualización automática · Hora del centro de México</p>
      )}
      <fieldset disabled={busy}>
        <div
          className={`rn-filter${scope === "player" ? " rn-filter--player" : ""}`}
        >
          {scope !== "player" && (
            <>
              <label>
                Desde
                <input
                  type="date"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                Hasta
                <input
                  type="date"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
              <label>
                Riviera ID
                <input
                  value={player}
                  placeholder="RIV-00000000"
                  onChange={(e) =>
                    setPlayer(e.target.value.trim().toUpperCase())
                  }
                />
              </label>
            </>
          )}
          {scope === "master" && !account && (
            <label>
              Club
              <select
                value={club}
                onChange={(e) => {
                  setClub(e.target.value);
                  set(undefined);
                  page(0);
                }}
              >
                <option value="">Toda la red</option>
                {clubs?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {scope !== "player" && (
            <>
              <label>
                Membresía
                <select value={plan} onChange={(e) => setPlan(e.target.value)}>
                  <option value="">Todas</option>
                  <option value="ID">ESSENTIAL</option>
                  <option value="BLACK">BLACK</option>
                </select>
              </label>
              <label>
                Método
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="">Todos</option>
                  <option value="wallet">Wallet</option>
                  <option value="gps">GPS</option>
                  <option value="qr">QR</option>
                </select>
              </label>
            </>
          )}
          <button
            type="button"
            className="rn-filter__action"
            onClick={() => void load(0)}
          >
            Actualizar visitas
          </button>
        </div>
        <p role="status">{busy ? "Consultando…" : notice}</p>
        {a && (
          <>
            {scope === "player" ? (
              <details className="rc29-totals">
                <summary>Estadísticas de visitas</summary>
                {metrics}
              </details>
            ) : !overview && metrics}
            <h3>Historial · hora del centro de México</h3>
            {!a.rows?.length && <p>Sin visitas para esta consulta.</p>}
            {a.rows?.map((v) => scope === "player" ? (
              <div key={v.id} className="rc29-visit">
                <div><b>{v.name}</b><time dateTime={v.visited_at}>{visitDate.format(new Date(v.visited_at))}</time></div>
                <small>
                  {v.method === "wallet" ? "Wallet" : v.method === "gps" ? "GPS" : "QR"}
                  {v.voided_at ? " · Anulada" : v.next_at && " · Siguiente: " + visitDate.format(new Date(v.next_at))}
                </small>
              </div>
            ) : (
              <div key={v.id} className="rn-row">
                <VisitAvatar src={v.photo} />
                <span className="rn-row__body">
                  <span className="rn-row__title">
                    {v.riviera_id + " · " + v.name}
                  </span>
                  <small className="rn-row__meta">
                    {when(v.visited_at, v.zone)} ·{" "}
                    {v.plan === "ID" ? "ESSENTIAL" : v.plan || "—"} ·{" "}
                    {v.voided_at ? "Anulada" : "Registrada"} ·{" "}
                    {v.method === "wallet"
                      ? "Wallet"
                      : v.method === "gps"
                        ? "GPS"
                        : v.method === "camera"
                          ? "QR · Cámara"
                          : "QR · Manual"}
                  </small>
                  {!v.voided_at && v.next_at && (
                    <small className="rn-row__next">
                      Próximo check-in desde {when(v.next_at)}
                    </small>
                  )}
                </span>
                {scope === "club" && !v.voided_at && (
                  <button
                    type="button"
                    className="rn-void-btn"
                    onClick={() => void load(offset, v.id)}
                  >
                    Anular
                  </button>
                )}
              </div>
            ))}
            {offset > 0 && (
              <button onClick={() => void load(offset - 25)}>Anterior</button>
            )}
            {a.rows?.length === 25 && (
              <button onClick={() => void load(offset + 25)}>Siguiente</button>
            )}
          </>
        )}
      </fieldset>
    </details>
  );
}

export default function ClubNetwork({
  standalone = false,
}: {
  standalone?: boolean;
}) {
  const [desk, mountDesk] = useState<HTMLDivElement | null>(null);
  const [overview, target] = useState<HTMLDivElement | null>(null);
  const [checked, done] = useState(false);
  const [club, setClub] = useState<{
      name: string;
      minutes: number;
      qr?: boolean;
    }>(),
    [busy, wait] = useState(false),
    [notice, say] = useState(""),
    [qr, setQr] = useState(""),
    [review, setReview] = useState<Review>(),
    [camera, show] = useState(false),
    [confirmed, mark] = useState(false),
    [version, bump] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let active = true;
    let pending = false;
    let loaded = false;
    async function refresh() {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const current = await call<{
          name: string;
          minutes: number;
          qr?: boolean;
        }>("club");
        if (!active) return;
        loaded = true;
        setClub(current);
        if (current.qr !== false) return;
      } catch (error) {
        if (
          !active ||
          (loaded &&
            !(
              error instanceof Error &&
              /Acceso denegado|Inicia sesión|nuevo código/.test(error.message)
            ))
        )
          return;
        show(false);
        setReview(undefined);
        setQr("");
        setClub(undefined);
        return;
      } finally {
        pending = false;
        if (active) done(true);
      }
      show(false);
      setReview(undefined);
      setQr("");
      mark(false);
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  async function scan(value: string, method: string) {
    wait(true);
    say("");
    mark(false);
    setReview(undefined);
    try {
      const result = await call<Review>("scan", { qr: value, method });
      setReview({ ...result, method, qr: value });
      setQr("");
    } catch (error) {
      say(walletError(error));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (!camera) return;
    let active = true,
      stream: MediaStream | undefined,
      handle: number;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    async function start() {
      const { default: decode } = await import("jsqr");
      if (!active) return;
      const surface = document.createElement("canvas");
      const ctx = surface.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw Error();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!active || !video.current) {
        stop();
        return;
      }
      const el = video.current;
      el.srcObject = stream;
      await el.play();
      async function frame() {
        if (!active) return;
        try {
          const scale = Math.min(
            1,
            960 / Math.max(el.videoWidth, el.videoHeight),
          );
          const w = (surface.width = Math.round(el.videoWidth * scale)),
            h = (surface.height = Math.round(el.videoHeight * scale));
          ctx!.drawImage(el, 0, 0, w, h);
          const code = decode(ctx!.getImageData(0, 0, w, h).data, w, h);
          if (!active) return;
          if (code?.data) {
            show(false);
            stop();
            void scan(code.data, "camera");
            return;
          }
          handle = window.setTimeout(frame, 250);
        } catch {
          if (active) failed();
        }
      }
      await frame();
    }
    function failed() {
      stop();
      show(false);
      say(
        "Cámara o lectura QR no disponible. Introduce el contenido completo del QR.",
      );
    }
    start().catch(() => {
      if (active) failed();
    });
    return () => {
      active = false;
      window.clearTimeout(handle);
      stop();
    };
  }, [camera]);
  async function confirm() {
    if (!review || !confirmed || busy) return;
    const { method, qr, proof, expires, visit } = review;
    wait(true);
    try {
      const result = await call<{ repeated?: boolean }>("confirm", {
        method,
        qr,
        proof,
        expires,
        visit,
        confirmed,
      });
      say(
        result.repeated
          ? "La visita ya quedó registrada."
          : "Visita registrada correctamente.",
      );
      setReview(undefined);
      mark(false);
      bump((x) => x + 1);
    } catch (e) {
      say(walletError(e) + " Verifica el historial antes de repetir.");
    } finally {
      wait(false);
    }
  }
  if (!club)
    return standalone ? (
      <p role="status">
        {checked
          ? "Inicia sesión con una cuenta de club autorizada."
          : "Comprobando permisos…"}
      </p>
    ) : null;
  if (process.env.REACT_APP_RIVIERA_RESTRICTED === "true" && !standalone)
    return (
      <DashboardActionCard
        title="Riviera Network"
        icon="qrcode"
        className="home-access-card"
        onClick={() => window.location.assign("/riviera-network-check-in")}
      />
    );
  return (
    <section className="rid-wallet rid-network">
      {standalone && (
        <header className="rn-section-header">
          <div className="rn-section-header__copy">
            {!isRivieraOwnAccountName(club.name) && <h2>{club.name}</h2>}
            <small>
              {club.qr === false ? "Escáner desactivado" : "Recepción habilitada"}{" "}
              · Una visita diaria por club · Desde las 00:01 del centro de México
            </small>
          </div>
          <span
            className={
              "rn-status-pill" +
              (club.qr === false ? " rn-status-pill--off" : "")
            }
          >
            <span className="rn-status-pill__dot" aria-hidden="true" />
            {club.qr === false ? "En pausa" : "En línea"}
          </span>
        </header>
      )}
      {standalone && <div className="rn-queue" ref={mountDesk} />}
      <div className={standalone ? "rn-desk" : undefined}>
        <details
          open={standalone}
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              show(false);
              setReview(undefined);
              setQr("");
              say("");
            }
          }}
        >
          <summary>
            {standalone ? "QR Check-in" : "QR Check-in · Escáner de respaldo"}
          </summary>
          {!standalone && (
            <p>
              {club.name} · Una visita diaria por club · Desde las 00:01 del centro de México
            </p>
          )}
          {club.qr === false && <p>Escáner QR desactivado en este club.</p>}
          <fieldset
            hidden={club.qr === false}
            disabled={busy || club.qr === false}
          >
            {!review ? (
              <>
                <button
                  className="rn-main"
                  type="button"
                  onClick={() => show(!camera)}
                >
                  {camera ? "Detener cámara" : "Escanear QR"}
                </button>
                {camera ? (
                  <video ref={video} muted playsInline />
                ) : (
                  <details className="rn-manual" open={!standalone}>
                    <summary hidden={!standalone}>Ingresar código manualmente</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void scan(qr.trim(), "manual");
                    }}
                  >
                    <label>
                      Contenido verificable del QR
                      <input
                        autoComplete="off"
                        value={qr}
                        onChange={(e) => setQr(e.target.value)}
                        maxLength={512}
                      />
                    </label>
                    <button disabled={!qr.trim()}>Verificar credencial</button>
                  </form>
                  </details>
                )}
              </>
            ) : (
              <>
                <div className="rn-player">
                  <VisitAvatar
                    src={review.photo}
                    alt="Titular de la credencial"
                    className="rn-review-photo"
                  />
                  <div>
                    <small>
                      Vigente ·{" "}
                      {review.plan === "ID" ? "ESSENTIAL" : review.plan} ·{" "}
                      {review.available
                        ? review.remaining == null
                          ? "Con disponibilidad"
                          : review.remaining + " check-ins disponibles"
                        : "Sin check-ins disponibles"}
                    </small>
                    <h3>{review.name}</h3>
                    {review.rid} · {review.category}
                    <p>
                      {review.previous} visitas anteriores · {when(review.last)}
                    </p>
                  </div>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => mark(e.target.checked)}
                  />{" "}
                  El jugador está presente y coincide con la fotografía.
                </label>
                <button
                  type="button"
                  className="rn-main"
                  disabled={!confirmed || !review.available}
                  onClick={() => void confirm()}
                >
                  Confirmar visita
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReview(undefined);
                    say("");
                  }}
                >
                  Siguiente jugador
                </button>
              </>
            )}
            <p role="status">{busy ? "Verificando…" : notice}</p>
          </fieldset>
        </details>
        {standalone && <div className="rn-overview" ref={target} />}
      </div>
      {standalone && <ClubInvitations />}
      <ActivityPanel key={version} scope="club" overview={overview} desk={desk} />
    </section>
  );
}
export function MasterNetwork() {
  const [data, set] = useState<Dashboard>(),
    [busy, wait] = useState(false),
    [msg, say] = useState("");
  async function run(op: string, enabled?: boolean, club?: string) {
    if (
      busy ||
      (op !== "overview" &&
        !window.confirm("¿Confirmas el cambio de permiso de Check-in?"))
    )
      return;
    wait(true);
    say("");
    try {
      const result = await call<Dashboard>(op, {
        club,
        enabled,
        minutes: 1440,
      });
      set(result);

    } catch (e) {
      say(walletError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="rid-network"
      onToggle={(e) => {
        if (e.currentTarget.open && !data) void run("overview");
      }}
    >
      <summary>Red Riviera · Permisos y operaciones</summary>
      <fieldset disabled={busy}>
        <p role="status">{msg}</p>
        {data && (
          <>
            <Metrics
              items={{
                Activas: data.active,
                Revocadas: data.revoked,
                "Clubes habilitados":
                  data.clubs?.filter((c) => c.enabled).length || 0,
              }}
            />
            {!data.allowed && (
              <p>Red bloqueada por configuración del servidor.</p>
            )}
            <p>Una visita diaria por jugador y club. El siguiente check-in se habilita a las 00:01 del día siguiente, hora del centro de México.</p>
            <button
              disabled={!data.allowed || data.settings.enabled}
              onClick={() => void run("settings", true)}
            >
              {data.settings.enabled ? "Red habilitada" : "Habilitar red"}
            </button>
            <button
              disabled={!data.settings.enabled}
              onClick={() => void run("settings", false)}
            >
              Deshabilitar red
            </button>
            {data.clubs?.map((c) => (
              <div key={c.id}>
                <div className="rn-row">
                  <span>
                    {c.name} · {c.total} visitas
                  </span>
                  <button
                    disabled={!data.allowed}
                    onClick={() => void run("grant", !c.enabled, c.id)}
                  >
                    {c.enabled ? "Deshabilitar" : "Autorizar"}
                  </button>
                </div>
                <VenueSettings
                  name={c.name}
                  value={data.venues?.[c.id]}
                  save={async (venue) => {
                    const result = await call<Dashboard>("venue", {
                      club: c.id,
                      venue,
                    });
                    set(result);
                  }}
                />
              </div>
            ))}
            <ActivityPanel scope="master" clubs={data.clubs} />
            <details>
              <summary>Últimas operaciones</summary>
              {data.audit?.map((e) => (
                <p key={e.id}>
                  {when(e.at)} · {e.operation} · {e.actor} · {e.club} {e.visit}
                </p>
              ))}
            </details>
          </>
        )}
      </fieldset>
    </details>
  );
}

export function AccountNetwork({ id, name }: { id: string; name: string }) {
  const [data, setData] = useState<Dashboard>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedAccess, setSavedAccess] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    call<Dashboard>("overview")
      .then((next) => {
        if (live) setData(next);
      })
      .catch((e) => {
        if (live) setError(walletError(e));
      });
    return () => {
      live = false;
    };
  }, [id, retry]);
  if (!data)
    return (
      <div role="status">
        {error || "Consultando la red…"}
        {error && (
          <button className="admin-cc__btn" onClick={() => reload(retry + 1)}>
            Reintentar
          </button>
        )}
      </div>
    );
  const club = data.clubs?.find((c) => c.id === id);
  const venue = data.venues?.[id];
  const enabled = !!club?.enabled;
  const active = data.allowed && data.settings.enabled;
  async function grant() {
    if (
      busy ||
      !window.confirm(
        (enabled
          ? "¿Retirar la afiliación de "
          : "¿Autorizar la afiliación de ") +
          name +
          "?",
      )
    )
      return;
    setSavedAccess(false);
    setBusy(true);
    setError("");
    try {
      const next = await call<Dashboard>("grant", {
        club: id,
        enabled: !enabled,
        initialize: !club,
      });
      if (next.clubs?.find((c) => c.id === id)?.enabled !== !enabled)
        throw new Error("Afiliación sin confirmar.");
      setData(next);
      setSavedAccess(true);
    } catch (e) {
      setError(walletError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="admin-club-detail__network admin-club-detail__stack">
      <section className="admin-club-detail__panel">
        <header className="admin-club-detail__panel-head">
          <div>
            <span className="admin-club-detail__panel-eyebrow">
              Riviera Network · {name}
            </span>
            <h3 aria-live="polite" className="admin-club-detail__panel-title">
              {enabled ? "Club afiliado" : "Sin afiliación"}
            </h3>
          </div>
        </header>
        <div className="admin-club-detail__dl-row rid-network">
          <label>
            <input
              type="checkbox"
              checked={enabled}
              onChange={grant}
              disabled={busy || !data.allowed}
              aria-describedby="network-access-help"
            />{" "}
            Habilitar Riviera Network para este club o comunidad
          </label>
          <span role="status">
            {savedAccess && "Guardado · "}
            {enabled && active ? "Acceso habilitado" : "Acceso inactivo"}
          </span>
        </div>
        <p id="network-access-help">
          {enabled
            ? "El permiso se guarda al confirmar. Desmarcarlo retira el acceso sin borrar la ubicación ni el historial."
            : "Marca la casilla y confirma para mostrar Riviera Network en Administración del club. Guardar la ubicación por sí solo no habilita el acceso."}
        </p>
        <div className="admin-club-detail__dl-row" role="status">
          <span>{active ? "Red activa" : "Red pausada"}</span>
          <span>
            {venue
              ? "Ubicación " + (venue.lat == null ? "pendiente" : "guardada")
              : "Sin ubicación guardada"}
          </span>
          <span>
            GPS {enabled && active && venue?.gps ? "activo" : "inactivo"}
          </span>
          <span>
            QR{" "}
            {enabled && active && venue?.qr !== false ? "activo" : "inactivo"}
          </span>
        </div>
        {error && <p role="alert">{error}</p>}
        {!club && (
          <p>
            Autoriza primero la afiliación de esta cuenta. Solo se admiten
            cuentas de organización.
          </p>
        )}
        {club && (
          <fieldset
            disabled={busy || !data.allowed}
            className="rid-wallet rid-network"
          >
            <VenueSettings
              key={id}
              expanded
              name={club.name || name}
              value={venue}
              save={async (v) => {
                setBusy(true);
                setError("");
                try {
                  const next = await call<Dashboard>("venue", {
                    club: id,
                    venue: v,
                  });
                  const stored = next.venues?.[id];
                  if (
                    !stored ||
                    stored.gps !== v.gps ||
                    stored.qr !== v.qr ||
                    stored.lat !== v.lat ||
                    stored.lng !== v.lng ||
                    stored.radius !== v.radius ||
                    stored.max_accuracy !== v.max_accuracy ||
                    stored.min_minutes !== v.min_minutes ||
                    stored.address !== v.address.trim() ||
                    stored.name !== v.name.trim()
                  )
                    throw new Error(
                      "No se pudo verificar la configuración guardada.",
                    );
                  setData(next);
                } finally {
                  setBusy(false);
                }
              }}
            />
          </fieldset>
        )}
      </section>
      <section className="admin-club-detail__panel rid-wallet">
        <ActivityPanel scope="master" account={id} />
      </section>
    </div>
  );
}
