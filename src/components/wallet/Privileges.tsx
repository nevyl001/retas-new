import React, { useEffect, useState, useRef } from "react";
import { request } from "./client";
import { BlackPayment } from "./BlackPayment";
import type { View } from "./Membership";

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
        {new Date(b.ends).toLocaleString("es-MX")} ·{" "}
        {b.available ?? "Sin límite"} disponibles · {b.per_player} por persona
      </small>
      <details
        className="rc29-details rc29-details--inline"
        onToggle={(e) => {
          if (e.currentTarget.open) void call("click").catch(() => {});
        }}
      >
        <summary>Consultar condiciones</summary>
        <p>{b.terms}</p>
      </details>
      {black &&
        (ticket ? (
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
        ))}
      {error && <small role="alert">{error}</small>}
    </article>
  );
}

export function Privileges({ view }: { view: View }) {
  const rid = view.card.rid;
  const black = view.state.plan === "BLACK";
  const price = view.state.price ?? 99;
  const blackLimit = view.state.limits.BLACK;
  const essentialLimit = view.state.limits.ID;
  const minute = Math.floor(Date.parse(view.state.asOf || "") / 300000);
  const [offset, page] = useState(0);
  const [items, set] = useState<Item[]>();
  const [error, fail] = useState(false);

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

  const blackBenefits = [
    {
      index: "01",
      title: `${blackLimit} check-ins mensuales`,
      desc: "El triple de visitas al mes en todos los clubes de la red Riviera.",
    },
    {
      index: "02",
      title: "Descuentos en retas y torneos",
      desc: "Tarifas preferenciales en retas, ligas, americanos y torneos seleccionados.",
    },
    {
      index: "03",
      title: "Beneficios con patrocinadores",
      desc: "Promociones exclusivas, cortesías y alianzas de Riviera Card Privileges.",
    },
    {
      index: "04",
      title: "Acceso prioritario a eventos",
      desc: "Preventa y lugares reservados en convocatorias y experiencias del club.",
    },
    {
      index: "05",
      title: "Rankings y estadísticas completas",
      desc: "Historial multiclub, evolución de nivel, rachas y desempeño avanzado.",
    },
    {
      index: "06",
      title: "Apple Wallet y Google Wallet",
      desc: "Disponibles en tu celular cuando los emisores oficiales estén activos.",
    },
  ];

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
              <span className="rm-cap">
                {black ? "Tu membresía activa" : "Riviera Card Privileges"}
              </span>
              <strong>RIVIERA BLACK · ${price} MXN / mes</strong>
            </span>
          </span>
          <span className="rm-tier-pill">{blackLimit} visitas</span>
        </div>

        <div className="rc29-black-showcase__hero">
          <h3>Pertenecer tiene sus privilegios</h3>
          <div className="rc29-black-showcase__price">
            <b>${price}</b>
            <span>MXN / mes</span>
          </div>
        </div>

        <div className="rc29-benefit-grid">
          {blackBenefits.map((benefit) => (
            <div key={benefit.index} className="rc29-benefit-item">
              <span className="rc29-benefit-item__num" aria-hidden="true">
                {benefit.index}
              </span>
              <div className="rc29-benefit-item__body">
                <strong>{benefit.title}</strong>
                <small>{benefit.desc}</small>
              </div>
            </div>
          ))}
        </div>

        <div className="rc29-black-showcase__cta">
          <BlackPayment
            view={view}
            renew={black || !!view.state.paidEnd}
            compact
          />
          <p className="rc29-wa-note">
            Activación y gestión directa por WhatsApp con el club.
          </p>
        </div>

        <details className="rc29-details rc29-details--inline">
          <summary>Comparar ESSENTIAL vs BLACK</summary>
          <div className="rc29-compare-table">
            <div className="rc29-compare-row rc29-compare-row--head">
              <span>Beneficio</span>
              <span>ESSENTIAL</span>
              <span>BLACK</span>
            </div>
            {[
              ["Check-ins / mes", String(essentialLimit), String(blackLimit)],
              ["Descuentos en retas y torneos", "—", "Incluido"],
              ["Beneficios con patrocinadores", "—", "Incluido"],
              ["Acceso prioritario a eventos", "—", "Incluido"],
              ["Estadísticas y rankings multiclub", "Básico", "Completo"],
              [
                "Apple / Google Wallet",
                "—",
                "Al habilitarse",
              ],
            ].map(([label, ess, blk]) => (
              <div key={label} className="rc29-compare-row">
                <span>{label}</span>
                <span className="rc29-compare-val">{ess}</span>
                <span className="rc29-compare-val rc29-compare-val--black">
                  {blk}
                </span>
              </div>
            ))}
          </div>
        </details>
      </section>

      <section className="rm-box rc29-priv-catalog">
        <span className="rm-cap">Experiencias y alianzas</span>
        {error ? (
          <p role="alert">No se pudieron cargar los beneficios.</p>
        ) : !items ? (
          <small className="rc29-muted">Consultando beneficios…</small>
        ) : !items.length ? (
          <p className="rc29-priv-empty">
            {offset
              ? "Fin del catálogo."
              : "Estamos preparando nuevas experiencias para ti"}
          </p>
        ) : (
          <div className="rc29-grid">
            {items.map((b) => (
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
    </div>
  );
}
