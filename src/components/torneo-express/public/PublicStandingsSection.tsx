import React, { useMemo } from "react";
import { computeStandingDif } from "../../../utils/standingsDisplay";
import { clasificacionStandingHighlight } from "../../../lib/torneoExpress/clasificacionModo";
import type {
  StandingRowExpress,
  TorneoExpressClasificacionModo,
} from "../../../lib/torneoExpress/types";
import { PublicStandingsScoringHelp } from "./PublicStandingsScoringHelp";
import { resolvedStandingPe } from "../../../utils/standingsDisplay";

function DifPill({ ptsFav, ptsCon }: { ptsFav: number; ptsCon: number }) {
  const dif = computeStandingDif(ptsFav, ptsCon);
  const mod =
    dif > 0 ? "te-pub-dif--pos" : dif < 0 ? "te-pub-dif--neg" : "te-pub-dif--zero";
  const label = dif > 0 ? `+${dif}` : String(dif);
  return <span className={`te-pub-dif ${mod}`}>{label}</span>;
}

export const PublicStandingsSection: React.FC<{
  rows: StandingRowExpress[];
  showGrupoColumn?: boolean;
  /** Leyenda «¿Cómo se ordena la tabla?»; desactivar si ya se muestra arriba en la página */
  showScoringHelp?: boolean;
  title?: string;
  clasificacionModo?: TorneoExpressClasificacionModo;
}> = ({
  rows,
  showGrupoColumn = false,
  showScoringHelp = true,
  title = "Clasificación",
  clasificacionModo = "dif_puntos",
}) => {
  const staggerBase = useMemo(() => 0.04, []);

  if (rows.length === 0) {
    return (
      <section className="te-public-section te-pub-fade-in">
        <h2 className="te-public-section__title">{title}</h2>
        <p className="te-public-empty">Sin datos de clasificación.</p>
      </section>
    );
  }

  return (
    <section className="te-public-section te-pub-fade-in">
      <h2 className="te-public-section__title">{title}</h2>
      <div className="te-public-section__divider" aria-hidden />

      {showScoringHelp ? (
        <PublicStandingsScoringHelp clasificacionModo={clasificacionModo} />
      ) : null}

      <div className="te-pub-standings-table-wrap standings-table-desktop te-pub-fade-in te-pub-fade-in--delay-1">
        <table className="te-pub-standings-table">
          <thead>
            <tr>
              <th>POS</th>
              <th>PAREJA</th>
              {showGrupoColumn && <th>GRUPO</th>}
              <th>PJ</th>
              <th>PG</th>
              <th title="Partidos empatados">PE</th>
              <th>PP</th>
              <th>FAV</th>
              <th>CON</th>
              <th>DIF</th>
              <th title="Sets ganados">SF</th>
              <th title="Sets perdidos">SC</th>
              <th>PTS</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const isLeader = row.posicion === 1;
              const tied = row.tie.status === "unresolved";
              return (
                <tr
                  key={`${row.grupoId}-${row.parejaId}`}
                  className={`te-pub-standings-row te-pub-fade-in-up${
                    isLeader ? " te-pub-standings-row--leader" : ""
                  }${tied ? " te-pub-standings-row--tied" : ""}`}
                  style={{ animationDelay: `${0.08 + index * staggerBase}s` }}
                >
                  <td className="te-pub-standings-row__pos">
                    <span
                      className="te-pub-standings-row__pos-num"
                      title={tied ? "Empate sin resolver" : undefined}
                      aria-label={
                        tied
                          ? `Posición ${row.posicion}, empate sin resolver`
                          : `Posición ${row.posicion}`
                      }
                    >
                      {row.posicion}
                    </span>
                  </td>
                  <td className="te-pub-standings-row__name">{row.parejaLabel}</td>
                  {showGrupoColumn && (
                    <td>
                      <span className="te-pub-grupo-chip">{row.grupoNombre}</span>
                    </td>
                  )}
                  <td>{row.pj}</td>
                  <td>{row.pg}</td>
                  <td>{resolvedStandingPe(row.pe, row.pj, row.pg, row.pp)}</td>
                  <td>{row.pp}</td>
                  <td>{row.ptsFav}</td>
                  <td>{row.ptsCon}</td>
                  <td>
                    <DifPill ptsFav={row.ptsFav} ptsCon={row.ptsCon} />
                  </td>
                  <td>{row.setsFav ?? 0}</td>
                  <td>{row.setsCon ?? 0}</td>
                  <td className="te-pub-standings-row__pts">{row.puntos}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="te-pub-standings-cards">
        {rows.map((row, index) => {
          const isLeader = row.posicion === 1;
          const tied = row.tie.status === "unresolved";
          const hero = clasificacionStandingHighlight(clasificacionModo, {
            pg: row.pg,
            ptsFav: row.ptsFav,
            dif: row.dif,
            puntos: row.puntos,
          });
          return (
            <article
              key={`m-${row.grupoId}-${row.parejaId}`}
              className={`te-pub-standing-card te-pub-fade-in-up${
                isLeader ? " te-pub-standing-card--leader" : ""
              }${tied ? " te-pub-standing-card--tied" : ""}`}
              style={{ animationDelay: `${0.1 + index * staggerBase}s` }}
            >
              <span className="te-pub-standing-card__pos-bg" aria-hidden>
                {row.posicion}
              </span>
              <div className="te-pub-standing-card__head">
                <span
                  className="te-pub-standing-card__pos"
                  title={tied ? "Empate sin resolver" : undefined}
                  aria-label={
                    tied
                      ? `Posición ${row.posicion}, empate sin resolver`
                      : `Posición ${row.posicion}`
                  }
                >
                  {row.posicion}
                </span>
                <div className="te-pub-standing-card__name-wrap">
                  <p className="te-pub-standing-card__name">{row.parejaLabel}</p>
                  {showGrupoColumn && (
                    <span className="te-pub-grupo-chip">{row.grupoNombre}</span>
                  )}
                </div>
                <span className="te-pub-standing-card__pts">
                  {hero.value} {hero.label}
                </span>
              </div>
              <div className="te-pub-standing-card__stats">
                <span>
                  <small>PJ</small> {row.pj}
                </span>
                <span>
                  <small>PG</small> {row.pg}
                </span>
                <span>
                  <small>PE</small>{" "}
                  {resolvedStandingPe(row.pe, row.pj, row.pg, row.pp)}
                </span>
                <span>
                  <small>PP</small> {row.pp}
                </span>
                <span>
                  <small>FAV</small> {row.ptsFav}
                </span>
                <span>
                  <small>CON</small> {row.ptsCon}
                </span>
                <span>
                  <small>DIF</small>{" "}
                  <DifPill ptsFav={row.ptsFav} ptsCon={row.ptsCon} />
                </span>
                <span>
                  <small>SF</small> {row.setsFav ?? 0}
                </span>
                <span>
                  <small>SC</small> {row.setsCon ?? 0}
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
