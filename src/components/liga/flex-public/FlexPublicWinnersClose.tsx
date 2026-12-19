import React, { useEffect, useId, useRef, useState } from "react";
import { RIVIERA_ISOTIPO_SRC } from "../../jugadores/JugadorPhotoFallback";
import { isPhotographicSplitVsFoto } from "../jornada-public/ligaJornadaMatchNames";
import { playerInitials } from "./flexPublicUi";
import "./flex-public-winners-close.css";

export type FlexWinnersPodiumPlayer = {
  jugadorId: string;
  posicion: number;
  nombre: string;
  puntos: number;
  fotoUrl: string | null;
  partidos: number | null;
  ganados: number | null;
  perdidos: number | null;
  diferencia: number | null;
  rating: number | null;
};

export type FlexPublicWinnersCloseProps = {
  leagueName: string;
  jornadaNumero: number;
  fecha: string | null;
  club: string | null;
  categoria: string | null;
  podium: readonly FlexWinnersPodiumPlayer[];
  totalPlayers: number | null;
  scoredMatches: number | null;
  completedRounds: number | null;
  logo?: React.ReactNode;
};

type PodiumTier = "gold" | "silver" | "bronze";

function tierForPosition(posicion: number): PodiumTier {
  if (posicion === 1) return "gold";
  if (posicion === 2) return "silver";
  return "bronze";
}

function roleLabelForPosition(posicion: number): string {
  if (posicion === 1) return "Primer lugar";
  if (posicion === 2) return "Segundo lugar";
  if (posicion === 3) return "Tercer lugar";
  return "Podio";
}

