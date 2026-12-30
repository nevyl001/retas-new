import React, { useId, useMemo, useState } from "react";
import type { AmericanoPlayer, AmericanoRound } from "../../lib/db/types";
import {
  computeAmericanoLiveRanking,
  computeAmericanoLiveStatsMap,
} from "../../lib/americanoLiveStandings";
import {
  AMERICANO_CRITERION_LABELS,
  AMERICANO_RANKING_CRITERIA,
  getAmericanoRankingCriterionOption,
  type AmericanoRankingCriterion,
} from "../../lib/americano/rankingCriterion";
import { formatStandingDif } from "../../utils/standingsDisplay";
import { Button } from "../ui";
import "./AmericanoRankingCriterionPanel.css";

interface Props {
  value: AmericanoRankingCriterion;
  onChange: (next: AmericanoRankingCriterion) => Promise<boolean>;
  saving?: boolean;
  disabled?: boolean;
  error?: string | null;
  /** Americano finalizado: solo lectura. */
  locked?: boolean;
  /** `inline`: integrado en la tarjeta de datos. `card`: tarjeta propia. */
  variant?: "inline" | "card";
  /** Con marcadores, cada opción muestra cómo quedaría el podio. */
  roster?: AmericanoPlayer[];
  rounds?: AmericanoRound[];
}

