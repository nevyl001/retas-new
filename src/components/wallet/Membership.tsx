import { InstallCard } from "./InstallCard";
import { VisitQr } from "./VisitQr";
import { PadelVisitCounter } from "./PadelVisitCounter";
import { Messages } from "./Messages";
import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment } from "./BlackPayment";
import { Privileges } from "./Privileges";
import { request } from "./client";
import { NativeSave } from "./NativeSave";
import "./membership.css";
import "./compact.css";

export type Entitlement = {
  arrivals?: {name:string;expires:string}[] | null;
  validations?: {id:string; at:string; name:string}[] | null;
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

  nativeWallet?: {
    status:
      | "ready"
      | "pending_confirmation"
      | "not_configured"

      | "inactive";
    providers: { apple: boolean; google: boolean };
  };
  card: WalletCard & {
    deadline?: number;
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
  embedded = false,
  onClose,
}: {
  view: View;
  welcome?: boolean;
  run: (action: string) => void;
  busy: boolean;
  embedded?: boolean;
  onClose?: () => void;
}) {
  const [clearFailed, setClearFailed] = useState(false);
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
  const handleStayOnProfile = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!embedded || !onClose) return;
    if (
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/mi-riviera-card/")
    ) {
      return;
    }
    event.preventDefault();
    onClose();
  };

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
  const home = c.registration;
  if (!s.selected)
    return (
      <div className="rm rc29">
        <section className="rm-box rc29-onboard">
          <span className="rm-cap">Riviera Card</span>
          <h3>Activa tu credencial</h3>
          {s.pending && <p className="rc29-pending">{s.pending}</p>}
          <button
            type="button"
            className="rc29-primary-btn"
            disabled={busy}
            onClick={() => run("select")}
          >
            Obtener mi Essential
          </button>
          <BlackPayment view={view} />
        </section>
      </div>
    );
  if (s.plan === "BLACK" && !black)
    return (
      <div className="rm rc29">
        <button
          type="button"
          className="rc29-primary-btn"
          onClick={() => run("view")}
        >
          Actualizar mi membresía
        </button>
      </div>
    );
  return (
    <div className="rm rc29">
      <nav aria-label="Riviera Card">
        {["Mi tarjeta", "Mi actividad", "Privileges", "Mi cuenta"].map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={page === x}
            onClick={() => navigate(x)}
          >
            {x}
          </button>
        ))}
      </nav>
      {page === "Mi tarjeta" && (
        <>
          {welcome && (
            <p className="rc29-welcome" role="status">
              ¡Bienvenido, {c.name.split(" ")[0]}! Tu Riviera Card está lista.
            </p>
          )}
          <article
            aria-label={"Credencial Riviera " + (black ? "BLACK" : "ESSENTIAL")}
            className={
              "rm-pass rm-box " + (black ? "rm-black" : "rm-essential")
            }
          >
            <div className="rm-head">
              <span className="rm-head__brand">
                <img
                  alt="Isotipo oficial de Riviera Open"
                  src="/riviera-open-isotipo-white.png"
                />
                <span>
                  <h3>RIVIERA {black ? "BLACK" : "ESSENTIAL"}</h3>
                  <span className="rm-cap">Riviera Open</span>
                </span>
              </span>
              <span className="rm-tier-pill">
                {black ? "Miembro BLACK" : "Gratis"}
              </span>
            </div>
            <div className="rm-owner">
              <div
                className={
                  "rm-owner__frame" +
                  (c.photo && !photoBroken ? "" : " rm-owner__frame--fallback")
                }
              >
                {c.photo && !photoBroken ? (
                  <img
                    src={c.photo}
                    alt="Foto del titular"
                    referrerPolicy="no-referrer"
                    onError={() => setPhotoBroken(true)}
                  />
                ) : (
                  <img
                    src="/riviera-open-isotipo-white.png"
                    alt=""
                    aria-hidden="true"
                    className="rm-owner__fallback"
                  />
                )}
              </div>
              <div className="rm-owner__meta">
                <strong>{c.name}</strong>
                <code>{c.rid}</code>
                {black &&
                  [c.category, c.branch, c.level].filter(Boolean).length >
                    0 && (
                    <span className="rm-owner__tags">
                      {[c.category, c.branch, c.level]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                <small className="rm-verified">✓ Identidad verificada</small>
              </div>
            </div>
            <PadelVisitCounter balance={s} />
            <a
              className="rv-profile"
              href={c.url}
              onClick={handleStayOnProfile}
            >
              <span>
                {black ? "Ranking nacional" : home?.name || "Club de registro"}{" "}
                ·{" "}
                <strong>
                  {black
                    ? c.ranking || "Sin ranking"
                    : home?.position
                      ? "#" + home.position
                      : "Sin ranking"}
                </strong>
              </span>
              <span className="rv-profile__cta">Ver perfil →</span>
            </a>
            {s.remaining > 0 && (
              <VisitQr
                key={c.rid + ":" + s.used + ":" + s.reset}
                rid={c.rid}
                refresh={() => run("view")}
              />
            )}
            {black && (
              <small className="rm-expiry">
                {expiry
                  ? "Vigente hasta el " + date(expiry)
                  : "Sin vencimiento"}
              </small>
            )}
          </article>
          {s.arrivals?.map(item => <small role="status" key={item.expires}>
            {item.name} · Pendiente de validación por el club (30 min)
          </small>)}
          {!!s.validations?.length && <section className="rc-validation">
            <div role="status">
              <strong>✓ Check-in validado · {s.validations[0].name}</strong>
              <small>Sigue jugando en Riviera Open. Cada partido cuenta.</small>
            </div>
            <details className="rc-more">
            <summary>Avisos de visitas ({s.validations.length})</summary>
            {s.validations.map(item => <p key={item.id}>{item.name} · {date(item.at)}</p>)}
            <button disabled={busy} onClick={async () => {
              try {
                setClearFailed(false);
                await request({action:"clearVisitNotices",rivieraId:rid,visit:s.validations?.[0]?.id});
                run("view");
              } catch { setClearFailed(true); }
            }}>Borrar avisos</button>
            {clearFailed && <small role="alert">No pudimos borrar los avisos.</small>}
            </details>
          </section>}
          <GeoCheckin
            key={c.rid + ":" + (s.validations?.[0]?.id || "") + ":" + (s.arrivals?.length || 0)}
            rid={c.rid}
            remaining={s.remaining}
            refresh={() => run("view")}
          />
          <NativeSave view={base} />
          {s.notifications &&
            notices(s)
              .filter((m) => !m.startsWith("Tu beneficio BLACK"))
              .map((m) => (
                <p key={m} className="rc29-notice" role="status">
                  {m}
                </p>
              ))}
        </>
      )}
      {page === "Privileges" && <Privileges key={c.rid + s.plan} view={view} />}
      {full && failed && (
        <p role="alert">
          No pudimos obtener los detalles. Actualiza tu tarjeta.
        </p>
      )}
      {full && !detail && !failed && (
        <p className="rc29-loading" role="status">
          Cargando detalles…
        </p>
      )}
      {page === "Mi cuenta" && (
        <>
          <section className="rm-box rm-account-summary">
            <div className="rm-split">
              <div>
                <span className="rm-cap">Estado actual</span>
                <h3>RIVIERA {black ? "BLACK" : "ESSENTIAL"}</h3>
                <code>{c.rid}</code>
              </div>
              <div className="rm-account-quota">
                <b>
                  {s.used} / {s.quota}
                </b>
                <small>check-ins</small>
              </div>
            </div>
            {black && (
              <small className="rc29-muted">
                {expiry
                  ? "Vigente hasta el " + date(expiry)
                  : "Vigencia sin fecha límite"}
              </small>
            )}
            <button
              type="button"
              className="rc29-inline-link"
              onClick={() => navigate("Privileges")}
            >
              {black
                ? "Gestionar BLACK en Privileges →"
                : "Conocer Riviera BLACK en Privileges →"}
            </button>
          </section>

          <section className="rm-box rc29-list-group">
            <span className="rm-cap">Acceso en tu dispositivo</span>
            <InstallCard rid={c.rid} />
            <div className="rc29-list">
              <a className="rc29-list-row" href={path}>
                <span>Ver mi Riviera Card</span>
                <span className="rc29-list-row__chev" aria-hidden="true">
                  →
                </span>
              </a>
            </div>
            {!navigator.maxTouchPoints && (
              <details className="rc29-details rc29-details--inline">
                <summary>Continuar en el celular</summary>
                <div className="rc-ticket__frame rc-ticket__frame--compact">
                  <QRCodeSVG
                    title="Enlace a la tarjeta web"
                    size={160}
                    marginSize={4}
                    value={window.location.origin + path}
                  />
                </div>
                <small className="rc29-muted">
                  Abre el enlace y verifica tu identidad.
                </small>
              </details>
            )}
          </section>

          {s.notifications &&
            process.env.REACT_APP_CARD_MESSAGES === "true" && (
              <Messages rid={rid} />
            )}

          <section className="rm-box rc29-list-group">
            <span className="rm-cap">Sesión y perfil</span>
            <div className="rc29-list">
              <button
                type="button"
                className="rc29-list-row"
                disabled={busy}
                onClick={() => run("view")}
              >
                <span>Actualizar estado</span>
                <span className="rc29-list-row__chev" aria-hidden="true">
                  ↻
                </span>
              </button>
              <a
                className="rc29-list-row"
                href={c.url}
                onClick={handleStayOnProfile}
              >
                <span>Ver ficha pública</span>
                <span className="rc29-list-row__chev" aria-hidden="true">
                  →
                </span>
              </a>
              <button
                type="button"
                className="rc29-list-row rc29-list-row--danger"
                disabled={busy}
                onClick={() => run("logout")}
              >
                <span>Cerrar acceso</span>
                <span className="rc29-list-row__chev" aria-hidden="true">
                  →
                </span>
              </button>
            </div>
          </section>
        </>
      )}
      {page === "Mi actividad" && detail && (
        <>
          <section className="rm-box">
            <PadelVisitCounter balance={s} />
            <small className="rc29-muted">
              Reinicio el {date(s.reset + "T12:00:00Z")}
            </small>
          </section>
          <section className="rm-box rm-activity-meta">
            <div className="rm-split">
              <span>Partidos disputados</span>
              <strong>{c.matches ?? "Sin datos"}</strong>
            </div>
            {black && (
              <p className="rc29-muted">
                {home?.name} ·{" "}
                {home?.position ? "#" + home.position : "Sin ranking"} · Puntos
                nacionales {c.points ?? "—"}
              </p>
            )}
          </section>
          {s.notifications && (
            <details className="rm-box rc29-details">
              <summary>Mis notificaciones</summary>
              {s.notices?.map((n, i) => (
                <p key={i} className="rc29-notice-row">
                  {date(n.at)} · {operations[n.op] || n.op}
                </p>
              ))}
              {!s.notices?.length && (
                <small className="rc29-muted">Sin avisos recientes.</small>
              )}
            </details>
          )}
          {black && (
            <section className="rm-box">
              <span className="rm-cap">Trayectoria deportiva</span>
              <h3>Rendimiento acumulado</h3>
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
                          <span>{k}</span>
                          <b>{v}</b>
                        </div>
                      ),
                  )}
                </div>
              ) : (
                <p className="rc29-muted">Sin partidos registrados.</p>
              )}
              {c.clubs?.map((club, i) => (
                <p key={i} className="rc29-club-line">
                  <b>{club.name}</b> ·{" "}
                  {club.position ? "#" + club.position : "Sin clasificación"} ·{" "}
                  {club.points ?? "—"} pts.
                </p>
              ))}
              <details className="rc29-details rc29-details--inline">
                <summary>Evolución del nivel y formatos</summary>
                {c.formats && (
                  <p>
                    Retas {c.formats.retas} · Ligas {c.formats.leagues} ·
                    Americanos {c.formats.americans} · Torneos{" "}
                    {c.formats.tournaments}
                  </p>
                )}
                {s.trend?.length ? (
                  s.trend.map((r, i) => (
                    <p key={i}>
                      {date(r.fecha)} · {r.rating_antes} → {r.rating_despues}
                    </p>
                  ))
                ) : (
                  <small className="rc29-muted">
                    Sin cambios de nivel registrados.
                  </small>
                )}
              </details>
              <p className="rc29-muted">
                Racha deportiva · {c.streak ?? "Información insuficiente"}
              </p>
              {["Compañeros", "Rivalidades"].map((kind) => (
                <details key={kind} className="rc29-details rc29-details--inline">
                  <summary>{kind}</summary>
                  {c.duos?.some((x) => x.kind === kind) ? (
                    c.duos
                      .filter((x) => x.kind === kind)
                      .map((x, i) => (
                        <p key={i}>
                          {x.name} · {x.games} partidos · {x.wins} victorias
                        </p>
                      ))
                  ) : (
                    <small className="rc29-muted">
                      Información insuficiente
                    </small>
                  )}
                </details>
              ))}
            </section>
          )}
          <ActivityPanel key={"activity-" + c.rid} scope="player" rid={c.rid} />
        </>
      )}
    </div>
  );
}
