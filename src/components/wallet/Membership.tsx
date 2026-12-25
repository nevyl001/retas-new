import { HomeInvitations, PlayerInbox } from "./ClubInbox";
import { InstallCard } from "./InstallCard";
import { VisitQr } from "./VisitQr";
import { PadelVisitCounter } from "./PadelVisitCounter";
import { Messages } from "./Messages";
import React, { useEffect, useState } from "react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment } from "./BlackPayment";
import { Privileges } from "./Privileges";
import { request } from "./client";
import { NativeSave } from "./NativeSave";
import { RetaDiscountState, resolveRetaDiscountState } from "./clubPerks";
import "./membership.css";
import "./compact.css";

export type Entitlement = {
  arrivals?: {name:string;expires:string}[] | null;
  validations?: {id:string; at:string; name:string}[] | null;
  retaDiscount?: RetaDiscountState;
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
const tabs = ["Mi tarjeta", "Mi actividad", "Privileges", "Mi cuenta"] as const;
type Tab = (typeof tabs)[number];
export function Membership({
  view: base,
  run,
  busy,
}: {
  view: View;
  welcome?: boolean;
  run: (action: string) => void;
  busy: boolean;
  embedded?: boolean;
  onClose?: () => void;
}) {
  const [clearFailed, setClearFailed] = useState(false);
  const [page, go] = useState<Tab>(() => /^#mensajes(?:\/|$)/.test(window.location.hash) ? "Mi actividad" : "Mi tarjeta");
  const [invitation, setInvitation] = useState(window.location.hash);
  const [openClubInbox, setOpenClubInbox] = useState(() =>
    /^#mensajes(?:\/|$)/.test(window.location.hash),
  );
  useEffect(() => {
    function openInvitation() {
      if (/^#mensajes(?:\/|$)/.test(window.location.hash)) {
        setInvitation(window.location.hash);
        go("Mi actividad");
      }
    }
    window.addEventListener("hashchange", openInvitation);
    return () => window.removeEventListener("hashchange", openInvitation);
  }, []);
  const [detail, load] = useState<View>();
  const [failed, fail] = useState(false);
  const full = page === "Mi actividad";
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
  const navigate = (next: Tab) => {
    go(next);
    if (next !== "Mi actividad") {
      load(undefined);
      setOpenClubInbox(false);
    }
  };
  const openClubMessages = () => {
    setOpenClubInbox(true);
    go("Mi actividad");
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
  const retaDiscount = resolveRetaDiscountState(s, now);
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
  const notifCount = (s.validations?.length || 0) + (s.notices?.length || 0);
  const hasNotifications = notifCount > 0;
  return (
    <div className="rm rc29">
      <nav aria-label="Riviera Card">
        {tabs.map((x) => (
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
                <h3>RIVIERA {black ? "BLACK" : "ESSENTIAL"}</h3>
              </span>
              <span className="rm-tier-pill">{black ? "BLACK" : "GRATIS"}</span>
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
                <small className="rm-verified">✓ Verificada</small>
              </div>
            </div>
            <PadelVisitCounter balance={s} compact />
            {black && (
              <button
                type="button"
                className={
                  "rc29-card-reta-strip" +
                  (retaDiscount.eligible ? " rc29-card-reta-strip--active" : "")
                }
                onClick={() => navigate("Privileges")}
              >
                <span className="rc29-card-reta-strip__label">
                  {retaDiscount.eligible
                    ? "Activo · 10 % en retas"
                    : "Bloqueado hasta tu 5.º check-in"}
                </span>
                <span className="rc29-card-reta-strip__count">
                  {retaDiscount.progress} / {retaDiscount.threshold}
                </span>
              </button>
            )}
            {black && (
              <small className="rm-expiry">
                {expiry
                  ? "Vigente hasta el " + date(expiry)
                  : "Sin vencimiento"}
              </small>
            )}
          </article>
          <HomeInvitations key={c.rid} rid={c.rid} plan={black ? "BLACK" : "ID"} onInbox={openClubMessages} />
          <div className="rc29-card-actions">
            <GeoCheckin
              key={
                c.rid +
                ":" +
                (s.validations?.[0]?.id || "") +
                ":" +
                (s.arrivals?.length || 0) + ":" + clubDay.format(now - 60000)
              }
              rid={c.rid}
              remaining={s.remaining}
              refresh={() => run("view")}
            />
            {s.remaining > 0 && (
              <VisitQr
                key={c.rid + ":" + s.used + ":" + s.reset}
                rid={c.rid}
                refresh={() => run("view")}
              />
            )}
          </div>
          {s.arrivals?.map((item) => (
            <small role="status" className="rc29-arrival-note" key={item.expires}>
              {item.name} · Pendiente de validación por el club (30 min)
            </small>
          ))}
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
      {page === "Privileges" && (
        <Privileges
          key={c.rid + s.plan}
          view={view}
          onOpenClubMessages={openClubMessages}
        />
      )}
      {full && (
        <PlayerInbox
          key={rid + invitation + (openClubInbox ? ":open" : "")}
          rid={rid}
          plan={black ? "BLACK" : "ID"}
          defaultOpen={openClubInbox}
        />
      )}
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
      {page === "Mi actividad" && detail && (
        <>
          <section className="rm-box rc29-activity-counter">
            <PadelVisitCounter balance={s} compact />
            <small className="rc29-muted">
              Reinicio el {date(s.reset + "T12:00:00Z")}
            </small>
          </section>
          <section className="rm-box rm-activity-meta">
            <div className="rm-split">
              <span>Partidos disputados</span>
              <strong>{c.matches ?? "Sin datos"}</strong>
            </div>
          </section>
          {(s.notifications || !!s.validations?.length) && (
            <details className="rm-box rc29-details rc29-notifs">
              <summary className="rc29-accordion__head">
                <span className="rc29-accordion__title-group">
                  <span className="rc29-accordion__eyebrow">Actividad reciente</span>
                  <span className="rc29-accordion__title">Mis notificaciones</span>
                </span>
                <span className="rc29-accordion__right">
                  {notifCount > 0 && (
                    <span className="rc29-accordion__pill">{notifCount}</span>
                  )}
                  <span className="rc29-chevron" aria-hidden="true" />
                </span>
              </summary>
              <div className="rc29-accordion__body">
                {!!s.validations?.length && (
                  <div className="rc29-validation-list">
                    {s.validations.map((item) => (
                      <div
                        key={item.id}
                        className="rc29-notif-item rc29-notif-item--verified"
                      >
                        <span
                          className="rc29-notif-item__dot"
                          aria-hidden="true"
                        />
                        <p className="rc29-notice-row">
                          ✓ Check-in validado · {item.name} · {date(item.at)}
                        </p>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="rc29-notif-clear"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          setClearFailed(false);
                          await request({
                            action: "clearVisitNotices",
                            rivieraId: rid,
                            visit: s.validations?.[0]?.id,
                          });
                          run("view");
                        } catch {
                          setClearFailed(true);
                        }
                      }}
                    >
                      Borrar avisos
                    </button>
                    {clearFailed && (
                      <small role="alert">No pudimos borrar los avisos.</small>
                    )}
                  </div>
                )}
                {!!s.notices?.length && (
                  <div className="rc29-notif-feed">
                    {s.notices.map((n, i) => (
                      <div key={i} className="rc29-notif-item">
                        <span
                          className="rc29-notif-item__dot rc29-notif-item__dot--muted"
                          aria-hidden="true"
                        />
                        <p className="rc29-notice-row">
                          {date(n.at)} · {operations[n.op] || n.op}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                {!hasNotifications && (
                  <small className="rc29-muted">Sin avisos recientes.</small>
                )}
              </div>
            </details>
          )}
          <ActivityPanel key={"activity-" + c.rid} scope="player" rid={c.rid} />
          {black && (
            <details className="rm-box rc29-details">
              <summary>Estadísticas completas</summary>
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
              {c.formats && (
                <p className="rc29-muted">
                  Retas {c.formats.retas} · Ligas {c.formats.leagues} ·
                  Americanos {c.formats.americans} · Torneos{" "}
                  {c.formats.tournaments}
                </p>
              )}
              {!!s.trend?.length &&
                s.trend.map((r, i) => (
                  <p key={i} className="rc29-notice-row">
                    {date(r.fecha)} · {r.rating_antes} → {r.rating_despues}
                  </p>
                ))}
              {c.streak != null && (
                <p className="rc29-muted">Racha deportiva · {c.streak}</p>
              )}
              {["Compañeros", "Rivalidades"].map((kind) =>
                c.duos?.some((x) => x.kind === kind) ? (
                  <div key={kind} className="rc29-duo-group">
                    <span className="rm-cap">{kind}</span>
                    {c.duos
                      .filter((x) => x.kind === kind)
                      .map((x, i) => (
                        <p key={i} className="rc29-notice-row">
                          {x.name} · {x.games} partidos · {x.wins} victorias
                        </p>
                      ))}
                  </div>
                ) : null,
              )}
            </details>
          )}
        </>
      )}
      {page === "Mi cuenta" && (
        <>
          <section className="rm-box rc29-account-row">
            <div className="rc29-account-row__top">
              <div className="rc29-account-row__meta">
                <h3>
                  RIVIERA {black ? "BLACK" : "ESSENTIAL"} · {s.used} / {s.quota}
                </h3>
                <code>{c.rid}</code>
              </div>
              <button
                type="button"
                className="rc29-inline-link"
                onClick={() => navigate("Privileges")}
              >
                Privileges →
              </button>
            </div>
            {black && (
              <small className="rc29-muted">
                {expiry
                  ? "Vigente hasta el " + date(expiry)
                  : "Vigencia sin fecha límite"}
              </small>
            )}
          </section>
          <div className="rc29-account-actions">
            <InstallCard rid={c.rid} />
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
              <button
                type="button"
                className="rc29-list-row rc29-list-row--danger"
                disabled={busy}
                onClick={() => run("logout")}
              >
                <span>Cerrar sesión</span>
                <span className="rc29-list-row__chev" aria-hidden="true">
                  →
                </span>
              </button>
            </div>
          </div>
          {s.notifications &&
            process.env.REACT_APP_CARD_MESSAGES === "true" && (
              <Messages rid={rid} />
            )}
        </>
      )}
    </div>
  );
}

// Refresh transient GPS feedback when the daily window changes, including on resume.
const clubDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City" });