export const AmericanoRankingCriterionPanel: React.FC<Props> = ({
  value,
  onChange,
  saving = false,
  disabled = false,
  error = null,
  locked = false,
  variant = "card",
  roster,
  rounds,
}) => {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AmericanoRankingCriterion>(value);
  const [saved, setSaved] = useState(false);
  const current = getAmericanoRankingCriterionOption(value);
  const expanded = open && !locked;

  const preview = useMemo(() => {
    if (!expanded || !roster?.length || !rounds?.length) return null;
    const stats = computeAmericanoLiveStatsMap(roster, rounds);
    const hasScores = Array.from(stats.values()).some((s) => s.pj > 0);
    if (!hasScores) return null;
    const byCriterion = new Map(
      AMERICANO_RANKING_CRITERIA.map((o) => [
        o.value,
        computeAmericanoLiveRanking(roster, rounds, o.value),
      ])
    );
    const base = byCriterion.get(value) ?? [];
    const basePos = new Map(base.map((p, i) => [p.id, i]));
    return { stats, byCriterion, basePos };
  }, [expanded, roster, rounds, value]);

  const movedCount =
    preview && draft !== value
      ? (preview.byCriterion.get(draft) ?? []).filter(
          (p, i) => preview.basePos.get(p.id) !== i
        ).length
      : 0;

  const toggle = () => {
    setDraft(value);
    setSaved(false);
    setOpen((v) => !v);
  };

  const apply = async () => {
    if (await onChange(draft)) {
      setOpen(false);
      setSaved(true);
    }
  };

  return (
    <section
      className={`am-criterion am-criterion--${variant}`}
      aria-label="Cómo se define al ganador"
    >
      <div className="am-criterion__head">
        <div className="am-criterion__copy">
          <h3 className="am-criterion__title">Cómo se define al ganador</h3>
          <p className="am-criterion__summary">
            <strong>{current.label}</strong>
            <span>
              Desempate:{" "}
              {current.order
                .slice(1)
                .map((c) => AMERICANO_CRITERION_LABELS[c].long.toLowerCase())
                .join(" → ")}
            </span>
          </p>
          {locked ? (
            <p className="am-criterion__hint">
              El americano ya finalizó y el podio quedó registrado con este
              criterio.
            </p>
          ) : null}
          {saved && !expanded ? (
            <p className="am-criterion__saved" role="status">
              Criterio guardado. La tabla y la vista pública ya lo usan.
            </p>
          ) : null}
        </div>
        {!locked ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            aria-controls={bodyId}
            disabled={saving}
            onClick={toggle}
          >
            {expanded ? "Cerrar" : "Cambiar"}
          </Button>
        ) : null}
      </div>

      {expanded ? (
        <div id={bodyId} className="am-criterion__body">
          <fieldset className="am-criterion__options" disabled={saving}>
            <legend className="am-criterion__hint">
              Elige qué cuenta primero. Los siguientes criterios desempatan en
              ese orden.
            </legend>
            {AMERICANO_RANKING_CRITERIA.map((option) => {
              const checked = draft === option.value;
              const top = preview?.byCriterion.get(option.value)?.slice(0, 3);
              return (
                <label
                  key={option.value}
                  className={`am-criterion__option${checked ? " is-checked" : ""}`}
                >
                  <span className="am-criterion__option-head">
                    <input
                      type="radio"
                      name={`${bodyId}-criterion`}
                      aria-label={option.label}
                      aria-describedby={`${bodyId}-${option.value}`}
                      value={option.value}
                      checked={checked}
                      onChange={() => setDraft(option.value)}
                    />
                    <span className="am-criterion__option-label">
                      {option.label}
                    </span>
                    {option.value === value ? (
                      <span className="am-criterion__badge">Actual</span>
                    ) : null}
                  </span>
                  <span className="am-criterion__hint">{option.description}</span>
                  <ol id={`${bodyId}-${option.value}`} className="am-criterion__steps">
                    {option.order.map((c, i) => (
                      <li key={c}>
                        <span className="am-criterion__step-num">{i + 1}</span>
                        <span>{AMERICANO_CRITERION_LABELS[c].long}</span>
                        <abbr>{AMERICANO_CRITERION_LABELS[c].short}</abbr>
                      </li>
                    ))}
                  </ol>
                  {top && preview ? (
                    <span className="am-criterion__preview">
                      <span className="am-criterion__preview-title">
                        Así quedaría el podio
                      </span>
                      {top.map((p, i) => {
                        const st = preview.stats.get(p.id);
                        const delta = (preview.basePos.get(p.id) ?? i) - i;
                        return (
                          <span key={p.id} className="am-criterion__preview-row">
                            <span className="am-criterion__preview-pos">
                              {i + 1}.
                            </span>
                            <span className="am-criterion__preview-name">
                              {p.name}
                              {delta !== 0 ? (
                                <span
                                  className={`am-criterion__delta ${
                                    delta > 0 ? "is-up" : "is-down"
                                  }`}
                                  aria-label={`${delta > 0 ? "Sube" : "Baja"} ${Math.abs(delta)}`}
                                >
                                  {delta > 0 ? "▲" : "▼"}
                                  {Math.abs(delta)}
                                </span>
                              ) : null}
                            </span>
                            <span className="am-criterion__preview-stats">
                              {st?.pg ?? 0} PG · {st?.ptsFav ?? 0} FAV ·{" "}
                              {formatStandingDif(
                                (st?.ptsFav ?? 0) - (st?.ptsCon ?? 0)
                              )}
                            </span>
                          </span>
                        );
                      })}
                    </span>
                  ) : null}
                </label>
              );
            })}
          </fieldset>

          <p className="am-criterion__hint">
            Un empate no cuenta como partido ganado. Si dos jugadores empatan en
            los tres criterios, se respeta el orden de registro. Los partidos y
            marcadores no cambian, y puedes ajustarlo hasta finalizar el
            americano.
          </p>

          {error ? (
            <p className="am-criterion__error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="am-criterion__actions">
            {preview && draft !== value ? (
              <p className="am-criterion__hint" role="status">
                {movedCount === 0
                  ? "Con los marcadores actuales la tabla queda igual."
                  : `${movedCount} jugadores cambian de posición.`}
              </p>
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={saving}
              disabled={saving || disabled || draft === value}
              onClick={() => void apply()}
            >
              {saving ? "Guardando…" : "Aplicar criterio"}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
};
