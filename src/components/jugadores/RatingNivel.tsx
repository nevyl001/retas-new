import React, { useMemo, useState } from "react";
import type { RatingHistorialEntry } from "../../lib/rivieraJugadores/types";
import { TablerIcon } from "../ui/TablerIcon";
import "./RatingNivel.css";

const MODO_JUEGO_LABELS: Record<string, string> = {
  reta_rr: "Round Robin",
  americano: "Americano",
  equipos: "Reta Equipos",
  duelo_2v2: "Duelo 2 vs 2",
  torneo: "Torneo",
  liga: "Liga",
  flex_league: "Flex League",
};

function modoJuegoLabel(modo: string): string {
  return MODO_JUEGO_LABELS[modo] ?? modo.replace(/_/g, " ");
}

/** Indica qué tan confiable es el nivel, no si el jugador es bueno o malo. */
function fiabilidadBadge(
  fiabilidad: number,
  partidosJugados: number
): { label: string; tone: "inicial" | "fiable" | "media" | "calibrando" } | null {
  if (partidosJugados === 0) {
    return { label: "INICIAL", tone: "inicial" };
  }
  if (fiabilidad >= 0.7) return { label: "FIABLE", tone: "fiable" };
  if (fiabilidad >= 0.4) return { label: "MEDIA", tone: "media" };
  return { label: "CALIBRANDO", tone: "calibrando" };
}

function formatFechaCorta(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("es-MX", {
      day: "numeric",
      month: "short",
    });
  } catch {
    return iso;
  }
}

export function formatRatingVariation(item: RatingHistorialEntry): {
  tone: "up" | "down" | "neutral";
  deltaText: string;
  transitionText: string;
} {
  const hasBefore =
    typeof item.rating_antes === "number" && Number.isFinite(item.rating_antes);
  const hasAfter =
    typeof item.rating_despues === "number" && Number.isFinite(item.rating_despues);
  const rawDelta =
    typeof item.delta === "number" && Number.isFinite(item.delta)
      ? item.delta
      : hasBefore && hasAfter
        ? item.rating_despues - item.rating_antes
        : 0;
  const rounded = Math.round(rawDelta * 100) / 100;
  const transitionText =
    hasBefore && hasAfter
      ? `${item.rating_antes.toFixed(2)} → ${item.rating_despues.toFixed(2)}`
      : hasAfter
        ? item.rating_despues.toFixed(2)
        : "—";

  if (Math.abs(rounded) < 0.005) {
    return {
      tone: "neutral",
      deltaText: "Sin cambio",
      transitionText,
    };
  }

  if (rounded > 0) {
    return {
      tone: "up",
      deltaText: `+${rounded.toFixed(2)}`,
      transitionText,
    };
  }

  return {
    tone: "down",
    deltaText: `−${Math.abs(rounded).toFixed(2)}`,
    transitionText,
  };
}

interface RatingNivelProps {
  rating: number;
  fiabilidad: number;
  partidosJugados: number;
  historial?: RatingHistorialEntry[];
  /** standalone = fuera de la card del jugador */
  layout?: "embedded" | "standalone";
  density?: "default" | "compact";
}

