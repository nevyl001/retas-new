import React, { useEffect, useState, useRef } from "react";
import { request } from "./client";
import { BlackPayment } from "./BlackPayment";
import { NativeSave } from "./NativeSave";
import type { View } from "./Membership";
import {
  ClubPerk,
  RetaTariffSummary,
  formatIsoDateShort,
  formatMxn,
  parsePerkTextFallback,
  resolveRetaDiscountState,
} from "./clubPerks";

export type Item = {
  id: string;
  revision: string;
  category: string;
  title: string;
  sponsor: string;
  description: string;
  terms: string;
  logo?: string;
  image?: string;
  amount?: number;
  base_mxn?: number;
  kind: string;
  starts: string;
  ends: string;
  validation: string;
  available: number | null;
  per_player: number;
  perk?: ClubPerk | null;
};
type Ticket = {
  title: string;
  code: string;
  until: string;
  final?: number;
  destination?: string;
};

function Offer({
  item: b,
  rid,
  black,
}: {
  item: Item;
  rid: string;
  black: boolean;
}) {
  const [ticket, set] = useState<Ticket>();
  const [error, say] = useState("");
  const [busy, wait] = useState(false);
  const [imageBroken, setImageBroken] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const parsed = b.perk
    ? { text: b.terms, perk: b.perk }
    : parsePerkTextFallback(b.terms || "", black ? "BLACK" : "ID");
  const perk = parsed.perk;
  const cleanTerms = parsed.text;
  useEffect(() => {
    setImageBroken(false);
    setLogoBroken(false);
  }, [b.revision, b.image, b.logo]);
  const call = (operation: string) =>
    request<Ticket>({
      action: "privileges",
      rivieraId: rid,
      operation,
      input: { id: b.id, revision: b.revision },
    });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((i) => i.isIntersecting)) {
        observer.disconnect();
        void request({
          action: "privileges",
          rivieraId: rid,
          operation: "view",
          input: { id: b.id, revision: b.revision },
        }).catch(() => {});
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [b.id, b.revision, rid]);
  useEffect(() => {
    if (!ticket) return;
    const t = setTimeout(
      () => set(undefined),
      Math.max(0, Date.parse(ticket.until) - Date.now()),
    );
    return () => clearTimeout(t);
  }, [ticket]);
  return (
    <article ref={ref} className="rm-box rc29-offer">
      {b.image && !imageBroken && (
        <img
          className="rc29-image"
          alt=""
          loading="lazy"
          src={b.image}
          onError={() => setImageBroken(true)}
        />
      )}
      {b.logo && (
        <img
          className="rc29-logo"
          alt={b.sponsor}
          src={logoBroken ? "/riviera-open-isotipo-white.png" : b.logo}
          onError={() => {
            if (!logoBroken) setLogoBroken(true);
          }}
        />
      )}
      <span className="rm-cap">
        {b.category} · {b.sponsor}
      </span>
      {perk && (
        <div className="rc29-perk-tags" aria-label="Etiquetas del beneficio">
          <span className="rc29-perk-pill">{perk.typeLabel}</span>
          <span
            className={
              "rc29-perk-pill" +
              (perk.eligibility === "ALL"
                ? " rc29-perk-pill--all"
                : " rc29-perk-pill--black")
            }
          >
            {perk.eligibility === "ALL" ? "Todos los planes" : "Solo BLACK"}
          </span>
          {perk.label && perk.label !== perk.typeLabel && (
            <span className="rc29-perk-pill rc29-perk-pill--label">
              {perk.label}
            </span>
          )}
        </div>
      )}
      <h3>{b.title}</h3>
      <p>{b.description}</p>
      {b.amount && (
        <strong>
          {b.kind === "percentage" ? b.amount + "%" : "$" + b.amount + " MXN"}{" "}
          de descuento
        </strong>
      )}
      <small className="rc29-muted">
        {new Date(b.starts).toLocaleDateString("es-MX")} –{" "}
        {perk?.until
          ? formatIsoDateShort(perk.until)
          : new Date(b.ends).toLocaleString("es-MX")}{" "}
        · {b.available ?? "Sin límite"} disponibles · {b.per_player} por persona
      </small>
      <details
        className="rc29-details rc29-details--inline"
        onToggle={(e) => {
          if (e.currentTarget.open) void call("click").catch(() => {});
        }}
      >
        <summary>Consultar condiciones</summary>
        <p>{cleanTerms}</p>
      </details>
      {black ? (
        ticket ? (
          <div className="rc29-redeem">
            <strong>Presenta este código a Riviera Open</strong>
            <code>{ticket.code}</code>
            <small>
              Válido hasta {new Date(ticket.until).toLocaleTimeString("es-MX")}.
              Sujeto a confirmación.
            </small>
            {ticket.final != null && (
              <b>Importe final · ${ticket.final} MXN</b>
            )}
            {ticket.destination && (
              <a
                target="_blank"
                rel="noreferrer"
                href={ticket.destination}
                onClick={() => void call("click").catch(() => {})}
              >
                Consultar con el responsable
              </a>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="rc29-primary-btn"
            disabled={busy || b.available === 0}
            onClick={async () => {
              wait(true);
              say("");
              try {
                set(await call("request"));
              } catch {
                say(
                  "No se pudo obtener el beneficio. Comprueba tu vigencia, las condiciones y los usos disponibles.",
                );
              } finally {
                wait(false);
              }
            }}
          >
            Obtener beneficio
          </button>
        )
      ) : perk?.eligibility === "ALL" ? (
        <small className="rc29-muted">
          Vigente en sede para socios ESSENTIAL y BLACK. Presenta tu tarjeta de Riviera
          Privileges al organizar o en recepción.
        </small>
      ) : (
        <small className="rc29-muted">Exclusivo RIVIERA BLACK.</small>
      )}
      {error && <small role="alert">{error}</small>}
    </article>
  );
}

const TARIFF_REASONS: Record<RetaTariffSummary["reason"], string> = {
  applied: "10 % aplicado sobre tu lugar en reta oficial de Riviera Open.",
  not_official_reta:
    "El beneficio aplica únicamente en retas oficiales de Riviera Open.",
  black_required: "Requiere RIVIERA BLACK vigente.",
  checkins_required: "Disponible al completar tu 5.º check-in en este ciclo.",
  cashier_promo_conflict:
    "No acumulable automáticamente con promociones de caja.",
};

export function Privileges({
  view,
  onCoaching,
  onOpenClubMessages,
}: {
  view: View;
  onCoaching?: () => void;
  onOpenClubMessages?: () => void;
}) {
  const rid = view.card.rid;
  const discount = resolveRetaDiscountState(view.state);
  const black = discount.blackActive;
  const price = view.state.price ?? 99;
  const blackLimit = view.state.limits.BLACK;
  const essentialLimit = view.state.limits.ID;
  const minute = Math.floor(Date.parse(view.state.asOf || "") / 300000);
  const [offset, page] = useState(0);
  const [items, set] = useState<Item[]>();
  const [error, fail] = useState(false);

  const [baseAmount, setBaseAmount] = useState("250");
  const [cashierPromo, setCashierPromo] = useState(false);
  const [tariff, setTariff] = useState<RetaTariffSummary | null>(null);
  const [tariffBusy, setTariffBusy] = useState(false);
  const [tariffError, setTariffError] = useState("");

  useEffect(() => {
    let active = true;
    fail(false);
    request<{ items: Item[] | null }>({
      action: "privileges",
      rivieraId: rid,
      operation: "list",
      input: { offset },
    })
      .then((r) => {
        if (active) set(r.items || []);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [rid, offset, minute]);

  const benefits = [
    {
      label: "Check-ins / mes",
      essential: String(essentialLimit),
      black: String(blackLimit),
      title: `${blackLimit} check-ins/mes`,
      desc: `Frente a ${essentialLimit}/mes en ESSENTIAL.`,
    },
    {
      label: "Riviera Coaching",
      essential: "—",
      black: "Incluido",
      desc: "Seguimiento técnico, retroalimentación de partidos y guía de evolución.",
    },
    {
      label: "10 % en retas (5.º check-in)",
      essential: "—",
      black: "Incluido",
      title: "10 % en retas desde el 5.º check-in",
      desc: "Aplica sobre tu lugar en retas oficiales · no acumulable.",
    },
    {
      label: "Estadísticas y evolución",
      essential: "Básico",
      black: "Completo",
      desc: "Tendencia de rating, racha, efectividad, modalidades y rivalidades.",
    },
    {
      label: "Perks ampliados",
      essential: "Básico",
      black: "Ampliado",
      desc: "Beneficios por club, comunidades, alianzas y tarjeta personalizada.",
    },
    {
      label: "Promociones e invitaciones Solo BLACK",
      essential: "—",
      black: "Incluido",
      desc: "Accede a los beneficios exclusivos que ofrece cada club.",
    },
    {
      label: "Progreso por sede",
      essential: "Básico",
      black: "Incluido",
      desc: "Cada club lleva su propio conteo de visitas para cada promoción.",
    },
    {
      label: "Riviera Cam",
      essential: "Estándar",
      black: "Estándar",
      desc: "Guarda y descarga videos de tus puntos en las sedes con cámaras habilitadas.",
    },
    {
      label: "Insignia BLACK en Riviera ID",
      essential: "—",
      black: "Incluido",
      desc: "Tu credencial identifica tu membresía activa.",
    },
    { label: "Foto y etiquetas", essential: "—", black: "Incluido" },
    { label: "QR y Geo Check-in", essential: "Incluido", black: "Incluido" },
    { label: "Mensajes de clubes", essential: "Incluido", black: "Incluido" },
  ];

  const walletFlagEnabled =
    process.env.REACT_APP_RIVIERA_NATIVE_WALLET === "true";
  const walletProviders = view.nativeWallet?.providers ?? view.native;
  const walletStatus =
    view.nativeWallet?.status ??
    (walletProviders?.apple || walletProviders?.google
      ? "ready"
      : "not_configured");
  const walletIssuanceActive =
    walletFlagEnabled &&
    black &&
    walletStatus === "ready" &&
    Boolean(walletProviders?.apple || walletProviders?.google);

  const hasCatalog = error || (items !== undefined && items.length > 0);
  const pct = Math.min(100, Math.round((discount.progress / discount.threshold) * 100));

  async function calculateTariff(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number(baseAmount);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setTariffError("Ingresa una tarifa base válida en MXN.");
      return;
    }
    setTariffBusy(true);
    setTariffError("");
    try {
      const summary = await request<RetaTariffSummary>({
        action: "privileges",
        rivieraId: rid,
        operation: "tariff",
        input: {
          baseMxn: numeric,
          cashierPromoApplied: cashierPromo,
          officialRivieraReta: true,
        },
      });
      setTariff(summary);
    } catch {
      setTariff(null);
      setTariffError(
        "No se pudo validar el resumen de tarifa. Inténtalo nuevamente.",
      );
    } finally {
      setTariffBusy(false);
    }
  }

  return (
    <div className="rc29-priv-layout">
      <section className="rm-box rm-black rc29-black-showcase">
        <div className="rc29-black-showcase__top">
          <span className="rc29-black-showcase__brand">
            <img
              src="/riviera-open-isotipo-white.png"
              alt=""
              aria-hidden="true"
            />
            <span>
              <strong>RIVIERA BLACK · ${price} MXN / mes</strong>
              <span className="rc29-black-showcase__tagline">
                Pertenecer tiene sus privilegios.
              </span>
            </span>
          </span>
          {black && <span className="rm-tier-pill">Activa</span>}
        </div>

        <ul className="rc29-priv-list" aria-label="Beneficios RIVIERA BLACK">
          {benefits.filter((benefit) => benefit.desc).map((benefit) => (
            <li key={benefit.label} className="rc29-priv-list__item">
              <span className="rc29-priv-list__check" aria-hidden="true">
                ✓
              </span>
              <span className="rc29-priv-list__content">
                <span className="rc29-priv-list__title">{benefit.title ?? benefit.label}</span>
                {benefit.label === "Riviera Coaching" && (black && onCoaching ?
                  <button type="button" className="rc29-inline-link" onClick={onCoaching}>Abrir mi coaching →</button> :
                  <small className="rc29-priv-list__desc">{black ? "Acceso aún no habilitado" : "Disponible solo con BLACK"}</small>)}
                {benefit.desc && (
                  <small className="rc29-priv-list__desc">{benefit.desc}</small>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="rc29-black-showcase__cta">
          <BlackPayment
            view={view}
            renew={black || !!view.state.paidEnd}
            compact
          />
        </div>

        <details className="rc29-details rc29-details--inline">
          <summary>Comparar ESSENTIAL vs BLACK</summary>
          <div className="rc29-compare-table" role="table" aria-label="Planes Riviera Privileges">
            <div role="row" className="rc29-compare-row rc29-compare-row--head">
              <span role="columnheader">Beneficio</span>
              <span role="columnheader">ESSENTIAL</span>
              <span role="columnheader">BLACK</span>
            </div>
            {benefits.map(({ label, essential, black: blackValue }) => (
              <div role="row" key={label} className="rc29-compare-row">
                <span role="rowheader">{label}</span>
                <span role="cell" className="rc29-compare-val">{essential}</span>
                <span role="cell" className="rc29-compare-val rc29-compare-val--black">
                  {blackValue}
                </span>
              </div>
            ))}
          </div>
        </details>
      </section>

      <section
        className="rm-box rc29-reta-benefit"
        aria-label="Descuento escalonado en retas oficiales"
      >
        <div className="rc29-reta-benefit__head">
          <span className="rm-cap">Retas oficiales Riviera Open</span>
          <span
            className={
              "rc29-reta-status" +
              (discount.eligible
                ? " rc29-reta-status--active"
                : black
                  ? " rc29-reta-status--locked"
                  : "")
            }
          >
            {!black
              ? "Exclusivo BLACK"
              : discount.eligible
                ? "Activo · 10 % en retas"
                : "Bloqueado hasta tu 5.º check-in"}
          </span>
        </div>

        {black ? (
          <>
            <div className="rc29-reta-benefit__meter">
              <strong className="rc29-reta-benefit__count">
                {discount.progress} / {discount.threshold}
              </strong>
              <small className="rc29-muted">check-ins en este ciclo</small>
            </div>
            <div
              className="rc29-reta-bar"
              role="progressbar"
              aria-label="Progreso para 10 % en retas oficiales"
              aria-valuemin={0}
              aria-valuemax={discount.threshold}
              aria-valuenow={discount.progress}
            >
              <span
                className={
                  "rc29-reta-bar__fill" +
                  (discount.eligible ? " rc29-reta-bar__fill--ready" : "")
                }
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="rc29-muted rc29-reta-benefit__copy">
              {discount.eligible
                ? "Aplica 10 % sobre tu participación/asiento en retas oficiales de Riviera Open durante este ciclo. No acumulable con promociones de caja."
                : `Te ${discount.remainingToUnlock === 1 ? "falta 1 check-in" : `faltan ${discount.remainingToUnlock} check-ins`} en este ciclo para activar 10 % sobre tu lugar en retas oficiales. No acumulable con promociones de caja.`}
            </p>
            <details className="rc29-details rc29-details--inline">
              <summary>Validar resumen de tarifa</summary>
              <form
                className="rc29-tariff-form"
                onSubmit={(e) => void calculateTariff(e)}
              >
                <label className="rc29-tariff-field">
                  <span>Tarifa de tu lugar en reta (MXN)</span>
                  <input
                    type="number"
                    min="1"
                    max="50000"
                    step="0.01"
                    required
                    value={baseAmount}
                    onChange={(e) => {
                      setBaseAmount(e.target.value);
                      setTariff(null);
                      setTariffError("");
                    }}
                  />
                </label>
                <label className="rc29-tariff-check">
                  <input
                    type="checkbox"
                    checked={cashierPromo}
                    onChange={(e) => {
                      setCashierPromo(e.target.checked);
                      setTariff(null);
                    }}
                  />
                  <span>Ya tiene promoción de caja aplicada</span>
                </label>
                <button
                  type="submit"
                  className="rc29-ghost-btn"
                  disabled={tariffBusy}
                >
                  {tariffBusy ? "Validando…" : "Calcular tarifa validada"}
                </button>
              </form>
              {tariffError && <small role="alert">{tariffError}</small>}
              {tariff && (
                <div className="rc29-tariff-summary" role="status">
                  <div className="rc29-tariff-row">
                    <span>Tarifa base (tu lugar)</span>
                    <b>{formatMxn(tariff.baseMxn)}</b>
                  </div>
                  <div className="rc29-tariff-row">
                    <span>Descuento BLACK ({tariff.discountPercent} %)</span>
                    <b>
                      {tariff.applied
                        ? `−${formatMxn(tariff.discountMxn)}`
                        : "$0 MXN"}
                    </b>
                  </div>
                  <div className="rc29-tariff-row rc29-tariff-row--total">
                    <span>Total validado</span>
                    <strong>{formatMxn(tariff.finalMxn)}</strong>
                  </div>
                  <small className="rc29-muted">
                    {TARIFF_REASONS[tariff.reason]}
                  </small>
                </div>
              )}
            </details>
          </>
        ) : (
          <p className="rc29-muted rc29-reta-benefit__copy">
            Con RIVIERA BLACK desbloqueas 10 % sobre tu lugar en retas oficiales
            al llegar a tu 5.º check-in del ciclo (no acumulable con promociones
            de caja).
          </p>
        )}

        <div className="rc29-reta-benefit__links">
          {hasCatalog && (
            <a className="rc29-inline-link" href="#rc29-club-promos">
              Ver promociones activas del club ↓
            </a>
          )}
          {onOpenClubMessages && (
            <button
              type="button"
              className="rc29-inline-link"
              onClick={onOpenClubMessages}
            >
              Ver promociones y mensajes de clubes →
            </button>
          )}
        </div>
      </section>

      <section
        className="rm-box rc29-wallet-pass"
        aria-label="Pase Wallet"
      >
        <div className="rc29-wallet-pass__head">
          <span className="rm-cap">
            {walletIssuanceActive
              ? "Pase Wallet"
              : "Próximamente · Pase Wallet"}
          </span>
          {!walletIssuanceActive && (
            <span className="rc29-wallet-pass__badge">
              No disponible por ahora
            </span>
          )}
        </div>
        {walletIssuanceActive ? (
          <div className="rc29-wallet-pass__actions">
            <p className="rc29-muted rc29-wallet-pass__copy">
              Guarda tu tarjeta de Riviera Privileges en Wallet desde este dispositivo.
            </p>
            <NativeSave view={view} />
          </div>
        ) : (
          <p className="rc29-muted rc29-wallet-pass__copy">
            El pase para Apple Wallet y Google Wallet no está disponible por
            ahora. Tu tarjeta web, QR y Geo Check-in operan con normalidad.
          </p>
        )}
      </section>

      {hasCatalog && (
        <section
          id="rc29-club-promos"
          className="rm-box rc29-priv-catalog"
          aria-label="Promociones"
        >
          <span className="rm-cap">
            Promociones · Perks por club, comunidades y alianzas
          </span>
          {error ? (
            <p role="alert">No se pudieron cargar los beneficios.</p>
          ) : (
            <div className="rc29-grid">
              {(items ?? []).map((b) => (
                <Offer key={b.revision} item={b} rid={rid} black={black} />
              ))}
            </div>
          )}
          {(!!offset || items?.length === 12) && (
            <div className="rm-split">
              {!!offset && (
                <button type="button" onClick={() => page(offset - 12)}>
                  Anteriores
                </button>
              )}
              {items?.length === 12 && (
                <button type="button" onClick={() => page(offset + 12)}>
                  Siguientes
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
