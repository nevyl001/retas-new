import { CardCoaching } from "./CardCoaching";
import { EnrollmentNotices, type Enrollment } from "./EnrollmentNotices";
import { HomeInvitations, PlayerInbox } from "./ClubInbox";
import { ClubCheckinCard, ClubPromotions } from "./ClubPromotions";
import { InstallCard } from "./InstallCard";
import { VisitQr } from "./VisitQr";
import { PadelVisitCounter, type CheckinStamp } from "./PadelVisitCounter";
import {
  CheckinTimeline,
  type ValidatedCheckinBanner,
} from "./CheckinTimeline";
import { Messages } from "./Messages";
import React, { useEffect, useState } from "react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment, buildBlackWhatsAppUrl } from "./BlackPayment";
import { Privileges } from "./Privileges";
import { request } from "./client";
import { RetaDiscountState, resolveRetaDiscountState } from "./clubPerks";
import "./membership.css";
import "./compact.css";

export type Entitlement = {
  coaching?: boolean;
  arrivals?: { name: string; expires: string; logo?: string | null }[] | null;
  validations?: { id: string; at: string; name: string; logo?: string | null }[] | null;
  checkins?: CheckinStamp[] | null;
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
  whatsappBlack?: boolean;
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
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
export const localDay = (v: string) => calendar.format(new Date(v));
// Los periodos son [inicio, fin). Una medianoche no incluye el día que empieza.
export const lastIncludedDate = (end: string) =>
  date(new Date(Date.parse(end) - 1).toISOString());

export function renewalNotice(s: Entitlement): string | null {
  if (!s.selected || s.plan !== "BLACK" || !s.paidEnd) return null;
  const end = Date.parse(s.paidEnd);
  const now = s.asOf ? Date.parse(s.asOf) : Date.now();
  if (!Number.isFinite(end) || !Number.isFinite(now) || end <= now) return null;
  if (s.gift && (!s.giftEnd || Date.parse(s.giftEnd) > end)) return null;
  const lastDay = calendar.format(end - 1);
  const days = (Date.parse(lastDay) - Date.parse(calendar.format(now))) / 86400000;
  if (days < 0 || days > 5) return null;
  const time = calendar.format(end) === lastDay
    ? " antes de las " + new Date(end).toLocaleTimeString("es-MX", {
        timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      })
    : "";
  return "Renueva BLACK a más tardar el " + lastIncludedDate(s.paidEnd) + time + " (hora de Ciudad de México).";
}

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
    if (Date.parse(s.paidEnd) <= (s.asOf ? Date.parse(s.asOf) : Date.now())) {
      if (!s.gift)
        messages.push(
          "Tu membresía BLACK ha vencido. Reactívala y recupera tus privilegios.",
        );
    }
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
  order: "Solicitud de BLACK registrada",
  confirm: "Pago de BLACK verificado por el equipo",
  gift: "Beneficio BLACK asignado",
  reject: "Solicitud BLACK rechazada",
  remove: "Cortesía retirada",
  select: "Credencial activada",
};
const tabs = [
  "Mi tarjeta",
  "Mi actividad",
  "Promociones",
  "Privileges",
  "Mi cuenta",
] as const;
type Tab = (typeof tabs)[number];
export function Membership({
  view: base,
  onSwitchAccount,
  run,
  busy,
}: {
  view: View;
  welcome?: boolean;
  run: (action: string) => void;
  busy: boolean;
  embedded?: boolean;
  onSwitchAccount?: () => void;
  onClose?: () => void;
}) {
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [clearFailed, setClearFailed] = useState(false);
  const [page, go] = useState<Tab>(() =>
    /^#mensajes(?:\/|$)/.test(window.location.hash)
      ? "Mi actividad"
      : window.location.hash === "#promociones"
        ? "Promociones"
        : "Mi tarjeta",
  );
  const [invitation, setInvitation] = useState(window.location.hash);
  const [openClubInbox, setOpenClubInbox] = useState(() =>
    /^#mensajes(?:\/|$)/.test(window.location.hash),
  );
  const [inboxFocus, setInboxFocus] = useState<{
    id?: string;
    nonce: number;
  } | null>(null);
  const [focusProStats, setFocusProStats] = useState(false);
  const proStatsRef = React.useRef<HTMLElement>(null);
  useEffect(() => {
    function openInvitation() {
      if (/^#mensajes(?:\/|$)/.test(window.location.hash)) {
        setInboxFocus(null);
        setInvitation(window.location.hash);
        setOpenClubInbox(true);
        go("Mi actividad");
      }
    }
    window.addEventListener("hashchange", openInvitation);
    return () => window.removeEventListener("hashchange", openInvitation);
  }, []);
  const [coaching, showCoaching] = useState(false);
  const closeCoaching = React.useCallback(() => showCoaching(false), []);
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
      setInboxFocus(null);
      setFocusProStats(false);
    }
  };
  const openClubMessages = (messageId?: string, expandAll = false) => {
    setOpenClubInbox(expandAll || !messageId);
    setInboxFocus({ id: messageId, nonce: Date.now() });
    setFocusProStats(false);
    go("Mi actividad");
  };
  const openBlackEvolution = () => {
    setOpenClubInbox(false);
    setInboxFocus(null);
    setFocusProStats(true);
    go("Mi actividad");
  };
  useEffect(() => {
    if (page === "Mi actividad" && detail && focusProStats && proStatsRef.current) {
      proStatsRef.current.scrollIntoView?.({ block: "start", behavior: "smooth" });
      setFocusProStats(false);
    }
  }, [page, detail, focusProStats]);

  const [now, tick] = useState(Date.now);
  const [photoBroken, setPhotoBroken] = useState(false);
  const [justValidated, setJustValidated] =
    useState<ValidatedCheckinBanner | null>(null);
  const prevArrivalClubsRef = React.useRef<string[]>([]);
  useEffect(() => {
    setPhotoBroken(false);
  }, [c.photo, c.rid]);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const activeNames = (s.arrivals || []).map((item) => item.name);
    if (activeNames.length > 0) {
      prevArrivalClubsRef.current = activeNames;
      setJustValidated(null);
      return;
    }
    if (prevArrivalClubsRef.current.length > 0 && s.validations?.length) {
      const matched = s.validations.find((v) =>
        prevArrivalClubsRef.current.includes(v.name),
      );
      if (matched) {
        setJustValidated({
          id: matched.id,
          name: matched.name,
          at: matched.at,
          logo: matched.logo,
        });
      }
      prevArrivalClubsRef.current = [];
    }
  }, [s.arrivals, s.validations]);
  const expiry =
    s.gift && !s.giftEnd
      ? null
      : [s.giftEnd, s.paidEnd]
          .filter((x): x is string => !!x)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const black = s.plan === "BLACK" && (!expiry || Date.parse(expiry) > now);
  useEffect(() => {
    if (!black || !s.selected) showCoaching(false);
  }, [black, s.selected]);
  const renewal = black ? renewalNotice(s) : null;
  const openCoaching = black && s.coaching ? () => showCoaching(true) : undefined;
  const retaDiscount = resolveRetaDiscountState(s, now);
  if (!s.selected)
    return (
      <div className="rm rc29">
        <section className="rm-box rc29-onboard">
          <span className="rm-cap">Riviera Privileges</span>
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
  const notifCount = enrollments.filter(item => !item.read_at).length + (s.validations?.length || 0) + (s.notices?.length || 0);
  const hasNotifications = notifCount > 0 || enrollments.length > 0;
  const basicFacts = [
    c.courtPosition ? { label: "Posición", value: c.courtPosition } : null,
    c.rating != null ? { label: "Rating", value: c.rating.toFixed(2) } : null,
    c.age != null ? { label: "Edad", value: `${c.age} años` } : null,
    c.registration?.position != null
      ? { label: "Ranking en el club", value: `#${c.registration.position}` }
      : null,
    c.registration?.name
      ? { label: "Club de registro", value: c.registration.name }
      : null,
  ].filter((item): item is { label: string; value: string } => item !== null);
  // Las notificaciones pueden caducar o pertenecer a otro mes.
  const cycleCheckins = [...(s.checkins ?? [])].sort(
    (a, b) => Date.parse(a.at || "") - Date.parse(b.at || ""),
  );
  const cardActions = (
    <div className="rc29-card-actions">
      <GeoCheckin
        key={
          c.rid +
          ":" +
          (s.validations?.[0]?.id || "") +
          ":" +
          (s.arrivals?.length || 0) +
          ":" +
          clubDay.format(now - 60000)
        }
        rid={c.rid}
        remaining={s.remaining}
        refresh={() => run("view")}
        onCheckedIn={(result) => {
          if (!result.pending) {
            setJustValidated({ name: result.name, at: result.at });
          }
        }}
      />
      {s.remaining > 0 && (
        <VisitQr
          key={c.rid + ":" + s.used + ":" + s.reset}
          rid={c.rid}
          refresh={() => run("view")}
        />
      )}
    </div>
  );
  if (coaching && openCoaching && s.selected) {
    return <div className="rm rc29">
      <CardCoaching key={rid} rid={rid} close={closeCoaching} />
    </div>;
  }
  return (
    <div className="rm rc29">
      <nav aria-label="Riviera Privileges">
        {tabs.map((x) => (
          <button
            key={x}
            title={x === "Mi tarjeta" ? "Mi tarjeta de Riviera Privileges" : undefined}
            type="button"
            aria-pressed={page === x}
            onClick={(e) => {
              navigate(x);
              e.currentTarget.scrollIntoView?.({
                inline: "center",
                block: "nearest",
                behavior: "smooth",
              });
            }}
          >
            {x}
          </button>
        ))}
      </nav>
      {renewal && (page === "Mi tarjeta" || full) && (
        <p className="rc29-notice" role="status">
          {renewal}{" "}
          {s.whatsappBlack || s.payments ? (
            <a
              className="rc29-inline-link"
              href={buildBlackWhatsAppUrl(view, true)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Coordinar pago por WhatsApp
            </a>
          ) : "Contacta al equipo de Riviera Open para coordinar el pago."}
        </p>
      )}
      {page === "Mi tarjeta" && (
        <>
          <HomeInvitations
            key={c.rid}
            rid={c.rid}
            plan={black ? "BLACK" : "ID"}
            onInbox={openClubMessages}
          />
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
            {basicFacts.length > 0 && (
              <div className="rc29-basics-block">
                <span className="rc29-basics__eyebrow">Datos básicos</span>
                <dl className="rc29-basics" aria-label="Datos básicos">
                  {basicFacts.map((fact) => (
                    <div key={fact.label} className="rc29-basics__item">
                      <dt>{fact.label}</dt>
                      <dd>{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <PadelVisitCounter balance={s} compact checkins={cycleCheckins} />
            {!black && (
              <small className="rc29-essential-reset">
                Reinicia {date(s.reset + "T12:00:00Z")}
              </small>
            )}
            {!black && cardActions}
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
              <div className="rc29-black-shortcuts">
                <button
                  type="button"
                  className="rc29-black-shortcut"
                  onClick={openBlackEvolution}
                >
                  Evolución y stats →
                </button>
                <button
                  type="button"
                  className="rc29-black-shortcut"
                  disabled={!openCoaching}
                  onClick={openCoaching}
                >
                  Riviera Coaching →
                </button>
              </div>
            )}
            {black && (
              <small className="rm-expiry">
                {expiry
                  ? "Vigente hasta el " + lastIncludedDate(expiry)
                  : "Sin vencimiento"}
              </small>
            )}
          </article>
          <ClubCheckinCard
            rid={c.rid}
            plan={black ? "BLACK" : "ID"}
            refreshKey={s.used + ":" + (s.validations?.[0]?.id || "")}
            onOpenPromotions={() => navigate("Promociones")}
          />
          {black && cardActions}
          <CheckinTimeline
            arrivals={s.arrivals}
            justValidated={justValidated}
            now={now}
            onDismissValidated={() => setJustValidated(null)}
          />
          {black && base.nativeWallet?.status === "pending_confirmation" && (
            <small className="rc-web" role="note">Confirma tus datos por correo.</small>
          )}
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
      {page === "Promociones" && (
        <ClubPromotions
          key={c.rid}
          rid={c.rid}
          plan={black ? "BLACK" : "ID"}
          onPrivileges={() => navigate("Privileges")}
        />
      )}
      {page === "Privileges" && (
        <Privileges
          key={c.rid + s.plan}
          view={view}
          onCoaching={black ? openCoaching : undefined}
          onOpenClubMessages={openClubMessages}
        />
      )}
      {full && (
        <div className="rc29-activity-top">
          <PlayerInbox
            key={rid + invitation}
            rid={rid}
            plan={black ? "BLACK" : "ID"}
            onEnrollments={setEnrollments}
            defaultOpen={openClubInbox}
            focusMessageId={inboxFocus?.id}
            focusNonce={inboxFocus?.nonce || 0}
            onPromotions={() => navigate("Promociones")}
          />
          {failed && (
            <p role="alert">
              No pudimos obtener los detalles. Actualiza tu tarjeta.
            </p>
          )}
          {!detail && !failed && (
            <p className="rc29-loading" role="status">
              Cargando detalles…
            </p>
          )}
          {detail && (
            <section
              className="rm-box rc29-activity-counter"
              aria-label="Resumen de actividad"
            >
              <div className="rc29-activity-grid">
                <div className="rc29-activity-metric">
                  <span className="rc29-activity-metric__label">
                    Check-ins: {s.used} / {s.quota}
                  </span>
                  <progress className="rc29-usage" aria-label="Check-ins utilizados" value={s.used} max={s.quota} />
                  <small className="rc29-muted">
                    {s.remaining} disp. · Reinicio {date(s.reset + "T12:00:00Z")}
                  </small>
                </div>
                <div className="rc29-activity-metric rc29-activity-metric--right">
                  <span className="rc29-activity-metric__label">
                    Partidos disputados
                  </span>
                  <strong className="rc29-activity-metric__val">
                    {c.matches ?? "Sin datos"}
                  </strong>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
      {full && detail && (
        <>
          {black && (
            <section
              ref={proStatsRef}
              className="rm-box rc29-black-pro"
              aria-label="Evolución y estadísticas BLACK"
            >
              <div className="rc29-black-pro__head">
                <div className="rc29-black-pro__title-group">
                  <span className="rm-cap">Riviera BLACK · Rendimiento</span>
                  <h4>Evolución y estadísticas</h4>
                </div>
                <button
                  type="button"
                  className="rc29-inline-link"
                  onClick={() => navigate("Privileges")}
                >
                  Privileges →
                </button>
              </div>

              {c.stats ? (
                <div className="rc29-pro-kpis">
                  <div className="rc29-pro-kpi">
                    <span>Partidos</span>
                    <b>{c.stats.matches}</b>
                  </div>
                  <div className="rc29-pro-kpi">
                    <span>Victorias</span>
                    <b>{c.stats.wins}</b>
                  </div>
                  <div className="rc29-pro-kpi">
                    <span>Efectividad</span>
                    <b>{c.stats.rate == null ? "—" : `${c.stats.rate}%`}</b>
                  </div>
                  <div className="rc29-pro-kpi">
                    <span>Racha</span>
                    <b
                      className={
                        c.streak != null && c.streak > 0
                          ? "rc29-pro-kpi--positive"
                          : undefined
                      }
                    >
                      {c.streak == null
                        ? "—"
                        : c.streak > 0
                          ? `+${c.streak}`
                          : String(c.streak)}
                    </b>
                  </div>
                  {c.stats.losses != null && (
                    <div className="rc29-pro-kpi">
                      <span>Derrotas</span>
                      <b>{c.stats.losses}</b>
                    </div>
                  )}
                  {c.formats?.events != null && (
                    <div className="rc29-pro-kpi">
                      <span>Eventos</span>
                      <b>{c.formats.events}</b>
                    </div>
                  )}
                  {!!c.formats?.titles && (
                    <div className="rc29-pro-kpi">
                      <span>Títulos</span>
                      <b>{c.formats.titles}</b>
                    </div>
                  )}
                </div>
              ) : (
                <p className="rc29-muted">Sin partidos registrados todavía.</p>
              )}

              {!!s.trend?.length && <RatingEvolution trend={s.trend} />}

              {c.formats && (
                <div
                  className="rc29-format-pills"
                  aria-label="Partidos por modalidad"
                >
                  <span><em>Retas</em><b>{c.formats.retas}</b></span>
                  <span><em>Ligas</em><b>{c.formats.leagues}</b></span>
                  <span><em>Americanos</em><b>{c.formats.americans}</b></span>
                  <span><em>Torneos</em><b>{c.formats.tournaments}</b></span>
                </div>
              )}

              {!!c.duos?.length && (
                <details className="rc29-details rc29-details--inline">
                  <summary>Compañeros y rivalidades</summary>
                  <div className="rc29-duos-wrap">
                    {["Compañeros", "Rivalidades"].map((kind) =>
                      c.duos?.some((x) => x.kind === kind) ? (
                        <div key={kind} className="rc29-duo-group">
                          <span className="rm-cap">{kind}</span>
                          {c.duos
                            .filter((x) => x.kind === kind)
                            .map((x, i) => (
                              <div key={i} className="rc29-duo-row">
                                <strong>{x.name}</strong>
                                <span>
                                  {x.games} PJ · {x.wins} V
                                </span>
                              </div>
                            ))}
                        </div>
                      ) : null,
                    )}
                  </div>
                </details>
              )}

              <div className="rc29-pro-footer">
                <button
                  type="button"
                  className="rc29-pro-chip"
                  onClick={() => navigate("Privileges")}
                >
                  {retaDiscount.eligible
                    ? "10 % en retas · Activo"
                    : `10 % en retas · ${retaDiscount.progress}/${retaDiscount.threshold}`}
                </button>
                <button
                  type="button"
                  className="rc29-pro-chip"
                  disabled={!openCoaching}
                  onClick={openCoaching}
                >
                  Riviera Coaching →
                </button>
              </div>
            </section>
          )}
          <div className="rc29-activity-history">
            {(s.notifications || !!s.validations?.length || enrollments.length > 0) && (
              <details className="rm-box rc29-details rc29-notifs">
                <summary className="rc29-accordion__head">
                  <span className="rc29-accordion__title">Mis notificaciones</span>
                  <span className="rc29-accordion__right">
                    {notifCount > 0 && (
                      <span className="rc29-accordion__pill">{notifCount}</span>
                    )}
                    <span className="rc29-chevron" aria-hidden="true" />
                  </span>
                </summary>
                <div className="rc29-accordion__body">
                  <EnrollmentNotices items={enrollments} rid={rid} update={setEnrollments} />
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
          </div>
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
                  ? "Vigente hasta el " + lastIncludedDate(expiry)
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
              {onSwitchAccount && (
                <button
                  type="button"
                  className="rc29-list-row"
                  disabled={busy}
                  onClick={onSwitchAccount}
                >
                  <span>Usar otro Riviera ID</span>
                  <span className="rc29-list-row__chev" aria-hidden="true">→</span>
                </button>
              )}
              <button
                type="button"
                className="rc29-list-row rc29-list-row--danger"
                disabled={busy}
                onClick={() => run("logout")}
              >
                <span>{onSwitchAccount ? "Cerrar acceso" : "Cerrar sesión"}</span>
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

function RatingEvolution({
  trend,
}: {
  trend: Array<{ fecha: string; rating_antes: number; rating_despues: number }>;
}) {
  const ordered = [...trend].sort(
    (a, b) => Date.parse(a.fecha) - Date.parse(b.fecha),
  );
  const series = [
    ordered[0].rating_antes,
    ...ordered.map((r) => r.rating_despues),
  ];
  const minVal = Math.min(...series);
  const maxVal = Math.max(...series);
  const span = Math.max(0.05, maxVal - minVal);
  const width = 240;
  const height = 52;
  const padX = 6;
  const padY = 7;
  const points = series.map((val, idx) => {
    const x =
      series.length === 1
        ? width / 2
        : padX + (idx / (series.length - 1)) * (width - padX * 2);
    const y =
      height - padY - ((val - minVal) / span) * (height - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), val };
  });
  const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");
  const lastPoint = points[points.length - 1];
  const netDelta = Number(
    (ordered[ordered.length - 1].rating_despues - ordered[0].rating_antes).toFixed(2),
  );
  const latest = ordered[ordered.length - 1].rating_despues;
  return (
    <div className="rc29-trend-card" aria-label="Tendencia de rating">
      <div className="rc29-trend-card__head">
        <div>
          <span className="rc29-trend-card__label">Tendencia de rating</span>
          <strong className="rc29-trend-card__value">{latest.toFixed(2)}</strong>
        </div>
        <span
          className={
            "rc29-trend-delta" +
            (netDelta > 0
              ? " rc29-trend-delta--up"
              : netDelta < 0
                ? " rc29-trend-delta--down"
                : "")
          }
        >
          {netDelta > 0 ? `+${netDelta.toFixed(2)}` : netDelta.toFixed(2)}
        </span>
      </div>
      <svg
        className="rc29-sparkline"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Evolución de rating de ${ordered[0].rating_antes.toFixed(2)} a ${latest.toFixed(2)}`}
      >
        <polyline
          fill="none"
          stroke={
            netDelta >= 0
              ? "rgba(52, 211, 153, 0.9)"
              : "rgba(255, 255, 255, 0.72)"
          }
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polyline}
        />
        <circle
          cx={lastPoint.x}
          cy={lastPoint.y}
          r="3.2"
          fill={
            netDelta >= 0
              ? "rgba(52, 211, 153, 1)"
              : "rgba(250, 250, 250, 0.95)"
          }
        />
      </svg>
      <details className="rc29-details rc29-details--inline">
        <summary>Historial de rating ({ordered.length})</summary>
        <div className="rc29-trend-history">
          {[...ordered].reverse().map((r, i) => {
            const stepDelta = Number((r.rating_despues - r.rating_antes).toFixed(2));
            return (
              <div key={i} className="rc29-trend-row">
                <span className="rc29-trend-row__date">{date(r.fecha)}</span>
                <span className="rc29-trend-row__vals">
                  {r.rating_antes.toFixed(2)} → {r.rating_despues.toFixed(2)}
                </span>
                <span
                  className={
                    "rc29-trend-row__delta" +
                    (stepDelta > 0 ? " rc29-trend-row__delta--up" : "")
                  }
                >
                  {stepDelta > 0 ? `+${stepDelta.toFixed(2)}` : stepDelta.toFixed(2)}
                </span>
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}
