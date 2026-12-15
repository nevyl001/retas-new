import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  JugadorParticipacion,
  RivieraJugadorCategoria,
} from "../../lib/rivieraJugadores/types";
import {
  filterParticipacionesHistorialVisible,
  formatHistorialFecha,
  isParticipacionAjusteManual,
  participacionToHistorialItem,
} from "../../lib/rivieraJugadores/historialDisplay";
import { resolveParticipacionFechaInstant } from "../../lib/matchDate";
import { getOrganizerDisplayNameSync } from "../../lib/organizer/organizerDisplayName";

export type HistorialTab = "todos" | "torneos" | "liga" | "americano" | "retas";

const HISTORIAL_TABS: { id: HistorialTab; label: string; emptyName: string }[] = [
  { id: "todos", label: "Toda la actividad", emptyName: "este perfil" },
  { id: "torneos", label: "Torneos", emptyName: "Torneos" },
  { id: "liga", label: "Liga", emptyName: "Liga" },
  { id: "americano", label: "Americano", emptyName: "Americano" },
  { id: "retas", label: "Retas", emptyName: "Retas" },
];

const PAGE_SIZE = 8;

function metaStr(meta: Record<string, unknown>, key: string): string | undefined {
  const v = meta[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function metaNum(meta: Record<string, unknown>, key: string): number | undefined {
  const v = meta[key];
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return undefined;
}

export function matchesHistorialTab(
  row: JugadorParticipacion,
  tab: HistorialTab
): boolean {
  if (tab === "todos") return true;
  if (isParticipacionAjusteManual(row)) return false;

  switch (tab) {
    case "torneos":
      return row.tipo_evento === "torneo_express";
    case "liga":
      return row.tipo_evento === "liga";
    case "americano":
      return row.tipo_evento === "americano";
    case "retas":
      return row.tipo_evento === "reta" || row.tipo_evento === "duelo_2v2";
    default:
      return true;
  }
}

/** Orden cronológico estable y determinista (incluso cuando varios registros comparten fecha). */
export function sortParticipacionesStable(
  rows: JugadorParticipacion[]
): JugadorParticipacion[] {
  return [...rows].sort((a, b) => {
    const fa = resolveParticipacionFechaInstant(a) || a.fecha || "";
    const fb = resolveParticipacionFechaInstant(b) || b.fecha || "";
    if (fb !== fa) return fb.localeCompare(fa);
    const ca = a.created_at || "";
    const cb = b.created_at || "";
    if (cb !== ca) return cb.localeCompare(ca);
    return (b.id || "").localeCompare(a.id || "");
  });
}

function formatOrdinalEditorial(label: string): string {
  return label
    .replace(/\b1er\b/gi, "1.er")
    .replace(/\b2do\b/gi, "2.º")
    .replace(/\b3er\b/gi, "3.er")
    .replace(/(\d+)º/g, "$1.º");
}

function formatBalanceEditorial(balance: string | undefined): string | undefined {
  if (!balance) return undefined;
  return balance.replace(/\s*·\s*(?=\d+\s+derrota)/i, " y ");
}

function isRedundantAdjustmentReason(reason: string | undefined): boolean {
  if (!reason) return true;
  const norm = reason
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^motivo\s*:\s*/i, "")
    .trim();
  return (
    norm === "" ||
    norm === "ajuste" ||
    norm === "ajuste manual" ||
    norm === "ajuste de puntos"
  );
}

function isFlexLeagueRow(row: JugadorParticipacion): boolean {
  if (row.tipo_evento !== "liga") return false;
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const mod = (metaStr(meta, "modalidad") ?? "").toLowerCase();
  const modLabel = (metaStr(meta, "modalidad_label") ?? "").toLowerCase();
  const nombre = (row.evento_nombre ?? "").toLowerCase();
  return (
    mod === "flex_league" ||
    mod === "flex" ||
    modLabel.includes("flex") ||
    nombre.includes("flex")
  );
}

interface PublicCareerRowView {
  id: string;
  fechaLabel: string;
  eventoNombre: string;
  subMeta: string;
  mobileDateVenue: string;
  resultadoLabel: string;
  jornadaPtsLabel?: string;
  rankingPtsLabel: string;
  rankingPtsTone: "positive" | "negative" | "neutral" | "na";
  isAdjustment: boolean;
  isTopResult: boolean;
}

function buildPublicCareerRow(
  row: JugadorParticipacion,
  categoriaFallback?: RivieraJugadorCategoria
): PublicCareerRowView {
  const item = participacionToHistorialItem(row, { categoriaFallback });
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const fechaLabel = formatHistorialFecha(item.fecha);
  const eventOrgId = metaStr(meta, "organizador_id");
  const rawClub =
    metaStr(meta, "source_club_name") ??
    metaStr(meta, "club_name") ??
    (eventOrgId ? getOrganizerDisplayNameSync(eventOrgId) : undefined);
  const clubLabel =
    rawClub && rawClub.toLowerCase() !== "club" ? rawClub : undefined;

  if (item.esAjusteManual) {
    const hasExplicitLeague = Boolean(
      metaStr(meta, "liga_id") || metaStr(meta, "liga_nombre")
    );
    const title = hasExplicitLeague ? "Ajuste de liga" : "Ajuste de puntos";
    const cleanReason = !isRedundantAdjustmentReason(item.eventoDescripcion)
      ? item.eventoDescripcion
      : undefined;
    const pts = row.puntos_obtenidos ?? 0;
    const rankingPtsLabel =
      pts > 0
        ? `+${pts.toLocaleString("es-MX")} pts`
        : pts < 0
          ? `−${Math.abs(pts).toLocaleString("es-MX")} pts`
          : "0 pts";

    return {
      id: row.id,
      fechaLabel,
      eventoNombre: title,
      subMeta: [item.categoriaLabel, clubLabel].filter(Boolean).join(" · "),
      mobileDateVenue: [fechaLabel, clubLabel ?? item.categoriaLabel]
        .filter(Boolean)
        .join(" · "),
      resultadoLabel: cleanReason ?? "Movimiento administrativo",
      rankingPtsLabel,
      rankingPtsTone: pts > 0 ? "positive" : pts < 0 ? "negative" : "neutral",
      isAdjustment: true,
      isTopResult: false,
    };
  }

  if (row.tipo_evento === "duelo_2v2") {
    const subMeta = ["Pareja fija", clubLabel].filter(Boolean).join(" · ");
    const mobileDateVenue = [fechaLabel, clubLabel ?? "Pareja fija"]
      .filter(Boolean)
      .join(" · ");
    const detalleArr = Array.isArray(meta.partidos_detalle)
      ? (meta.partidos_detalle as Array<Record<string, unknown>>)
      : [];
    const firstMatch = detalleArr[0];
    const rival =
      metaStr(meta, "rival") ??
      (firstMatch && typeof firstMatch.rival === "string" && firstMatch.rival.trim()
        ? firstMatch.rival.trim()
        : undefined);
    const setsFavorDuelo = metaNum(meta, "sets_favor_duelo");
    const setsContraDuelo = metaNum(meta, "sets_contra_duelo");
    const scoreText =
      setsFavorDuelo != null && setsContraDuelo != null
        ? `${setsFavorDuelo}–${setsContraDuelo}`
        : undefined;
    const outcomePrefix =
      row.resultado === "victoria"
        ? "Victoria"
        : row.resultado === "derrota"
          ? "Derrota"
          : row.resultado === "empate"
            ? "Empate"
            : "Participación";
    const resultadoLabel = [
      outcomePrefix,
      scoreText,
      rival ? `vs ${rival}` : undefined,
    ]
      .filter(Boolean)
      .join(" ");

    let rankingPtsLabel = "0 pts";
    let rankingPtsTone: PublicCareerRowView["rankingPtsTone"] = "neutral";
    if ((row.puntos_obtenidos ?? 0) > 0) {
      rankingPtsLabel = `+${row.puntos_obtenidos.toLocaleString("es-MX")} pts`;
      rankingPtsTone = "positive";
    } else if ((row.puntos_obtenidos ?? 0) < 0) {
      rankingPtsLabel = `−${Math.abs(row.puntos_obtenidos).toLocaleString("es-MX")} pts`;
      rankingPtsTone = "negative";
    }

    return {
      id: row.id,
      fechaLabel,
      eventoNombre: "Duelo 2 vs 2",
      subMeta,
      mobileDateVenue,
      resultadoLabel,
      rankingPtsLabel,
      rankingPtsTone,
      isAdjustment: false,
      isTopResult: row.resultado === "victoria",
    };
  }

  const flex = isFlexLeagueRow(row);
  const formatoSub =
    row.tipo_evento === "reta" && metaStr(meta, "formato") === "round_robin"
      ? "Round Robin"
      : flex
        ? "Flex League"
        : item.modalidadLabel;

  const subMetaParts = [formatoSub, clubLabel].filter(Boolean);
  const mobileDateVenue = [fechaLabel, clubLabel ?? formatoSub]
    .filter(Boolean)
    .join(" · ");
  const lugarClean = formatOrdinalEditorial(item.lugarLabel);
  const balanceClean = formatBalanceEditorial(item.balanceLabel);

  const resultadoParts: string[] = [];
  if (lugarClean && lugarClean !== "Participación") {
    resultadoParts.push(lugarClean);
  }
  if (balanceClean) {
    resultadoParts.push(balanceClean);
  }
  if (resultadoParts.length === 0) {
    resultadoParts.push(lugarClean || "Participación");
  }

  const flexPts = flex
    ? metaNum(meta, "flex_puntos_jornada") ?? metaNum(meta, "puntos_jornada")
    : undefined;
  const jornadaPtsLabel =
    flexPts != null && flexPts > 0
      ? `${flexPts.toLocaleString("es-MX")} pts de jornada`
      : undefined;

  let rankingPtsLabel = "0 pts";
  let rankingPtsTone: PublicCareerRowView["rankingPtsTone"] = "neutral";

  if ((row.puntos_obtenidos ?? 0) > 0) {
    rankingPtsLabel = `+${row.puntos_obtenidos.toLocaleString("es-MX")} pts`;
    rankingPtsTone = "positive";
  } else if ((row.puntos_obtenidos ?? 0) < 0) {
    rankingPtsLabel = `−${Math.abs(row.puntos_obtenidos).toLocaleString("es-MX")} pts`;
    rankingPtsTone = "negative";
  }

  return {
    id: row.id,
    fechaLabel,
    eventoNombre: item.eventoNombre,
    subMeta: subMetaParts.join(" · "),
    mobileDateVenue,
    resultadoLabel: resultadoParts.join(" · "),
    jornadaPtsLabel,
    rankingPtsLabel,
    rankingPtsTone,
    isAdjustment: false,
    isTopResult: item.esCampeon,
  };
}

interface JugadorPublicHistorialProps {
  participaciones: JugadorParticipacion[];
  otrosClubesParticipaciones?: JugadorParticipacion[];
  categoriaFallback?: RivieraJugadorCategoria;
}

export const JugadorPublicHistorial: React.FC<JugadorPublicHistorialProps> = ({
  participaciones,
  otrosClubesParticipaciones = [],
  categoriaFallback,
}) => {
  const [activeTab, setActiveTab] = useState<HistorialTab>("todos");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (loadTimerRef.current != null) {
        window.clearTimeout(loadTimerRef.current);
      }
    };
  }, []);

  const mergedParticipaciones = useMemo(() => {
    const seen = new Set<string>();
    const merged: JugadorParticipacion[] = [];
    for (const row of [...participaciones, ...otrosClubesParticipaciones]) {
      if (!row || !row.id) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    return sortParticipacionesStable(merged);
  }, [participaciones, otrosClubesParticipaciones]);

  const visibleParticipaciones = useMemo(
    () => filterParticipacionesHistorialVisible(mergedParticipaciones),
    [mergedParticipaciones]
  );

  const counts = useMemo(() => {
    const base: Record<HistorialTab, number> = {
      todos: visibleParticipaciones.length,
      torneos: 0,
      liga: 0,
      americano: 0,
      retas: 0,
    };
    for (const row of visibleParticipaciones) {
      if (isParticipacionAjusteManual(row)) continue;
      if (row.tipo_evento === "torneo_express") base.torneos += 1;
      if (row.tipo_evento === "liga") base.liga += 1;
      if (row.tipo_evento === "americano") base.americano += 1;
      if (row.tipo_evento === "reta" || row.tipo_evento === "duelo_2v2") {
        base.retas += 1;
      }
    }
    return base;
  }, [visibleParticipaciones]);

  const filtered = useMemo(
    () =>
      visibleParticipaciones.filter((row) =>
        matchesHistorialTab(row, activeTab)
      ),
    [visibleParticipaciones, activeTab]
  );

  const visibleRows = useMemo(
    () =>
      filtered
        .slice(0, visibleCount)
        .map((row) => buildPublicCareerRow(row, categoriaFallback)),
    [filtered, visibleCount, categoriaFallback]
  );

  const remaining = Math.max(0, filtered.length - visibleRows.length);
  const hasMore = remaining > 0;
  const activeTabMeta =
    HISTORIAL_TABS.find((t) => t.id === activeTab) ?? HISTORIAL_TABS[0];

  const handleTabChange = (tab: HistorialTab) => {
    if (loadTimerRef.current != null) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
    setLoadingMore(false);
    setActiveTab(tab);
    setVisibleCount(PAGE_SIZE);
  };

  const handleLoadMore = () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    // Micro-yield para estado de carga accesible sin bloquear ni duplicar filas.
    loadTimerRef.current = window.setTimeout(() => {
      setVisibleCount((n) => n + PAGE_SIZE);
      setLoadingMore(false);
      loadTimerRef.current = null;
    }, 0);
  };

  return (
    <section className="rjp-hist" aria-label="Historial de carrera">
      <header className="rjp-hist__header">
        <h2 className="rjp-hist__title">Historial de carrera</h2>

        {/* Móvil (< 640px): selector compacto con el filtro activo y su conteo (sin cortes) */}
        <div className="rjp-hist__mobile-filter">
          <label htmlFor="rjp-hist-filter-select" className="rjp-hist__sr-only">
            Filtrar historial por modalidad
          </label>
          <select
            id="rjp-hist-filter-select"
            className="rjp-hist__select"
            value={activeTab}
            onChange={(e) => handleTabChange(e.target.value as HistorialTab)}
          >
            {HISTORIAL_TABS.map((tab) => {
              const count = counts[tab.id];
              return (
                <option key={tab.id} value={tab.id}>
                  {tab.label}
                  {count > 0 ? ` (${count})` : ""}
                </option>
              );
            })}
          </select>
        </div>

        {/* Tablet/Escritorio (>= 640px): pestañas completas */}
        <div
          className="rjp-hist__tabs"
          role="tablist"
          aria-label="Filtrar historial por modalidad"
        >
          {HISTORIAL_TABS.map((tab) => {
            const count = counts[tab.id];
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`rjp-hist-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls="rjp-hist-panel"
                className={`rjp-hist__tab${
                  selected ? " rjp-hist__tab--active" : ""
                }`}
                onClick={() => handleTabChange(tab.id)}
              >
                {tab.label}
                {count > 0 ? ` (${count})` : ""}
              </button>
            );
          })}
        </div>
      </header>

      <div
        id="rjp-hist-panel"
        className="rjp-hist__surface"
        role="tabpanel"
        aria-labelledby={`rjp-hist-tab-${activeTab}`}
        aria-live="polite"
      >
        {visibleRows.length === 0 ? (
          <p className="rjp-hist__empty">
            {activeTab === "todos"
              ? "Aún no hay actividad registrada en este perfil."
              : `No hay actividades registradas en ${activeTabMeta.emptyName}.`}
          </p>
        ) : (
          <>
            {/* Encabezado de columnas en escritorio */}
            <div className="rjp-hist__cols-head" aria-hidden="true">
              <span>Fecha</span>
              <span>Actividad</span>
              <span>Resultado</span>
              <span className="rjp-hist__col-pts">Puntos de ranking</span>
            </div>

            <ul className="rjp-hist__list">
              {visibleRows.map((row) => (
                <li
                  key={row.id}
                  className={`rjp-hist-row${
                    row.isAdjustment ? " rjp-hist-row--admin" : ""
                  }`}
                >
                  <span className="rjp-hist-row__date">{row.fechaLabel}</span>

                  <div className="rjp-hist-row__activity">
                    <p className="rjp-hist-row__name">{row.eventoNombre}</p>
                    {row.subMeta ? (
                      <p className="rjp-hist-row__sub">{row.subMeta}</p>
                    ) : null}
                  </div>

                  <div className="rjp-hist-row__result">
                    <span
                      className={`rjp-hist-row__result-text${
                        row.isTopResult ? " rjp-hist-row__result-text--top" : ""
                      }`}
                    >
                      {row.resultadoLabel}
                    </span>
                    {row.jornadaPtsLabel ? (
                      <span className="rjp-hist-row__jornada-pts">
                        {row.jornadaPtsLabel}
                      </span>
                    ) : null}
                  </div>

                  <span className="rjp-hist-row__mobile-meta">
                    {row.mobileDateVenue}
                  </span>

                  <span
                    className={`rjp-hist-row__pts rjp-hist-row__pts--${row.rankingPtsTone}`}
                  >
                    {row.rankingPtsLabel}
                  </span>
                </li>
              ))}
            </ul>

            {hasMore ? (
              <div className="rjp-hist__footer">
                <button
                  type="button"
                  className="rjp-hist__more"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  aria-busy={loadingMore}
                >
                  {loadingMore
                    ? "Cargando actividades…"
                    : `Ver más (${remaining} ${
                        remaining === 1 ? "restante" : "restantes"
                      })`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
};
