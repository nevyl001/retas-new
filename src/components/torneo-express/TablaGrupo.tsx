import React, { useMemo } from "react";
import { StandingsDifCell } from "../standings/StandingsDifCell";
import { StandingsPtsCell } from "../standings/StandingsPtsCell";
import { StandingsScoringHelp } from "../standings/StandingsScoringHelp";
import { StandingsTableHeader } from "../standings/StandingsTableHeader";
import { StandingsMobileCards } from "../standings/StandingsMobileCards";
import { teStandingRowToMobileRow } from "../../lib/modePresentation/standingsRowAdapters";
import {
  COL_CON,
  COL_ENTITY,
  COL_FAV,
  COL_PE,
  COL_PG,
  COL_PJ,
  COL_POS,
  COL_PP,
  TABLA_RANKING_CLASS,
  TABLA_WRAPPER_CLASS,
} from "../standings/standingsTableColumns";
import { GrupoBadge } from "./GrupoBadge";
import type {
  StandingRowExpress,
  TorneoExpressClasificacionModo,
} from "../../lib/torneoExpress/types";
import { resolvedStandingPe } from "../../utils/standingsDisplay";
import "../../styles/standings-mobile-cards.css";

interface TablaGrupoProps {
  rows: StandingRowExpress[];
  showGrupoColumn?: boolean;
  scoringHelpVariant?: "default" | "express";
  clasificacionModo?: TorneoExpressClasificacionModo;
}

export const TablaGrupo: React.FC<TablaGrupoProps> = ({
  rows,
  showGrupoColumn = false,
  scoringHelpVariant = "express",
  clasificacionModo = "dif_puntos",
}) => {
  const mobileRows = useMemo(
    () => rows.map((row, index) => teStandingRowToMobileRow(row, index)),
    [rows]
  );
  const criterionOrder =
    scoringHelpVariant !== "express"
      ? "americano"
      : clasificacionModo === "setto_pg"
        ? "express-setto"
        : "express";

  return (
    <div className="te-standings-block">
      <StandingsScoringHelp
        variant={scoringHelpVariant}
        clasificacionModo={clasificacionModo}
      />
      <div className="te-standings-mobile-cards">
        <StandingsMobileCards
          rows={mobileRows}
          criterionOrder={criterionOrder}
        />
      </div>
      <div className={`te-standings-wrap te-standings-table-desktop ${TABLA_WRAPPER_CLASS}`}>
        <table className={`te-standings-table ${TABLA_RANKING_CLASS}`}>
          <thead>
            <StandingsTableHeader
              entity="pareja"
              criterionOrder={criterionOrder}
              middleColumns={
                showGrupoColumn ? (
                  <th title="Grupo del torneo">GRUPO</th>
                ) : undefined
              }
            />
          </thead>
          <tbody>
            {rows.map((row) => {
              const place = row.posicion;
              const tied = row.tie.status === "unresolved";
              const posMedalClass =
                place === 1
                  ? " te-standings-pos__badge--gold"
                  : place === 2
                    ? " te-standings-pos__badge--silver"
                    : place === 3
                      ? " te-standings-pos__badge--bronze"
                      : "";
              return (
              <tr key={`${row.grupoId}-${row.parejaId}`}>
                <td className={COL_POS}>
                  <span
                    className={`te-standings-pos__badge${posMedalClass}${
                      tied ? " te-standings-pos__badge--tied" : ""
                    }`}
                    title={tied ? "Empate sin resolver" : undefined}
                    aria-label={
                      tied
                        ? `Posición ${place}, empate sin resolver`
                        : `Posición ${place}`
                    }
                  >
                    {place}°
                  </span>
                </td>
                <td className={`te-cell-name ${COL_ENTITY}`}>
                  {row.parejaLabel}
                </td>
                {showGrupoColumn && (
                  <td className="col-grupo">
                    <GrupoBadge nombre={row.grupoNombre} orden={row.grupoOrden} />
                  </td>
                )}
                <td className={COL_PJ}>{row.pj}</td>
                <td className={COL_PG}>{row.pg}</td>
                <td className={COL_PE}>
                  {resolvedStandingPe(row.pe, row.pj, row.pg, row.pp)}
                </td>
                <td className={COL_PP}>{row.pp}</td>
                <td className={COL_FAV}>{row.ptsFav}</td>
                <td className={COL_CON}>{row.ptsCon}</td>
                <StandingsDifCell
                  ptsFav={row.ptsFav}
                  ptsCon={row.ptsCon}
                  className=""
                />
                {clasificacionModo === "setto_pg" ? (
                  <>
                    <td className="col-sf">{row.setsFav ?? 0}</td>
                    <td className="col-sc">{row.setsCon ?? 0}</td>
                  </>
                ) : null}
                <StandingsPtsCell pts={row.puntos} className="te-standings-pts" />
              </tr>
            );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
