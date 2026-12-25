import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

import type { Provider } from "./client";

export type WalletCard = {
  visits?: number;
  pointsUpdated?: string;
  confidence?: number;
  formats?: {
    events: number;
    retas: number;
    leagues: number;
    americans: number;
    tournaments: number;
    titles: number;
  };
  points?: number | null;
  country?: string | null;
  clubs?: Array<{
    name: string;
    visits?: number;
    events?: number;
    category?: string;
    position: number | null;
    points: number | null;
  }>;
  stats?: {
    losses?: number;
    matches: number;
    wins: number;
    rate: number | null;
  } | null;
  name: string;
  rid: string;
  category: string;
  ranking: string | null;
  level: string | null;
  branch: string | null;
  courtPosition?: string | null;
  rating?: number | null;
  age?: number | null;
  photo: string | null;
  color: string;
  qr: string;
  url: string;
};

const logo = "/riviera-open-isotipo-white.png";

function field(label: string, value: string | null) {
  return (
    value && (
      <div className="rid-wallet__field">
        <span>{label}</span>
        {value}
      </div>
    )
  );
}

export default function WalletPreview({
  card,
  initial,
  googlePortrait = true,
}: {
  googlePortrait?: boolean;
  card: WalletCard;
  initial: Provider;
}) {
  const [provider, setProvider] = useState(initial);
  const [photoBroken, setPhotoBroken] = useState(false);
  useEffect(() => {
    setPhotoBroken(false);
  }, [card.photo, card.rid]);
  const apple = provider === "apple";
  const portrait =
    (apple || googlePortrait) && card.photo && !photoBroken
      ? card.photo
      : null;
  const photo = (
    <img
      className={
        "rid-wallet__portrait" +
        (portrait ? " rid-wallet__portrait--photo" : "")
      }
      alt={portrait ? "Foto del titular" : "Isotipo institucional"}
      src={portrait || logo}
      onError={() => {
        if (portrait) setPhotoBroken(true);
      }}
    />
  );
  const clubs = card.clubs || [];
  const stats = card.stats;
  const rank = card.ranking || "Sin clasificación nacional";
  const points = card.points != null ? " · " + card.points + " pts" : "";
  return (
    <div className="rid-wallet__preview">
      <div
        className="rid-wallet__switch"
        role="group"
        aria-label="Vista previa"
      >
        <button
          type="button"
          onClick={() => setProvider("apple")}
          aria-pressed={apple}
        >
          Apple Wallet
        </button>
        <button
          type="button"
          onClick={() => setProvider("google")}
          aria-pressed={!apple}
        >
          Google Wallet
        </button>
      </div>
      <article
        aria-label={
          "Vista previa de " + (apple ? "Apple Wallet" : "Google Wallet")
        }
        className={"rid-wallet__card rid-wallet__card--" + provider}
        style={{ backgroundColor: card.color }}
      >
        <div className="rid-wallet__brand">
          <img src={logo} alt="" width="36" height="36" />
          <strong>RIVIERA ID</strong>
          {apple && field("Visitas", String(card.visits ?? 0))}
        </div>
        <div className="rid-wallet__identity">
          <div>
            <span>{apple ? "OFFICIAL PLAYER CREDENTIAL" : card.rid}</span>
            <h3>{card.name}</h3>
          </div>
          {apple && photo}
        </div>
        {!apple && (
          <div className="rid-wallet__row rid-wallet__global">
            {field("Ranking Global Riviera Open", rank + points + " · México")}
            {photo}
          </div>
        )}
        <div className="rid-wallet__row">
          {apple && field("Riviera ID", card.rid)}
          {field("Categoría", card.category)}
          {!apple && field("Nivel", card.level)}
        </div>
        <div className="rid-wallet__row">
          {apple ? (
            <>
              {field("Nivel", card.level)}
              {field("Global MX", rank)}
            </>
          ) : (
            <>
              {stats &&
                field(
                  "Rendimiento",
                  stats.matches +
                    " partidos · " +
                    stats.wins +
                    " victorias" +
                    (stats.rate != null ? " · " + stats.rate + " %" : ""),
                )}
              {field("Visitas", String(card.visits ?? 0))}
            </>
          )}
        </div>
        <QRCodeSVG
          value={card.qr}
          size={172}
          level="M"
          marginSize={4}
          title="Código de verificación de Riviera ID"
        />
      </article>
      <div className="rid-wallet__details">
        <span>
          Identidad verificada ·{" "}
          {[card.branch, card.country].filter(Boolean).join(" · ")}
        </span>
        <a href={card.url}>Ver perfil oficial</a>
      </div>
      <details>
        <summary>Mi trayectoria por club</summary>
        {apple && (
          <p>
            Ranking Global Riviera Open · México · {rank}
            {points}
          </p>
        )}
        <p>ONE ID. ONE COMMUNITY.</p>
        <p>
          {clubs.filter((c) => c.events).length} clubes con actividad deportiva
        </p>
        {card.pointsUpdated && (
          <p>
            Puntos nacionales actualizados el{" "}
            {new Date(card.pointsUpdated).toLocaleDateString("es-MX")}
          </p>
        )}
        {stats && (
          <p>
            {stats.matches} partidos · {stats.wins} victorias · {stats.losses}{" "}
            derrotas {stats.rate != null ? "· " + stats.rate + " %" : ""}
          </p>
        )}
        {card.confidence != null && (
          <p>Fiabilidad del nivel · {card.confidence}</p>
        )}
        {card.formats && (
          <p>
            {card.formats.events} participaciones · {card.formats.retas} retas ·{" "}
            {card.formats.americans} americanos · {card.formats.leagues} ligas ·{" "}
            {card.formats.tournaments} torneos · {card.formats.titles} títulos
            de torneo
          </p>
        )}
        {clubs.length === 0 && <p>Sin participaciones registradas</p>}
        {clubs.map((club, index) => (
          <p key={index}>
            {club.name} · {club.category?.replace(/_/g, " ")} ·{" "}
            {club.events || 0} participaciones · {club.visits || 0} visitas ·{" "}
            {club.position ? "#" + club.position : "Sin clasificación"}
            {club.points != null ? " · " + club.points + " pts" : ""}
          </p>
        ))}
        <strong>Cada partido cuenta.</strong>
        <p>
          Mientras más juegues en Riviera Open, más oportunidades tendrás de
          acceder a premios y beneficios exclusivos.
        </p>
      </details>
      <small>
        Vista previa. El tamaño y la posición de la foto dependen del
        dispositivo.
      </small>
    </div>
  );
}
