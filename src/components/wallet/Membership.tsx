import { Messages } from "./Messages";
import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment } from "./BlackPayment";
import { CardDownload } from "./CardDownload";
import { Privileges } from "./Privileges";
import { request } from "./client";
import { NativeSave } from "./NativeSave";
import "./membership.css";
import "./compact.css";

export type Entitlement = {
  selected: boolean;
  price?: number;
  plan: "ID" | "BLACK";
  gift: boolean;
  hadGift: boolean;
  giftEnd: string | null;
  paidEnd: string | null;
  pending: string | null;
  pendingAt?: string | null;
  used: number;
  quota: number;
  remaining: number;
  reset: string;
  today: string;
  asOf?: string;
  limits: { ID: number; BLACK: number };
  payments: boolean;
  notifications: boolean;
  benefits?: { title: string; description: string }[];
  notices?: { op: string; at: string }[];
  trend?: { fecha: string; rating_antes: number; rating_despues: number }[];
};
export type View = {
  native?: { apple: boolean; google: boolean };
  card: WalletCard & {
    deadline: number;
    matches?: number;
    registration?: { name: string; position: number | null } | null;
    streak?: number;
    duos?: Array<{ kind: string; name: string; wins: number; games: number }>;
  };
  state: Entitlement;
};
const zone = "America/Mexico_City";
export const date = (v: string) =>
  new Date(v).toLocaleDateString("es-MX", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const localDay = (v: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date(v));
export function notices(s: Entitlement) {
  const messages: string[] = [];
  if (s.gift)
    messages.push(
      s.giftEnd
        ? "Tu beneficio BLACK finaliza el " + date(s.giftEnd) + "."
        : "Tu beneficio BLACK está vigente sin fecha de vencimiento.",
    );
  else if (s.hadGift) messages.push("Tu beneficio de cortesía ha finalizado.");
  if (s.paidEnd) {
    const days = Math.round(
      (Date.parse(localDay(s.paidEnd)) - Date.parse(s.today)) / 86400000,
    );
    if (Date.parse(s.paidEnd) <= (s.asOf ? Date.parse(s.asOf) : Date.now())) {
      if (!s.gift)
        messages.push(
          "Tu membresía BLACK ha vencido. Reactívala y recupera tus privilegios.",
        );
    } else if (days <= 5 && !s.gift)
      messages.push("Tu membresía BLACK está próxima a vencer.");
  }
  if (!s.remaining) {
    const extra = s.limits.BLACK - s.used;
    messages.push(
      "Has alcanzado tu límite mensual." +
        (s.plan === "ID" && extra > 0
          ? " Desbloquea " + extra + " check-ins adicionales con Riviera Black."
          : ""),
    );
  } else if (s.plan === "ID" && s.remaining <= 2)
    messages.push(
      "Te " +
        (s.remaining === 1
          ? "queda 1 check-in"
          : "quedan " + s.remaining + " check-ins") +
        " este mes. Descubre Riviera Black.",
    );
  else if (s.plan === "BLACK" && s.remaining <= 5)
    messages.push("Check-ins restantes este mes · " + s.remaining);
  return messages;
}
const operations: Record<string, string> = {
  gift_expired: "Fin de cortesía",
  paid_expired: "Fin del periodo pagado",
  order: "Solicitud de pago creada",
  confirm: "Pago de BLACK confirmado",
  gift: "Beneficio BLACK asignado",
  reject: "Solicitud BLACK rechazada",
  remove: "Cortesía retirada",
  select: "Credencial activada",
};
export function Membership({
  view: base,
  welcome,
  run,
  busy,
}: {
  view: View;
  welcome?: boolean;
  run: (action: string) => void;
  busy: boolean;
}) {
  const [page, go] = useState("Mi tarjeta");
  const [detail, load] = useState<View>();
  const [failed, fail] = useState(false);
  const full = page === "Mi actividad" || page === "Mi cuenta";
  const rid = base.card.rid,
    plan = base.state.plan;
  useEffect(() => {
    if (!full) return;
    let live = true;
    fail(false);
    request<View>({ action: "view", rivieraId: rid })
      .then((v) => {
        if (!live) return;
        if (v.card.rid !== rid || v.state.plan !== plan || !v.state.selected)
          throw Error();
        load(v);
      })
      .catch(() => {
        if (live) {
          load(undefined);
          fail(true);
        }
      });
    return () => {
      live = false;
    };
  }, [
    full,
    rid,
    plan,
    base.state.used,
    base.state.paidEnd,
    base.state.giftEnd,
  ]);
  const view =
    full && detail
      ? {
          ...detail,
          state: { ...detail.state, ...base.state },
          card: { ...detail.card, ...base.card },
        }
      : base;
  const { state: s, card: c } = view;
  const navigate = (next: string) => {
    go(next);
    if (!["Mi cuenta", "Mi actividad"].includes(next)) load(undefined);
  };
  const path = "/mi-riviera-card/" + rid;

  const [now, tick] = useState(Date.now);
  const [photoBroken, setPhotoBroken] = useState(false);
  useEffect(() => {
    setPhotoBroken(false);
  }, [c.photo, c.rid]);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const expiry =
    s.gift && !s.giftEnd
      ? null
      : [s.giftEnd, s.paidEnd]
          .filter((x): x is string => !!x)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const black = s.plan === "BLACK" && (!expiry || Date.parse(expiry) > now);
  const left = Math.min(90, Math.max(0, Math.ceil((c.deadline - now) / 1000)));
  const home = c.registration;
  if (!s.selected)
    return (
      <div className="rm">
        <p>{s.pending}</p>
        <button disabled={busy} onClick={() => run("select")}>
          Obtener mi Essential
        </button>
        <BlackPayment view={view} />
      </div>
    );
  if (s.plan === "BLACK" && !black)
    return <button onClick={() => run("view")}>Actualizar mi membresía</button>;
  return (
    <div className="rm rc29">
      <nav aria-label="Riviera Card">
        {["Mi tarjeta", "Mi actividad", "Privileges", "Mi cuenta"].map((x) => (
          <button key={x} aria-pressed={page === x} onClick={() => navigate(x)}>
            {x}
          </button>
        ))}
      </nav>
      {page === "Mi tarjeta" && (
        <>
          {welcome && (
            <p role="status">
              ¡Bienvenido, {c.name.split(" ")[0]}! Tu Riviera Card está lista.
            </p>
          )}
          <article
            aria-label={"Credencial Riviera " + (black ? "BLACK" : "ESSENTIAL")}
            className={"rm-pass rm-box " + (black ? "rm-black" : "")}
          >
            <div className="rm-head">
              <img alt="Riviera Open" src="/riviera-open-isotipo-white.png" />
              <div>
                <h3>RIVIERA {black ? "BLACK" : "ESSENTIAL"}</h3>
                <span className="rm-cap">
                  {black ? "BLACK MEMBER" : "Tu identidad deportiva"}
                </span>
              </div>
            </div>
            <div className="rm-owner">
              {black &&
                (c.photo && !photoBroken ? (
                  <img
                    src={c.photo}
                    alt="Foto del titular"
                    onError={() => setPhotoBroken(true)}
                  />
                ) : (
                  <img
                    className="rm-owner__fallback"
                    src="/riviera-open-isotipo-white.png"
                    alt="Isotipo oficial de Riviera Open"
                  />
                ))}
              <div>
                <strong>{c.name}</strong>
                <code>{c.rid}</code>
                {black &&
                  [c.category, c.branch, c.level].filter(Boolean).join(" · ")}
                <small>✓ Identidad verificada</small>
              </div>
            </div>
            <div className="rm-stats">
              <div>
                {black ? "Ranking nacional" : home?.name || "Club de registro"}
                <b>
                  {black
                    ? c.ranking || "Sin ranking"
                    : home?.position
                      ? "#" + home.position
                      : "Sin ranking"}
                </b>
              </div>
              <div>
                <b>Check-ins: {s.used} / {s.quota}</b>
                <span>{s.remaining === 1 ? "Resta 1" : "Restan " + s.remaining} este mes</span>
              </div>
            </div>
            {left > 0 ? (
              <>
                <QRCodeSVG
                  title="QR temporal de check-in"
                  value={c.qr}
                  marginSize={4}
                  size={164}
                />
                <small>QR personal · Vence en {left} s</small>
              </>
            ) : (
              <button onClick={() => run("view")}>Actualizar QR</button>
            )}
            {black && (
              <small>
                {expiry
                  ? "Vigente hasta el " + date(expiry)
                  : "Sin vencimiento"}
              </small>
            )}
          </article>
          <NativeSave view={base} />
          <GeoCheckin
            key={c.rid}
            rid={c.rid}
            remaining={s.remaining}
            refresh={() => run("view")}
          />
          {s.notifications &&
            notices(s)
              .filter((m) => !m.startsWith("Tu beneficio BLACK"))
              .map((m) => (
                <p key={m} role="status">
                  {m}
                </p>
              ))}
          {!black && (
            <button className="rc-offer" onClick={() => navigate("BLACK")}>
              <b>RIVIERA BLACK · ${s.price} MXN / mes</b>
              <small>Pertenecer tiene sus privilegios</small>
              <span>Descubrir BLACK</span>
            </button>
          )}
        </>
      )}
      {page === "BLACK" && (
        <>
          <section className="rm-box rm-black rc29-offer">
            <h3>RIVIERA BLACK</h3>
            <strong>${s.price} MXN / mes</strong>
            <ul>
              <li>30 check-ins mensuales</li>
              <li>Credencial premium con fotografía</li>
              <li>Rankings completos y estadísticas avanzadas</li>
              <li>Descuentos en torneos y retas seleccionados</li>
              <li>
                Riviera Card Privileges y promociones de patrocinadores según
                disponibilidad
              </li>
            </ul>
            <BlackPayment view={view} renew={black || !!s.paidEnd} />
            <small>WhatsApp · Renovación manual</small>
          </section>
          <details className="rm-box">
            <summary>Comparar membresías</summary>
            <h3>Tu identidad deportiva</h3>
            <p>
              Forma parte de Riviera Open y lleva contigo tu identidad
              deportiva.
            </p>
            <div className="rc29-compare">
              <strong>ESSENTIAL · GRATIS</strong>
              <strong>BLACK · ${s.price} MXN / mes</strong>
              {[
                "Riviera ID y tarjeta digital",
                "Geo Check-in y QR",
                "Ranking de registro",
                "Partidos y estadísticas básicas",
                "Check-ins mensuales",
                "Historial de visitas",
                "Foto del jugador",
                "Ranking nacional y multiclub",
                "Análisis y evolución deportiva",
                "Riviera Card Privileges",
                "Descuentos con patrocinadores",
                "Torneos y retas seleccionados",
                "Acceso anticipado y experiencias",
              ].map((text, i) => (
                <React.Fragment key={text}>
                  <span>
                    {text} ·{" "}
                    {i === 4 ? 10 : i === 5 ? "Básico" : i < 4 ? "Sí" : "No"}
                  </span>
                  <span>
                    {text} · {i === 4 ? 30 : i === 5 ? "Detallado" : "Sí"}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </details>
        </>
      )}
      {page === "Privileges" && <Privileges key={c.rid + s.plan} view={view} />}
      {full && failed && (
        <p role="alert">
          No pudimos obtener los detalles. Actualiza tu tarjeta.
        </p>
      )}
      {full && !detail && !failed && <p role="status">Cargando detalles…</p>}
      {page === "Mi cuenta" && (
        <>
          <a href={path}>Ver mi Riviera Card</a>
          {s.notifications &&
            process.env.REACT_APP_CARD_MESSAGES === "true" && (
              <Messages rid={rid} />
            )}
          <details>
            <summary>Guardar acceso web</summary>
            <p>iPhone · Safari → Compartir → Agregar a inicio.</p>
            <p>Android · Chrome → Menú → Agregar a la pantalla principal.</p>
          </details>
          {!navigator.maxTouchPoints && (
            <details>
              <summary>Continuar en el celular</summary>
              <QRCodeSVG
                title="Enlace a la tarjeta web"
                size={160}
                marginSize={4}
                value={window.location.origin + path}
              />
              <small>Abre el enlace y verifica tu identidad.</small>
            </details>
          )}
          {detail && <CardDownload view={view} />}
          <button onClick={() => navigate("BLACK")}>
            {black ? "Renovar mi BLACK" : "Descubrir BLACK"}
          </button>
          <button disabled={busy} onClick={() => run("view")}>
            Actualizar estado
          </button>
          <button disabled={busy} onClick={() => run("logout")}>
            Cerrar acceso
          </button>
          <a href={c.url}>Ver ficha pública</a>
        </>
      )}
      {page === "Mi actividad" && detail && (
        <>
          <section className="rm-box">
            <div className="rm-split">
              <strong>Check-ins del mes</strong>
              <b>
                {s.used}/{s.quota}
              </b>
            </div>
            <div
              className="rm-track"
              role="progressbar"
              aria-label="Visitas del mes"
              aria-valuemax={s.quota}
              aria-valuenow={Math.min(s.used, s.quota)}
            >
              <div
                style={{ width: Math.min(100, (100 * s.used) / s.quota) + "%" }}
              />
            </div>
            <small>
              {s.remaining} disponibles · Reinicio el{" "}
              {date(s.reset + "T12:00:00Z")}
            </small>
          </section>
          <p>Partidos disputados · {c.matches ?? "Sin datos"}</p>
          {black && (
            <p>
              {home?.name} ·{" "}
              {home?.position ? "#" + home.position : "Sin ranking"} · Puntos
              nacionales {c.points ?? "—"}
            </p>
          )}
          {s.notifications && (
            <details>
              <summary>Mis notificaciones</summary>
              {s.notices?.map((n, i) => (
                <p key={i}>
                  {date(n.at)} · {operations[n.op] || n.op}
                </p>
              ))}
              {!s.notices?.length && "Sin avisos recientes."}
            </details>
          )}
          {black && (
            <>
              {" "}
              <h3>Trayectoria deportiva</h3>
              {c.stats ? (
                <div className="rm-stats">
                  {Object.entries({
                    Partidos: c.stats.matches,
                    Victorias: c.stats.wins,
                    Derrotas: c.stats.losses,
                    Efectividad:
                      c.stats.rate == null ? "—" : c.stats.rate + "%",
                    Participaciones: c.formats?.events,
                    Títulos: c.formats?.titles || undefined,
                  }).map(
                    ([k, v]) =>
                      v != null && (
                        <div key={k}>
                          {k}
                          <b>{v}</b>
                        </div>
                      ),
                  )}
                </div>
              ) : (
                <p>Sin partidos registrados.</p>
              )}
              {c.clubs?.map((club, i) => (
                <p key={i}>
                  <b>{club.name}</b> ·{" "}
                  {club.position ? "#" + club.position : "Sin clasificación"} ·{" "}
                  {club.points ?? "—"} pts.
                </p>
              ))}
              <details>
                <summary>Evolución del nivel y formatos</summary>
                {c.formats && (
                  <p>
                    Retas {c.formats.retas} · Ligas {c.formats.leagues} ·
                    Americanos {c.formats.americans} · Torneos{" "}
                    {c.formats.tournaments}
                  </p>
                )}
                {s.trend?.length
                  ? s.trend.map((r, i) => (
                      <p key={i}>
                        {date(r.fecha)} · {r.rating_antes} → {r.rating_despues}
                      </p>
                    ))
                  : "Sin cambios de nivel registrados."}
              </details>
              <p>Racha deportiva · {c.streak ?? "Información insuficiente"}</p>
              {["Compañeros", "Rivalidades"].map((kind) => (
                <details key={kind}>
                  <summary>{kind}</summary>
                  {c.duos?.some((x) => x.kind === kind)
                    ? c.duos
                        .filter((x) => x.kind === kind)
                        .map((x, i) => (
                          <p key={i}>
                            {x.name} · {x.games} partidos · {x.wins} victorias
                          </p>
                        ))
                    : "Información insuficiente"}
                </details>
              ))}
            </>
          )}
          <ActivityPanel key={"activity-" + c.rid} scope="player" rid={c.rid} />
        </>
      )}
    </div>
  );
}
