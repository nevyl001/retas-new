import React, { useMemo } from "react";
import {
  computeStandingDif,
  formatStandingDif,
  standingDifCellClass,
} from "../../utils/standingsDisplay";
import {
  getDecidingCriterionBetween,
  type StandingsCriterionKey,
  type StandingsCriterionOrder,
} from "../../utils/standingsCriterionHighlight";
import "../../styles/standings-mobile-cards.css";
import { LigaAjusteNota } from "../liga/LigaAjusteNota";

export type StandingsMobileCardRow = {
  key: string;
  position: number;
  label: string;
  matchesPlayed: number;
  pg: number;
  /** Partidos empatados. Si falta, la tarjeta no muestra PE. */
  pe?: number;
  pp: number;
  points: number;
  pointsReceived: number;
  puntosTorneo: number;
  setsFavor?: number;
  setsContra?: number;
  tied?: boolean;
  /** Nota secundaria (ej. sustitución). */
  note?: string | null;
  /** Motivo de un ajuste de puntos. Se muestra cerrado hasta abrirlo. */
  ajuste?: string | null;
};

function positionIcon(position: number): string {
  if (position === 1) return "🥇";
  if (position === 2) return "🥈";
  if (position === 3) return "🥉";
  return "";
}

export const StandingsMobileCards: React.FC<{
  rows: StandingsMobileCardRow[];
  decidingCriterion?: StandingsCriterionKey;
  criterionOrder?: StandingsCriterionOrder;
}> = ({ rows, decidingCriterion: decidingProp, criterionOrder = "americano" }) => {
  const decidingCriterion = useMemo(() => {
    if (decidingProp) return decidingProp;
    if (rows.length < 2) {
      return "fav" as const;
    }
    return getDecidingCriterionBetween(
      {
        id: rows[0].key,
        fav: rows[0].points,
        con: rows[0].pointsReceived,
        pg: rows[0].pg,
      },
      {
        id: rows[1].key,
        fav: rows[1].points,
        con: rows[1].pointsReceived,
        pg: rows[1].pg,
      },
      [],
      criterionOrder
    );
  }, [rows, decidingProp, criterionOrder]);

  const rankClass = (key: StandingsCriterionKey) => {
    if (criterionOrder === "express-setto") {
      if (key === "dif") return "standings-mobile-card__stat--criterion-2";
      return "";
    }
    if (criterionOrder === "dual-meet") {
      if (key === "fav") return "standings-mobile-card__stat--criterion-1";
      if (key === "con") return "standings-mobile-card__stat--criterion-2";
      return "standings-mobile-card__stat--criterion-3";
    }
    // americano + express (games a favor): FAV → DIF → PG
    if (key === "fav") return "standings-mobile-card__stat--criterion-1";
    if (key === "dif") return "standings-mobile-card__stat--criterion-2";
    return "standings-mobile-card__stat--criterion-3";
  };

  const heroIsPg = criterionOrder === "express-setto";

  if (rows.length === 0) return null;

  return (
    <div className="standings-mobile-cards" role="list" aria-label="Clasificación">
      {rows.map((row) => {
        const dif = computeStandingDif(row.points, row.pointsReceived);
        const isLeader = row.position === 1;

        return (
          <article
            key={row.key}
            className={`standings-mobile-card${isLeader ? " standings-mobile-card--leader" : ""}`}
            role="listitem"
          >
            <header className="standings-mobile-card__head">
              <span
                className={`standings-mobile-card__pos${
                  row.tied ? " standings-mobile-card__pos--tied" : ""
                }`}
                title={row.tied ? "Empate sin resolver" : undefined}
                aria-hidden={row.tied ? undefined : true}
                aria-label={
                  row.tied
                    ? `Posición ${row.position}, empate sin resolver`
                    : undefined
                }
              >
                {positionIcon(row.position) || row.position}
              </span>
              <div className="standings-mobile-card__identity">
                <h3 className="standings-mobile-card__name">{row.label}</h3>
                {row.note ? (
                  <p className="standings-mobile-card__note">{row.note}</p>
                ) : null}
                {row.ajuste ? <LigaAjusteNota motivo={row.ajuste} /> : null}
              </div>
              <span
                className={`standings-mobile-card__fav-hero${
                  isLeader ? " standings-mobile-card__fav-hero--leader" : ""
                }`}
                title={
                  heroIsPg
                    ? "Puntos: 2 por partido ganado (1.er criterio)"
                    : "Games a favor (1.er criterio)"
                }
              >
                {heroIsPg ? `${row.puntosTorneo} PTS` : `${row.points} FAV`}
              </span>
            </header>

            <div className="standings-mobile-card__stats">
              <div
                className={`standings-mobile-card__stat ${rankClass("fav")}${
                  isLeader && decidingCriterion === "fav"
                    ? " standings-mobile-card__stat--deciding"
                    : ""
                }`}
              >
                <span className="standings-mobile-card__stat-label">FAV</span>
                <span className="standings-mobile-card__stat-value">
                  {row.points}
                </span>
              </div>
              {criterionOrder === "dual-meet" ? (
                <div
                  className={`standings-mobile-card__stat ${rankClass("con")}${
                    isLeader && decidingCriterion === "con"
                      ? " standings-mobile-card__stat--deciding"
                      : ""
                  }`}
                >
                  <span className="standings-mobile-card__stat-label">CON</span>
                  <span className="standings-mobile-card__stat-value">
                    {row.pointsReceived}
                  </span>
                </div>
              ) : (
                <div
                  className={`standings-mobile-card__stat ${rankClass("dif")} standings-mobile-card__stat--dif${
                    isLeader && decidingCriterion === "dif"
                      ? " standings-mobile-card__stat--deciding"
                      : ""
                  }`}
                >
                  <span className="standings-mobile-card__stat-label">DIF</span>
                  <span
                    className={`standings-mobile-card__dif ${standingDifCellClass(dif)}`}
                  >
                    {formatStandingDif(dif)}
                  </span>
                </div>
              )}
              <div
                className={`standings-mobile-card__stat ${rankClass("pg")}${
                  isLeader && decidingCriterion === "pg"
                    ? " standings-mobile-card__stat--deciding"
                    : ""
                }`}
              >
                <span className="standings-mobile-card__stat-label">PG</span>
                <span className="standings-mobile-card__stat-value standings-mobile-card__stat-value--win">
                  {row.pg}
                </span>
              </div>
              {row.pe != null ? (
                <div className="standings-mobile-card__stat">
                  <span
                    className="standings-mobile-card__stat-label"
                    title="Partidos empatados"
                  >
                    PE
                  </span>
                  <span className="standings-mobile-card__stat-value">
                    {row.pe}
                  </span>
                </div>
              ) : null}
              <div className="standings-mobile-card__stat">
                <span className="standings-mobile-card__stat-label">PJ</span>
                <span className="standings-mobile-card__stat-value">
                  {row.matchesPlayed}
                </span>
              </div>
              {row.setsFavor != null && row.setsContra != null ? (
                <>
                  <div className="standings-mobile-card__stat">
                    <span className="standings-mobile-card__stat-label">SF</span>
                    <span className="standings-mobile-card__stat-value">
                      {row.setsFavor}
                    </span>
                  </div>
                  <div className="standings-mobile-card__stat">
                    <span className="standings-mobile-card__stat-label">SC</span>
                    <span className="standings-mobile-card__stat-value">
                      {row.setsContra}
                    </span>
                  </div>
                </>
              ) : null}
              <div className="standings-mobile-card__stat">
                <span className="standings-mobile-card__stat-label">PP</span>
                <span className="standings-mobile-card__stat-value">
                  {row.pp}
                </span>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};