function formatSignedDiff(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function buildPlayerStatsLine(player: FlexWinnersPodiumPlayer): string | null {
  const parts: string[] = [];
  if (player.partidos != null && player.partidos > 0) {
    parts.push(`${player.partidos} PJ`);
  }
  if (player.ganados != null && player.perdidos != null) {
    parts.push(`${player.ganados}G–${player.perdidos}P`);
  }
  if (player.diferencia != null) {
    parts.push(`Dif. ${formatSignedDiff(player.diferencia)}`);
  }
  if (player.rating != null && Number.isFinite(player.rating)) {
    parts.push(`Nivel ${player.rating.toFixed(2)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function renderCongratulationsMessage(
  podium: readonly FlexWinnersPodiumPlayer[],
  jornadaNumero: number
): React.ReactNode {
  const p1 = podium[0];
  if (!p1) return null;

  if (podium.length === 1) {
    return (
      <>
        Reconocimiento especial a <strong>{p1.nombre}</strong> por liderar la
        Jornada {jornadaNumero} con <strong>{p1.puntos} pts</strong>.
      </>
    );
  }

  const p2 = podium[1]!;
  if (podium.length === 2) {
    if (p1.puntos > p2.puntos) {
      return (
        <>
          Reconocimiento especial a <strong>{p1.nombre}</strong> por conquistar
          el primer lugar de la Jornada {jornadaNumero} con{" "}
          <strong>{p1.puntos} pts</strong>, escoltado por{" "}
          <strong>{p2.nombre}</strong> (<strong>{p2.puntos} pts</strong>).
        </>
      );
    }
    return (
      <>
        Reconocimiento especial a <strong>{p1.nombre}</strong> y{" "}
        <strong>{p2.nombre}</strong> por igualar en la cima de la Jornada{" "}
        {jornadaNumero} con <strong>{p1.puntos} pts</strong>, definidos por
        criterio de desempate oficial.
      </>
    );
  }

  const p3 = podium[2]!;
  if (p1.puntos === p2.puntos && p2.puntos === p3.puntos) {
    return (
      <>
        Reconocimiento especial a <strong>{p1.nombre}</strong>,{" "}
        <strong>{p2.nombre}</strong> y <strong>{p3.nombre}</strong> por
        igualar en la cima de la Jornada {jornadaNumero} con{" "}
        <strong>{p1.puntos} pts</strong>; el podio se definió por criterio de
        desempate oficial.
      </>
    );
  }

  if (p1.puntos === p2.puntos) {
    return (
      <>
        Reconocimiento especial a <strong>{p1.nombre}</strong> por conquistar el
        primer lugar de la Jornada {jornadaNumero} con{" "}
        <strong>{p1.puntos} pts</strong> tras igualar en puntos con{" "}
        <strong>{p2.nombre}</strong> (<strong>{p2.puntos} pts</strong>) por
        criterio de desempate oficial, junto a <strong>{p3.nombre}</strong> (
        <strong>{p3.puntos} pts</strong>).
      </>
    );
  }

  if (p2.puntos === p3.puntos) {
    return (
      <>
        Reconocimiento especial a <strong>{p1.nombre}</strong> por conquistar el
        primer lugar de la Jornada {jornadaNumero} con{" "}
        <strong>{p1.puntos} pts</strong>, seguido por{" "}
        <strong>{p2.nombre}</strong> y <strong>{p3.nombre}</strong> empatados
        con <strong>{p2.puntos} pts</strong> según criterio de desempate
        oficial.
      </>
    );
  }

  return (
    <>
      Reconocimiento especial a <strong>{p1.nombre}</strong> por conquistar el
      primer lugar de la Jornada {jornadaNumero} con{" "}
      <strong>{p1.puntos} pts</strong>, escoltado por{" "}
      <strong>{p2.nombre}</strong> (<strong>{p2.puntos} pts</strong>) y{" "}
      <strong>{p3.nombre}</strong> (<strong>{p3.puntos} pts</strong>).
    </>
  );
}

const WinnerPortraitMedia: React.FC<{
  name: string;
  fotoUrl: string | null;
  tier: PodiumTier;
}> = ({ name, fotoUrl, tier }) => {
  const candidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl!.trim() : null;
  const [imgError, setImgError] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [candidate]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !candidate) return;
    if (img.complete && img.naturalWidth === 0) {
      setImgError(true);
    }
  }, [candidate]);

  const showPhoto = Boolean(candidate) && !imgError;

  return (
    <div className="flex-pub-jornada-close__media">
      {showPhoto ? (
        <img
          ref={imgRef}
          className="flex-pub-jornada-close__photo"
          src={candidate!}
          alt={`Retrato de ${name}`}
          decoding="async"
          onError={() => setImgError(true)}
        />
      ) : (
        <div
          className={`flex-pub-jornada-close__club-card flex-pub-jornada-close__club-card--${tier}`}
          data-testid="flex-winners-club-card"
        >
          <span
            className="flex-pub-jornada-close__club-tint"
            aria-hidden
          />
          <img
            className="flex-pub-jornada-close__club-mark"
            data-testid="flex-winners-club-mark"
            src={RIVIERA_ISOTIPO_SRC}
            alt=""
            draggable={false}
            decoding="async"
          />
          <span
            className="flex-pub-jornada-close__club-initials"
            aria-hidden
          >
            {playerInitials(name)}
          </span>
        </div>
      )}
    </div>
  );
};

export const FlexPublicWinnersClose: React.FC<FlexPublicWinnersCloseProps> = ({
  leagueName,
  jornadaNumero,
  fecha,
  club,
  categoria,
  podium,
  totalPlayers,
  scoredMatches,
  completedRounds,
  logo,
}) => {
  const headingId = useId();
  if (podium.length === 0) return null;

  const cleanMeta = [fecha, club, categoria]
    .map((item) => item?.trim())
    .filter((item): item is string => Boolean(item));

  const metrics: { label: string; value: string }[] = [];
  if (podium.length >= 2) {
    const diff = podium[0]!.puntos - podium[1]!.puntos;
    metrics.push({
      label: "Ventaja líder",
      value: diff > 0 ? `+${diff} pts` : "Empate",
    });
  }
  if (totalPlayers != null && totalPlayers > 0) {
    metrics.push({ label: "Jugadores", value: String(totalPlayers) });
  }
  if (scoredMatches != null && scoredMatches > 0) {
    metrics.push({ label: "Partidos", value: String(scoredMatches) });
  }
  if (completedRounds != null && completedRounds > 0) {
    metrics.push({ label: "Rondas", value: String(completedRounds) });
  }

  const countVariant =
    podium.length === 1 ? "single" : podium.length === 2 ? "pair" : "trio";

  return (
    <section
      className="flex-pub-jornada-close"
      aria-labelledby={headingId}
    >
      <div className="flex-pub-jornada-close__stage">
        <header className="flex-pub-jornada-close__header">
          <div className="flex-pub-jornada-close__crest">
            {logo ?? (
              <img
                className="flex-pub-jornada-close__crest-img"
                src={RIVIERA_ISOTIPO_SRC}
                alt="Riviera Open"
                decoding="async"
              />
            )}
          </div>

          <p className="flex-pub-jornada-close__eyebrow">
            <span className="flex-pub-jornada-close__eyebrow-dot" aria-hidden />
            <span className="flex-pub-jornada-close__league">{leagueName}</span>
            <span className="flex-pub-jornada-close__eyebrow-sep" aria-hidden>
              ·
            </span>
            <span className="flex-pub-jornada-close__jornada">
              Jornada {String(jornadaNumero).padStart(2, "0")} · Finalizada
            </span>
          </p>

          <h2 id={headingId} className="flex-pub-jornada-close__headline">
            ¡Felicidades!
          </h2>

          <p className="flex-pub-jornada-close__places">
            <span className="flex-pub-jornada-close__places-prefix">
              Cuadro de ganadores ·{" "}
            </span>
            Los 3 primeros lugares
          </p>

          <p className="flex-pub-jornada-close__lead">
            La constancia marca la diferencia.
            {cleanMeta.length > 0 ? (
              <span className="flex-pub-jornada-close__meta-line">
                {cleanMeta.join(" · ")}
              </span>
            ) : null}
          </p>
        </header>

        <ol
          className={`flex-pub-jornada-close__podium flex-pub-jornada-close__podium--${countVariant}`}
          aria-label="Podio de ganadores"
        >
          {podium.map((player, index) => {
            const tier = tierForPosition(player.posicion);
            const visualSlot = index + 1;
            const roleLabel = roleLabelForPosition(player.posicion);
            const statsLine = buildPlayerStatsLine(player);

            return (
              <li
                key={player.jugadorId}
                className={`flex-pub-jornada-close__card flex-pub-jornada-close__card--${tier} flex-pub-jornada-close__card--slot-${visualSlot}`}
              >
                <div className="flex-pub-jornada-close__card-top">
                  <span className="flex-pub-jornada-close__place">
                    #{player.posicion} · {roleLabel}
                  </span>
                  <span className="flex-pub-jornada-close__pts">
                    {player.puntos} PTS
                  </span>
                </div>

                <WinnerPortraitMedia
                  name={player.nombre}
                  fotoUrl={player.fotoUrl}
                  tier={tier}
                />

                <div className="flex-pub-jornada-close__card-foot">
                  <p className="flex-pub-jornada-close__name">{player.nombre}</p>
                  {statsLine ? (
                    <p className="flex-pub-jornada-close__stats">{statsLine}</p>
                  ) : null}
                </div>

                <span
                  className="flex-pub-jornada-close__pedestal"
                  aria-hidden
                />
              </li>
            );
          })}
        </ol>

        <aside
          className={`flex-pub-jornada-close__summary${
            metrics.length === 0 ? " is-message-only" : ""
          }`}
          aria-label="Resumen de la jornada"
        >
          <div className="flex-pub-jornada-close__summary-copy">
            <p className="flex-pub-jornada-close__summary-eyebrow">
              Resumen de la jornada
            </p>
            <p className="flex-pub-jornada-close__summary-text">
              {renderCongratulationsMessage(podium, jornadaNumero)}
            </p>
          </div>

          {metrics.length > 0 ? (
            <dl className="flex-pub-jornada-close__metrics">
              {metrics.map((metric) => (
                <div
                  key={metric.label}
                  className="flex-pub-jornada-close__metric"
                >
                  <dt>{metric.label}</dt>
                  <dd>{metric.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </aside>

        <footer className="flex-pub-jornada-close__footer">
          <p className="flex-pub-jornada-close__keep">
            Sigue compitiendo. Sigue evolucionando.
          </p>
          <p className="flex-pub-jornada-close__story">Crea tu historia.</p>
          <p className="flex-pub-jornada-close__sign">Vive Riviera Open</p>
        </footer>
      </div>
    </section>
  );
};
