import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment } from "./BlackPayment";
import { CardDownload } from "./CardDownload";
import "./membership.css";

export type Entitlement = {
  selected: boolean;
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
  card: WalletCard & { deadline: number };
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
      messages.push(
        "Tu Riviera Black está próxima a vencer. Renueva para conservar tus beneficios.",
      );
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
  view,
  run,
  busy,
}: {
  view: View;
  run: (action: string) => void;
  busy: boolean;
}) {
  const { state: s, card: c } = view;
  const [compare, setCompare] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const black = s.plan === "BLACK",
    left = Math.min(90, Math.max(0, Math.ceil((c.deadline - now) / 1000)));
  const action = s.paidEnd
    ? "Renovar BLACK — $49 MXN"
    : "Obtener mi Black Card";
  const order = () => {
    setCompare(false);
    run("order");
  };
  const decision = s.notices?.find((n) =>
    ["confirm", "reject", "order"].includes(n.op),
  )?.op;
  const update =
    decision === "reject" && !s.pending && !black ? (
      <p role="status">
        Tu solicitud BLACK fue rechazada. Comprueba el pago con Riviera Open
        antes de iniciar otra solicitud.
      </p>
    ) : decision === "confirm" &&
      black &&
      s.paidEnd &&
      Date.parse(s.paidEnd) > Date.parse(s.asOf || new Date().toISOString()) ? (
      <p role="status">
        ¡Bienvenido a Riviera Black! Tu membresía ha sido activada. Ya puedes
        descargar tu Black Card.
      </p>
    ) : null;
  if (!s.selected && s.pending)
    return (
      <div className="rm">
        <BlackPayment view={view} />
        <button disabled={busy} onClick={() => run("select")}>
          Obtener mi Essential Card gratis
        </button>
        <small>Tu solicitud de BLACK seguirá pendiente.</small>
      </div>
    );
  if (!s.selected || (compare && !black && !s.pending))
    return (
      <div className="rm">
        {update}
        <h2>Elige tu membresía</h2>
        <p>Una identidad para toda tu trayectoria.</p>
        <section className="rm-box">
          <h3>RIVIERA ESSENTIAL</h3>
          <b>$0 MXN · Sin vencimiento</b>
          <p>
            Credencial digital oficial con foto, Riviera ID y QR personal.
            Rankings nacional y por club, estadísticas básicas y últimas cinco
            visitas.
          </p>
          <strong>{s.limits.ID} check-ins al mes en toda la red</strong>
          <button
            disabled={busy}
            onClick={() => {
              setCompare(false);
              if (!s.selected) run("select");
            }}
          >
            {s.selected
              ? "Volver a mi credencial"
              : "Obtener mi Essential Card gratis"}
          </button>
        </section>
        <section className="rm-box rm-black">
          <h3>RIVIERA BLACK</h3>
          <b>$49 MXN mensuales</b>
          <p>
            Todo lo de Essential, diseño premium, historial completo de visitas,
            evolución de nivel y estadísticas avanzadas por formato y beneficios
            exclusivos disponibles.
          </p>
          <strong>{s.limits.BLACK} check-ins al mes en toda la red</strong>
          <p>
            Renovación manual por Clip. Inicia al confirmar el pago o al vencer
            el periodo pagado actual.
          </p>
          <button disabled={busy || !s.payments} onClick={order}>
            {action}
          </button>
          {!s.payments && <small>Contratación aún no habilitada.</small>}
        </section>
      </div>
    );
  return (
    <div className="rm">
      {update}
      <BlackPayment view={view} />
      <article
        aria-label={"Credencial Riviera " + s.plan}
        className={"rm-pass rm-box " + (black ? "rm-black" : "")}
      >
        <div className="rm-head">
          <img alt="Riviera Open" src="/riviera-open-isotipo-white.png" />
          <div>
            <h3>RIVIERA {black ? "BLACK" : "ESSENTIAL"}</h3>
            <span className="rm-cap">
              OFFICIAL PLAYER {black ? "MEMBERSHIP" : "CREDENTIAL"}
            </span>
          </div>
        </div>
        <div className="rm-owner">
          {c.photo ? (
            <img src={c.photo} alt="Foto del titular" />
          ) : (
            <span>Sin foto oficial</span>
          )}
          <div>
            <strong>{c.name}</strong>
            <code>{c.rid}</code>
            {[c.category, c.branch, c.level].filter(Boolean).join(" · ")}
            <small>✓ Identidad verificada</small>
          </div>
        </div>
        <div className="rm-stats">
          <div>
            Ranking nacional<b>{c.ranking || "Sin clasificación"}</b>
          </div>
          <div>
            Puntos nacionales<b>{c.points ?? "—"}</b>
          </div>
        </div>
        {left > 0 ? (
          <>
            <QRCodeSVG
              title="QR temporal de check-in"
              value={c.qr}
              marginSize={4}
              size={210}
            />
            <small>QR personal · Vence en {left} s</small>
          </>
        ) : (
          <button onClick={() => run("view")}>Actualizar QR</button>
        )}
        {!c.photo && (
          <small>Se necesita foto oficial para confirmar visitas.</small>
        )}
        <strong>
          {s.remaining} de {s.quota} check-ins disponibles
        </strong>
      </article>
      <div className="rm-save-actions">
        <a href={"/mi-riviera-card/" + c.rid}>Ver mi Riviera Card</a>
        <CardDownload view={view} />
        <details className="rid-save">
          <summary>Guardar mi Riviera Card en el celular</summary>
          <p>Abre «Ver mi Riviera Card» en tu navegador.</p>
          <p>iPhone · Safari → Compartir → Agregar a inicio.</p>
          <p>Android · Chrome → Menú ⋮ → Agregar a la pantalla principal.</p>
          <small>
            El acceso directo abre tu tarjeta web actualizada. Cuando venza tu
            sesión, verifica tu correo de nuevo.
          </small>
        </details>
      </div>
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
          {s.remaining} disponibles · Reinicio el {date(s.reset + "T12:00:00Z")}
        </small>
      </section>
      <GeoCheckin
        key={c.rid}
        rid={c.rid}
        remaining={s.remaining}
        refresh={() => run("view")}
      />
      {s.notifications &&
        notices(s).map((m) => (
          <p key={m} role="status">
            {m}
          </p>
        ))}
      {s.paidEnd && <p>Periodo pagado hasta el {date(s.paidEnd)}</p>}
      {!s.pending &&
        !s.gift &&
        (black || s.paidEnd ? (
          <button disabled={busy || !s.payments} onClick={order}>
            {action}
          </button>
        ) : (
          <button onClick={() => setCompare(true)}>
            Descubre Riviera Black
          </button>
        ))}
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
      <h3>Trayectoria deportiva</h3>
      {c.stats ? (
        <div className="rm-stats">
          {Object.entries({
            Partidos: c.stats.matches,
            Victorias: c.stats.wins,
            Derrotas: c.stats.losses,
            Efectividad: c.stats.rate == null ? "—" : c.stats.rate + "%",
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
      {black && (
        <>
          <details>
            <summary>Evolución del nivel y formatos</summary>
            {c.formats && (
              <p>
                Retas {c.formats.retas} · Ligas {c.formats.leagues} · Americanos{" "}
                {c.formats.americans} · Torneos {c.formats.tournaments}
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
          <details>
            <summary>Beneficios BLACK</summary>
            {s.benefits?.length
              ? s.benefits.map((b, i) => (
                  <p key={i}>
                    <strong>{b.title}</strong> {b.description}
                  </p>
                ))
              : "Sin promociones vigentes."}
          </details>
        </>
      )}
      <ActivityPanel key={"activity-" + c.rid} scope="player" rid={c.rid} />
      <a href={c.url}>Ver ficha pública</a>
    </div>
  );
}
