import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { WalletCard } from "./WalletPreview";
import { GeoCheckin } from "./GeoCheckin";
import { ActivityPanel } from "./Network";
import { BlackPayment } from "./BlackPayment";
import { CardDownload } from "./CardDownload";
import {Privileges} from "./Privileges";
import "./membership.css";

export type Entitlement = {
  selected: boolean;
  price?:number;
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
  card: WalletCard & { deadline: number;matches?:number;registration?:{name:string;position:number|null}|null;streak?:number;duos?:Array<{kind:string;name:string;wins:number;games:number}> };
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
  view,
  run,
  busy,
}: {
  view: View;
  run: (action: string) => void;
  busy: boolean;
}) {
  const { state: s, card: c } = view;

  const [now, tick] = useState(Date.now);
  const [photoBroken, setPhotoBroken] = useState(false);
  useEffect(() => {
    setPhotoBroken(false);
  }, [c.photo, c.rid]);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const expiry=s.gift && !s.giftEnd ? null : [s.giftEnd,s.paidEnd].filter((x):x is string=>!!x).sort((a,b)=>Date.parse(b)-Date.parse(a))[0];
  const black = s.plan==="BLACK" && (!expiry || Date.parse(expiry)>now);
  const left = Math.min(90, Math.max(0, Math.ceil((c.deadline - now) / 1000)));
  const home=c.registration;
  if(!s.selected)return <div className="rm"><p>{s.pending}</p><button disabled={busy} onClick={()=>run("select")}>Obtener mi Essential</button><BlackPayment view={view}/></div>;
  if(s.plan==="BLACK"&&!black)return <button onClick={()=>run("view")}>Actualizar mi membresía</button>
  return (
    <div className="rm rc29">
      {black && <p role="status">Tu membresía BLACK {expiry?"vence el "+date(expiry):"está vigente sin vencimiento"}.</p>}
      <div className="rc29-grid">
      <section className="rc29-card">
      <article
        aria-label={"Credencial Riviera " + s.plan}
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
            {black && [c.category, c.branch, c.level].filter(Boolean).join(" · ")}
            <small>✓ Identidad verificada</small>
          </div>
        </div>
        <div className="rm-stats">
          <div>{home?.name || "Club de registro por confirmar"}<b>{home?.position?"#"+home.position:"Sin ranking"}</b></div>
          <div>Partidos disputados<b>{(black?(c.stats?.matches??c.matches):c.matches)??"Sin datos"}</b></div>
          {black && <><div>Ranking nacional<b>{c.ranking || "Sin ranking"}</b></div><div>Puntos nacionales<b>{c.points??"—"}</b></div></>}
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
        <strong>
          {s.remaining} de {s.quota} check-ins disponibles
        </strong>
        {!black && <small>GRATIS · Tu identidad. Tu comunidad. Tu Riviera ID.</small>}
      </article>
      <div className="rm-save-actions">
        <CardDownload key={c.rid + "-" + s.plan} view={view} />
        <a href={"/mi-riviera-card/" + c.rid}>Ver mi Riviera Card</a>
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
      </section>
      <section className={"rm-box rc29-offer "+(black?"":"rm-black")}>
        <span className="rm-cap">Riviera BLACK · ${s.price} MXN mensuales</span>
        <h3>Tu identidad deportiva, elevada</h3>
        <p>Descubre una nueva forma de vivir el pádel. Una membresía que conecta tu rendimiento deportivo con experiencias y beneficios exclusivos.</p>
        <strong>{black?"BLACK MEMBER":"Eleva tu juego"}</strong>
        <ul><li>Credencial premium con fotografía</li><li>30 check-ins mensuales en Riviera Network</li><li>Todos tus rankings y estadísticas avanzadas</li><li>Riviera Card Privileges</li><li>Promociones con patrocinadores y descuentos en torneos y retas seleccionados</li><li>Acceso anticipado y experiencias exclusivas según disponibilidad</li></ul>
        <BlackPayment view={view} renew={black || !!s.paidEnd}/>
        <small>Atención personalizada por WhatsApp. Renovación manual.</small>
      </section>
      </div>
      <details className="rm-box"><summary>Comparar membresías</summary>
      <h3>Tu identidad deportiva</h3><p>Forma parte de Riviera Open y lleva contigo tu identidad deportiva.</p>
      <div className="rc29-compare"><strong>ESSENTIAL · GRATIS</strong><strong>BLACK · ${s.price} MXN / mes</strong>
      {["Riviera ID y tarjeta digital","Geo Check-in y QR","Ranking de registro","Partidos y estadísticas básicas","Check-ins mensuales","Historial de visitas","Foto del jugador","Ranking nacional y multiclub","Análisis y evolución deportiva","Riviera Card Privileges","Descuentos con patrocinadores","Torneos y retas seleccionados","Acceso anticipado y experiencias"].map((text,i)=><React.Fragment key={text}><span>{text} · {i===4?10:i===5?"Básico":i<4?"Sí":"No"}</span><span>{text} · {i===4?30:i===5?"Detallado":"Sí"}</span></React.Fragment>)}</div>
      </details>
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
      <Privileges key={c.rid+s.plan} view={view}/>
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
      {black && <> <h3>Trayectoria deportiva</h3>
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
          <p>Racha deportiva · {c.streak??"Información insuficiente"}</p>
          {["Compañeros","Rivalidades"].map(kind=><details key={kind}><summary>{kind}</summary>
            {c.duos?.some(x=>x.kind===kind)? c.duos.filter(x=>x.kind===kind).map((x,i)=><p key={i}>{x.name} · {x.games} partidos · {x.wins} victorias</p>):"Información insuficiente"}
          </details>)}
        </>}
      <ActivityPanel key={"activity-" + c.rid} scope="player" rid={c.rid} />
      <a href={c.url}>Ver ficha pública</a>
    </div>
  );
}