export const RatingNivel: React.FC<RatingNivelProps> = ({
  rating,
  fiabilidad,
  partidosJugados,
  historial = [],
  layout = "embedded",
  density = "default",
}) => {
  const [evolutionOpen, setEvolutionOpen] = useState(false);
  const badge = fiabilidadBadge(fiabilidad, partidosJugados);
  const ratingLabel = rating.toFixed(2);
  const fiabPct = Math.round(fiabilidad * 100);

  const evolutionPoints = useMemo(() => {
    if (historial.length === 0) return [];
    return [...historial].reverse().map((h) => h.rating_despues);
  }, [historial]);

  const evolutionSvg = useMemo(() => {
    if (evolutionPoints.length < 2) return null;
    const w = 560;
    const h = density === "compact" ? 72 : 96;
    const padX = 8;
    const padY = 10;
    const min = Math.min(...evolutionPoints) - 0.05;
    const max = Math.max(...evolutionPoints) + 0.05;
    const span = max - min || 0.1;
    const coords = evolutionPoints.map((val, i) => {
      const x = padX + (i / (evolutionPoints.length - 1)) * (w - padX * 2);
      const y = h - padY - ((val - min) / span) * (h - padY * 2);
      return `${x},${y}`;
    });
    return { w, h, polyline: coords.join(" "), minLabel: min.toFixed(2), maxLabel: max.toFixed(2) };
  }, [evolutionPoints, density]);

  const isCompactStandalone =
    layout === "standalone" && density === "compact";

  if (isCompactStandalone) {
    const visibleMoves = historial.slice(0, 8);
    return (
      <section
        className="rjp-level"
        aria-label="Nivel de juego"
      >
        <div className="rjp-level__bar">
          <div className="rjp-level__main">
            <span className="rjp-level__eyebrow">Nivel de juego</span>
            <div className="rjp-level__headline">
              <span className="rjp-level__value">{ratingLabel}</span>
              {badge ? (
                <span
                  className={`rjp-rating-nivel__badge rjp-rating-nivel__badge--${badge.tone}`}
                >
                  {badge.label} · {fiabPct}%
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            className="rjp-level__toggle"
            aria-expanded={evolutionOpen}
            aria-controls="rjp-level-evolution-panel"
            onClick={() => setEvolutionOpen((open) => !open)}
          >
            <span>{evolutionOpen ? "Ocultar evolución" : "Ver evolución"}</span>
            <TablerIcon
              name={evolutionOpen ? "chevron-up" : "chevron-down"}
              size={16}
            />
          </button>
        </div>

        {evolutionOpen ? (
          <div
            id="rjp-level-evolution-panel"
            className="rjp-level__panel"
          >
            <p className="rjp-level__meta">
              {partidosJugados === 0
                ? "Nivel base 3.00 · aún sin partidos considerados para el nivel"
                : `${partidosJugados} ${
                    partidosJugados === 1
                      ? "partido considerado"
                      : "partidos considerados"
                  } en el nivel · fiabilidad por volumen de partidos (máxima desde 20)`}
            </p>

            {visibleMoves.length === 0 ? (
              <p className="rjp-level__empty">
                {partidosJugados === 0
                  ? "Aún no hay movimientos de nivel registrados."
                  : "No hay movimientos recientes disponibles para mostrar."}
              </p>
            ) : (
              <ul className="rjp-level__moves">
                {visibleMoves.map((item) => {
                  const v = formatRatingVariation(item);
                  return (
                    <li key={item.id} className="rjp-level__move">
                      <span className="rjp-level__move-date">
                        {formatFechaCorta(item.fecha)}
                      </span>
                      <span className="rjp-level__move-mode">
                        {modoJuegoLabel(item.modo_juego)}
                      </span>
                      <span className="rjp-level__move-change">
                        <span className="rjp-level__move-transition">
                          {v.transitionText}
                        </span>
                        <span
                          className={`rjp-level__move-delta rjp-level__move-delta--${v.tone}`}
                        >
                          {v.tone === "neutral"
                            ? v.deltaText
                            : `(${v.deltaText})`}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  const visibleHistorial = historial;

  const rootClass = [
    "rjp-rating-nivel",
    layout === "standalone" ? "rjp-rating-nivel--standalone" : "rjp-rating-nivel--embedded",
    density === "compact" ? "rjp-rating-nivel--compact" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={rootClass} aria-label="Nivel de juego">
      <div className="rjp-rating-nivel__head">
        <div>
          <p className="rjp-rating-nivel__eyebrow">Mi nivel</p>
          <p className="rjp-rating-nivel__value">{ratingLabel}</p>
        </div>
        {badge ? (
          <span
            className={`rjp-rating-nivel__badge rjp-rating-nivel__badge--${badge.tone}`}
          >
            {badge.label}
          </span>
        ) : null}
      </div>

      <div className="rjp-rating-nivel__fiab">
        <div className="rjp-rating-nivel__fiab-head">
          <span className="rjp-rating-nivel__fiab-label">Fiabilidad</span>
          <span className="rjp-rating-nivel__fiab-pct">{fiabPct}%</span>
        </div>
        <div
          className="rjp-rating-nivel__fiab-track"
          role="presentation"
          aria-hidden
        >
          <div
            className="rjp-rating-nivel__fiab-fill"
            style={{ width: `${fiabPct}%` }}
          />
        </div>
      </div>

      <p className="rjp-rating-nivel__meta">
        {partidosJugados === 0
          ? "Nivel base 3.00 · aún sin partidos de rating"
          : `${partidosJugados} partido${
              partidosJugados === 1 ? "" : "s"
            } registrado${partidosJugados === 1 ? "" : "s"}`}
      </p>

      {evolutionSvg ? (
        <div className="rjp-rating-nivel__chart" aria-hidden>
          <svg
            width="100%"
            height={evolutionSvg.h}
            viewBox={`0 0 ${evolutionSvg.w} ${evolutionSvg.h}`}
            preserveAspectRatio="none"
          >
            <polyline
              className="rjp-rating-nivel__line"
              fill="none"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={evolutionSvg.polyline}
            />
          </svg>
        </div>
      ) : partidosJugados === 0 ? (
        <p className="rjp-rating-nivel__empty">
          Juega tu primer partido competitivo para empezar a mover tu nivel
        </p>
      ) : (
        <p className="rjp-rating-nivel__empty">
          Aún no hay suficientes movimientos para graficar la evolución
        </p>
      )}

      {visibleHistorial.length > 0 ? (
        <div className="rjp-rating-nivel__moves-wrap">
          <p className="rjp-rating-nivel__moves-title">Últimos movimientos</p>
          <ul className="rjp-rating-nivel__moves">
            {visibleHistorial.map((item) => {
              const v = formatRatingVariation(item);
              return (
                <li key={item.id} className="rjp-rating-nivel__move">
                  <span
                    className={`rjp-rating-nivel__delta${
                      v.tone === "up"
                        ? " rjp-rating-nivel__delta--up"
                        : v.tone === "down"
                          ? " rjp-rating-nivel__delta--down"
                          : ""
                    }`}
                  >
                    {v.tone === "up" ? <span aria-hidden>▲ </span> : null}
                    {v.tone === "down" ? <span aria-hidden>▼ </span> : null}
                    {v.deltaText}
                  </span>
                  <span className="rjp-rating-nivel__modo">
                    {modoJuegoLabel(item.modo_juego)}
                  </span>
                  <span className="rjp-rating-nivel__after">
                    {item.rating_despues.toFixed(2)}
                  </span>
                  <span className="rjp-rating-nivel__date">
                    {formatFechaCorta(item.fecha)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
};
