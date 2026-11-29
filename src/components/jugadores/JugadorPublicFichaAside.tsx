import React from "react";
import type { HistorialItemView } from "../../lib/rivieraJugadores/historialDisplay";
import { formatHistorialFecha } from "../../lib/rivieraJugadores/historialDisplay";
import { TablerIcon } from "../ui/TablerIcon";

function formatFechaCorta(iso: string): string {
  const full = formatHistorialFecha(iso);
  return full.replace(/\s+\d{4}$/, "");
}

export interface JugadorPublicFichaAsideProps {
  /** Total oficial vigente de puntos de ranking (null si falta el dato). */
  puntosRanking?: number | null;
  /** Cargando puntaje oficial. */
  puntosLoading?: boolean;
  /** Ámbito oficial del puntaje (ej. "Ranking Riviera Open" o nombre del club). */
  puntosScopeLabel?: string;
  /** Participaciones deportivas verificadas (excluye ajustes manuales). */
  retas: number;
  /** Torneos jugados (subconjunto verificado de participaciones). */
  torneosExpress: number;
  victorias: number;
  partidosPerdidos: number;
  partidosEmpatados?: number;
  winRate: number | null;
  /** Indica si la fuente oficial de estadísticas ya cargó. */
  statsAvailable?: boolean;
  /** Desglose opcional por club cuando el jugador suma en varios clubes. */
  pointsBreakdownSlot?: React.ReactNode;
}

export const JugadorPublicFichaAside: React.FC<JugadorPublicFichaAsideProps> = ({
  puntosRanking = null,
  puntosLoading = false,
  puntosScopeLabel = "Ranking Riviera Open",
  retas,
  torneosExpress,
  victorias,
  partidosPerdidos,
  partidosEmpatados = 0,
  winRate,
  statsAvailable = true,
  pointsBreakdownSlot,
}) => {
  const decididos = victorias + partidosPerdidos;
  const totalPartidos = decididos + partidosEmpatados;
  const sinPartidos = statsAvailable && totalPartidos === 0;

  return (
    <section className="rjp-summary" aria-label="Resumen deportivo">
      {/* Móvil (< 960px): franja de 3 columnas iguales Ganados | Perdidos | Victorias */}
      <div className="rjp-summary__mobile-strip">
        {!statsAvailable ? (
          <p className="rjp-summary__mobile-empty">Sin datos</p>
        ) : sinPartidos ? (
          <p className="rjp-summary__mobile-empty">Sin partidos</p>
        ) : (
          <div className="rjp-summary__mobile-cols">
            <div className="rjp-summary__mobile-col">
              <span className="rjp-summary__stat-num">{victorias}</span>
              <span className="rjp-summary__stat-lbl">Ganados</span>
            </div>
            <div className="rjp-summary__mobile-col">
              <span className="rjp-summary__stat-num">{partidosPerdidos}</span>
              <span className="rjp-summary__stat-lbl">Perdidos</span>
            </div>
            <div className="rjp-summary__mobile-col">
              <span className="rjp-summary__stat-num">
                {winRate != null ? `${winRate}%` : "—"}
              </span>
              <span className="rjp-summary__stat-lbl">Victorias</span>
            </div>
          </div>
        )}
      </div>

      {/* Escritorio (>= 960px): franja de 3 indicadores Puntos | Récord | Victorias */}
      <div className="rjp-summary__grid">
        <div className="rjp-summary__item rjp-summary__item--points">
          <span className="rjp-summary__label">Puntos de ranking</span>
          <div className="rjp-summary__value-row">
            {puntosLoading ? (
              <span className="rjp-summary__value rjp-summary__value--muted" aria-busy="true">
                …
              </span>
            ) : puntosRanking != null ? (
              <>
                <span className="rjp-summary__value">
                  {puntosRanking.toLocaleString("es-MX")}
                </span>
                <span className="rjp-summary__unit">pts</span>
              </>
            ) : (
              <span className="rjp-summary__value rjp-summary__value--text rjp-summary__value--muted">
                Sin datos
              </span>
            )}
          </div>
          <span className="rjp-summary__sub">{puntosScopeLabel}</span>
        </div>

        <div className="rjp-summary__item rjp-summary__item--record">
          <span className="rjp-summary__label">Récord de partidos</span>
          {!statsAvailable ? (
            <span className="rjp-summary__value rjp-summary__value--text rjp-summary__value--muted">
              Sin datos
            </span>
          ) : sinPartidos ? (
            <span className="rjp-summary__value rjp-summary__value--text rjp-summary__value--muted">
              Sin partidos
            </span>
          ) : (
            <>
              <div className="rjp-summary__record-line">
                <span className="rjp-summary__record-pair">
                  <span className="rjp-summary__value">{victorias}</span>
                  <span className="rjp-summary__record-word">
                    {victorias === 1 ? "ganado" : "ganados"}
                  </span>
                </span>
                <span className="rjp-summary__record-pair">
                  <span className="rjp-summary__value rjp-summary__value--secondary">
                    {partidosPerdidos}
                  </span>
                  <span className="rjp-summary__record-word">
                    {partidosPerdidos === 1 ? "perdido" : "perdidos"}
                  </span>
                </span>
              </div>
              <span className="rjp-summary__sub">
                {decididos} {decididos === 1 ? "partido decidido" : "partidos decididos"}
              </span>
            </>
          )}
        </div>

        <div className="rjp-summary__item rjp-summary__item--winrate">
          <span className="rjp-summary__label">Porcentaje de victorias</span>
          {!statsAvailable ? (
            <span className="rjp-summary__value rjp-summary__value--text rjp-summary__value--muted">
              Sin datos
            </span>
          ) : sinPartidos || winRate == null ? (
            <span className="rjp-summary__value rjp-summary__value--text rjp-summary__value--muted">
              Sin partidos
            </span>
          ) : (
            <div className="rjp-summary__value-row">
              <span className="rjp-summary__value">{winRate}%</span>
            </div>
          )}
        </div>
      </div>

      {/* Pie único: partidos decididos (móvil) + participaciones y torneos verificados */}
      {(decididos > 0 || retas > 0 || pointsBreakdownSlot) && (
        <div className="rjp-summary__meta">
          <p className="rjp-summary__counts">
            {decididos > 0 && (
              <span className="rjp-summary__decided-mobile">
                <strong>{decididos}</strong>{" "}
                {decididos === 1 ? "partido decidido" : "partidos decididos"}
              </span>
            )}
            {decididos > 0 && retas > 0 && (
              <span className="rjp-summary__decided-mobile" aria-hidden>·</span>
            )}
            {retas > 0 && (
              <span>
                <strong>{retas}</strong>{" "}
                {retas === 1 ? "participación" : "participaciones"}
              </span>
            )}
            {retas > 0 && torneosExpress > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>
                  incluye <strong>{torneosExpress}</strong>{" "}
                  {torneosExpress === 1 ? "torneo" : "torneos"}
                </span>
              </>
            )}
          </p>
          {pointsBreakdownSlot ? (
            <div className="rjp-summary__clubs">{pointsBreakdownSlot}</div>
          ) : null}
        </div>
      )}
    </section>
  );
};

