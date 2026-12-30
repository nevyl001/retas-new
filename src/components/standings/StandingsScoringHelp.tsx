import React from "react";
import {
  getStandingsCompactSchedulingHint,
  type StandingsHelpMode,
} from "../../lib/standingsHelpMode";
import { clasificacionOrderSummary } from "../../lib/torneoExpress/clasificacionModo";
import type { TorneoExpressClasificacionModo } from "../../lib/torneoExpress/types";
import type { AmericanoRankingCriterion } from "../../lib/americano/rankingCriterion";
import "../../styles/standings-scoring-help.css";

interface StandingsScoringHelpProps {
  className?: string;
  /** Versión de una línea para tablas reducidas (p. ej. resumen americano). */
  compact?: boolean;
  /** Torneo Express: FAV → DIF → PG → H2H (o preset del evento). */
  variant?: "default" | "express";
  /** Tipo de reta/torneo para el párrafo contextual (evita mencionar americano en dual meet, etc.). */
  mode?: StandingsHelpMode;
  /** Preset de desempate del evento (solo Express). */
  clasificacionModo?: TorneoExpressClasificacionModo;
  /** Criterio de ganador elegido en el Americano. */
  americanoCriterion?: AmericanoRankingCriterion;
}

function expressLead(modo: TorneoExpressClasificacionModo): React.ReactNode {
  if (modo === "setto_pg") {
    return (
      <>
        Gana quien sume más <strong>puntos (2 por partido ganado)</strong>.
      </>
    );
  }
  return (
    <>
      Gana quien tenga más <strong>games a favor (FAV)</strong>.
    </>
  );
}

function expressOrder(modo: TorneoExpressClasificacionModo): React.ReactNode {
  return <strong>{clasificacionOrderSummary(modo)}</strong>;
}

function buildHelpCopy(
  variant: "default" | "express",
  mode: StandingsHelpMode,
  clasificacionModo: TorneoExpressClasificacionModo
): { lead: React.ReactNode; order: React.ReactNode } {
  const isExpress = variant === "express" || mode === "express";
  if (isExpress) {
    return {
      lead: expressLead(clasificacionModo),
      order: expressOrder(clasificacionModo),
    };
  }
  if (mode === "dual-meet") {
    return {
      lead: (
        <>
          Gana el equipo con más <strong>games acumulados (FAV)</strong>.
        </>
      ),
      order: (
        <>
          Orden: <strong>FAV</strong> → <strong>CON</strong> (menos) →{" "}
          <strong>PG</strong> · <strong>PTS</strong> referencia
        </>
      ),
    };
  }
  return {
    lead: (
      <>
        Gana la pareja con más <strong>games acumulados (FAV)</strong>.
      </>
    ),
    order: (
      <>
        Luego <strong>DIF</strong> (diferencia) y por último <strong>PG</strong>{" "}
        (partidos ganados). Orden: <strong>FAV</strong> → <strong>DIF</strong> →{" "}
        <strong>PG</strong>
      </>
    ),
  };
}

function buildCompactLine(
  variant: "default" | "express",
  mode: StandingsHelpMode,
  clasificacionModo: TorneoExpressClasificacionModo
): React.ReactNode {
  const isExpress = variant === "express" || mode === "express";
  if (isExpress) {
    return expressOrder(clasificacionModo);
  }
  if (mode === "dual-meet") {
    return (
      <>
        Gana con más <strong>FAV</strong> · Orden: <strong>FAV</strong> →{" "}
        <strong>CON</strong> → <strong>PG</strong>
      </>
    );
  }
  return (
    <>
      Gana con más <strong>FAV</strong> (games) · Orden: <strong>FAV</strong> →{" "}
      <strong>DIF</strong> → <strong>PG</strong>
    </>
  );
}

/** Texto breve: orden de la tabla. */
export const StandingsScoringHelp: React.FC<StandingsScoringHelpProps> = ({
  className = "",
  compact = false,
  variant = "default",
  mode: modeProp,
  clasificacionModo = "dif_puntos",
  americanoCriterion,
}) => {
  const mode: StandingsHelpMode =
    modeProp ?? (variant === "express" ? "express" : "round-robin");

  const schedulingHint = getStandingsCompactSchedulingHint(mode);
  const winsFirst = mode === "americano" && americanoCriterion === "pg_fav_dif";

  if (compact) {
    return (
      <p
        className={`standings-scoring-help standings-scoring-help--compact ${className}`.trim()}
        aria-label="Cómo se calcula la clasificación"
      >
        {winsFirst ? (
          <>
            Gana con más <strong>PG</strong> (partidos ganados) · Orden:{" "}
            <strong>PG</strong> → <strong>FAV</strong> → <strong>DIF</strong>
          </>
        ) : (
          buildCompactLine(variant, mode, clasificacionModo)
        )}
        {schedulingHint ? <> · {schedulingHint}</> : null}
      </p>
    );
  }

  const { lead, order } = winsFirst
    ? {
        lead: (
          <>
            Gana quien tenga más <strong>partidos ganados (PG)</strong>.
          </>
        ),
        order: (
          <>
            Luego <strong>FAV</strong> (games a favor) y por último{" "}
            <strong>DIF</strong> (diferencia). Orden: <strong>PG</strong> →{" "}
            <strong>FAV</strong> → <strong>DIF</strong>
          </>
        ),
      }
    : buildHelpCopy(variant, mode, clasificacionModo);

  return (
    <aside
      className={`standings-scoring-help standings-scoring-help--brief ${className}`.trim()}
      aria-label="Cómo se calcula la clasificación"
    >
      <p className="standings-scoring-help__lead">{lead}</p>
      <p className="standings-scoring-help__text">{order}</p>
    </aside>
  );
};
