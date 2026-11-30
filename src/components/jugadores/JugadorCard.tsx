import React, { useEffect, useRef, useState } from "react";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";
import { isValidRivieraId } from "../../lib/rivieraJugadores/rivieraIdDisplay";
import { JugadorAvatar } from "./JugadorAvatar";
import { JugadorPaisBadge } from "./JugadorPaisBadge";
import { JugadorCategoriaBadge } from "./JugadorCategoriaBadge";
import { GrantedPlayerOriginBadge } from "./GrantedPlayerOriginBadge";
import { TablerIcon } from "../ui/TablerIcon";
import { navigateJugadorFicha } from "./jugadoresNav";

export type JugadorCardProps = {
  jugador: RivieraJugadorWithStats;
  puntos: number;
  partidosCount: number;
  pctLabel: string;
  showEditar: boolean;
  showAjustePuntos: boolean;
  canRemove: boolean;
  canDelete: boolean;
  deleting: boolean;
  onAjustePuntos: () => void;
  onRemoveFromClub: () => void;
  onDelete: () => void;
};

async function copyTextToClipboard(value: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const JugadorCard: React.FC<JugadorCardProps> = ({
  jugador: j,
  puntos,
  partidosCount,
  pctLabel,
  showEditar,
  showAjustePuntos,
  canRemove,
  canDelete,
  deleting,
  onAjustePuntos,
  onRemoveFromClub,
  onDelete,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const showMenu = showEditar || showAjustePuntos || canRemove || canDelete;
  const sinActividad = partidosCount === 0;
  const showPuntos = !sinActividad || puntos > 0;
  const hasRivieraId = isValidRivieraId(j.riviera_id);
  const rivieraIdValue = hasRivieraId ? j.riviera_id!.trim().toUpperCase() : "";

  const mobileStatsParts: string[] = [];
  if (showPuntos) mobileStatsParts.push(`${puntos.toLocaleString("es-MX")} pts`);
  if (sinActividad) {
    mobileStatsParts.push("Sin actividad todavía");
  } else {
    mobileStatsParts.push(`${partidosCount} partidos`);
    mobileStatsParts.push(`${pctLabel} victorias`);
  }

  const handleCopyRivieraId = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!rivieraIdValue) return;
    const ok = await copyTextToClipboard(rivieraIdValue);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  };

  return (
    <div className="rj-row">
      {/* Columna 1: Jugador (avatar 44px + nombre + Riviera ID y botón copiar) */}
      <div className="rj-row__player">
        <button
          type="button"
          className="rj-row__avatar-btn"
          onClick={() => navigateJugadorFicha(j.slug)}
          aria-label={`Abrir ficha de ${j.nombre}`}
        >
          <JugadorAvatar
            fotoUrl={j.foto_url}
            nombre={j.nombre}
            size="sm"
            className="rj-row__avatar"
          />
        </button>

        <div className="rj-row__identity">
          <button
            type="button"
            className="rj-row__name-btn"
            onClick={() => navigateJugadorFicha(j.slug)}
          >
            {j.nombre}
          </button>

          <div className="rj-row__id-line">
            {hasRivieraId ? (
              <>
                <code className="rj-row__id-code">{rivieraIdValue}</code>
                <button
                  type="button"
                  className={`rj-row__copy-btn${
                    copied ? " rj-row__copy-btn--copied" : ""
                  }`}
                  onClick={(e) => void handleCopyRivieraId(e)}
                  aria-label={`Copiar Riviera ID de ${j.nombre}`}
                  title={`Copiar ${rivieraIdValue}`}
                >
                  <TablerIcon name={copied ? "check" : "copy"} size={14} />
                  {copied ? (
                    <span className="rj-row__copied-label" role="status">
                      Copiado
                    </span>
                  ) : null}
                </button>
              </>
            ) : (
              <span className="rj-row__id-missing">Sin Riviera ID</span>
            )}
          </div>
        </div>
      </div>

      {/* Columna 2 (escritorio): Categoría + etiqueta de procedencia debajo */}
      <div className="rj-row__category">
        <span className="rj-row__cat-line">
          <JugadorPaisBadge codigo={j.pais_codigo} size="sm" showCode={false} />
          <JugadorCategoriaBadge categoria={j.categoria} className="rj-card__cat" />
        </span>
        {j.concedidoPorAdmin ? (
          <GrantedPlayerOriginBadge jugador={j} className="rj-row__origin" />
        ) : null}
      </div>

      {/* Columna 3 (escritorio): Puntos */}
      <div className="rj-row__stat rj-row__stat--pts">
        {showPuntos ? puntos.toLocaleString("es-MX") : "—"}
      </div>

      {/* Columna 4 (escritorio): Partidos */}
      <div className="rj-row__stat rj-row__stat--matches">
        {sinActividad ? "—" : partidosCount}
      </div>

      {/* Columna 5 (escritorio): Victorias */}
      <div
        className={`rj-row__stat rj-row__stat--winrate${
          sinActividad ? " rj-row__stat--empty" : ""
        }`}
      >
        {sinActividad ? "Sin actividad todavía" : pctLabel}
      </div>

      {/* Línea inferior compacta en móvil (< 960px): categoría + procedencia + estadísticas */}
      <div className="rj-row__mobile-footer">
        <span className="rj-row__cat-line">
          <JugadorPaisBadge codigo={j.pais_codigo} size="sm" showCode={false} />
          <JugadorCategoriaBadge categoria={j.categoria} className="rj-card__cat" />
          {j.concedidoPorAdmin ? (
            <GrantedPlayerOriginBadge jugador={j} className="rj-row__origin" />
          ) : null}
        </span>
        <span
          className={`rj-row__mobile-stats${
            sinActividad ? " rj-row__mobile-stats--muted" : ""
          }`}
        >
          {mobileStatsParts.join(" · ")}
        </span>
      </div>

      {/* Columna 6: Acciones (⋯) */}
      <div className="rj-row__actions">
        {showMenu ? (
          <details className="rj-card__menu rj-row__menu">
            <summary
              className="rj-card__menu-trigger rj-row__menu-trigger"
              aria-label={`Más acciones para ${j.nombre}`}
            >
              <TablerIcon name="dots" size={16} />
            </summary>
            <div className="rj-card__menu-list">
              {showEditar ? (
                <button
                  type="button"
                  className="rj-card__menu-item"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigateJugadorFicha(j.slug, { edit: true });
                  }}
                >
                  <TablerIcon name="pencil" size={16} />
                  Editar
                </button>
              ) : null}
              {showAjustePuntos ? (
                <button
                  type="button"
                  className="rj-card__menu-item"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    onAjustePuntos();
                  }}
                >
                  <TablerIcon name="adjustments" size={16} />
                  Ajustar puntos
                </button>
              ) : null}
              {canRemove ? (
                <button
                  type="button"
                  className="rj-card__menu-item rj-card__menu-item--danger"
                  disabled={deleting}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    onRemoveFromClub();
                  }}
                >
                  <TablerIcon name="trash" size={16} />
                  Quitar de este club
                </button>
              ) : canDelete ? (
                <button
                  type="button"
                  className="rj-card__menu-item rj-card__menu-item--danger"
                  disabled={deleting}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    onDelete();
                  }}
                >
                  <TablerIcon name="trash" size={16} />
                  Eliminar jugador
                </button>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>
    </div>
  );
};