/** Conservado para tests — ya no se renderiza en la ficha pública (unificado en historial). */
export const JugadorPublicRecentResults: React.FC<{
  recent: HistorialItemView[];
}> = ({ recent }) => {
  return (
    <section
      className="rjp-ficha-activity"
      aria-label="Últimos resultados"
    >
      <h2 className="rjp-ficha-activity__title">
        <TablerIcon name="activity" size={14} />
        Últimos resultados
      </h2>
      {recent.length === 0 ? (
        <p className="rjp-ficha-activity__empty">
          Sin actividad registrada todavía.
        </p>
      ) : (
        <ul className="rjp-ficha-activity__list">
          {recent.slice(0, 3).map((it) => (
            <li key={it.id} className="rjp-ficha-activity__row">
              <div className="rjp-ficha-activity__text">
                <span className="rjp-ficha-activity__event">{it.eventoNombre}</span>
                <span className="rjp-ficha-activity__meta">
                  {formatFechaCorta(it.fecha)}
                  {it.puntos != null && it.puntos !== 0
                    ? ` · ${it.puntos > 0 ? "+" : ""}${it.puntos} pts`
                    : ""}
                </span>
              </div>
              <span
                className={`rjp-ficha-activity__badge${
                  it.esCampeon
                    ? " rjp-ficha-activity__badge--gold"
                    : it.esSubcampeon
                      ? " rjp-ficha-activity__badge--silver"
                      : ""
                }`}
              >
                {it.lugarLabel}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
