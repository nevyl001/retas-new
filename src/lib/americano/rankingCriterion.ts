/**
 * Criterio para determinar al ganador de un Americano.
 * Se guarda en `americano_live.rankingCriterion` (migración 0227).
 * Ausente o desconocido = orden histórico FAV → DIF → PG.
 */
import type { StandingsSortCriterion } from "../../utils/standings";

export type AmericanoRankingCriterion = "fav_dif_pg" | "pg_fav_dif";

export const DEFAULT_AMERICANO_RANKING_CRITERION: AmericanoRankingCriterion =
  "fav_dif_pg";

export type AmericanoRankingCriterionOption = {
  value: AmericanoRankingCriterion;
  label: string;
  description: string;
  order: readonly StandingsSortCriterion[];
};

export const AMERICANO_CRITERION_LABELS: Record<
  StandingsSortCriterion,
  { short: string; long: string }
> = {
  fav: { short: "FAV", long: "Games a favor" },
  dif: { short: "DIF", long: "Diferencia de games" },
  pg: { short: "PG", long: "Partidos ganados" },
};

export const AMERICANO_RANKING_CRITERIA: readonly AmericanoRankingCriterionOption[] = [
  {
    value: "fav_dif_pg",
    label: "Games a favor",
    description: "Gana quien acumule más games en total.",
    order: ["fav", "dif", "pg"],
  },
  {
    value: "pg_fav_dif",
    label: "Partidos ganados",
    description: "Gana quien sume más victorias.",
    order: ["pg", "fav", "dif"],
  },
];

export function isAmericanoRankingCriterion(
  value: unknown
): value is AmericanoRankingCriterion {
  return value === "fav_dif_pg" || value === "pg_fav_dif";
}

export function normalizeAmericanoRankingCriterion(
  value: unknown
): AmericanoRankingCriterion {
  return isAmericanoRankingCriterion(value)
    ? value
    : DEFAULT_AMERICANO_RANKING_CRITERION;
}

export function getAmericanoRankingCriterionOption(
  value: unknown
): AmericanoRankingCriterionOption {
  const normalized = normalizeAmericanoRankingCriterion(value);
  return (
    AMERICANO_RANKING_CRITERIA.find((o) => o.value === normalized) ??
    AMERICANO_RANKING_CRITERIA[0]
  );
}

/** "FAV → DIF → PG" */
export function americanoCriterionShortOrder(value: unknown): string {
  return getAmericanoRankingCriterionOption(value)
    .order.map((c) => AMERICANO_CRITERION_LABELS[c].short)
    .join(" → ");
}

/** "Games a favor → Diferencia de games → Partidos ganados" */
export function americanoCriterionLongOrder(value: unknown): string {
  return getAmericanoRankingCriterionOption(value)
    .order.map((c) => AMERICANO_CRITERION_LABELS[c].long)
    .join(" → ");
}
