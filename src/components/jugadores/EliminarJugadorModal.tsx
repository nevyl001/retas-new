import React from "react";
import { Button } from "../ui/Button";

export type EliminarJugadorModalMode = "delete" | "remove";

export interface EliminarJugadorModalProps {
  open: boolean;
  mode: EliminarJugadorModalMode;
  jugadorNombre: string;
  clubNombre: string;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const EliminarJugadorModal: React.FC<EliminarJugadorModalProps> = ({
  open,
  mode,
  jugadorNombre,
  clubNombre,
  submitting,
  error,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;

  const isRemove = mode === "remove";
  const clubDisplay = clubNombre.trim() || "este club";
  const title = isRemove
    ? `¿Quitar a ${jugadorNombre} de ${clubDisplay}?`
    : `¿Eliminar a ${jugadorNombre} de ${clubDisplay}?`;

  const description = isRemove
    ? "Solo se retirará su vínculo local con este club. El club de origen conservará su ficha, Riviera ID e historial deportivo."
    : "El jugador dejará de aparecer en el directorio activo del club. Sus compañeros y rivales conservarán sus partidos, resultados y puntos.";

  const confirmLabel = submitting
    ? isRemove
      ? "Quitando…"
      : "Eliminando…"
    : error
      ? "Reintentar"
      : isRemove
        ? "Quitar de este club"
        : "Eliminar jugador";

  return (
    <div
      className="rj-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!submitting) onCancel();
      }}
    >
      <div
        className="rj-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rj-delete-player-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="rj-delete-player-title">{title}</h2>
        <p className="rj-modal__sub">{description}</p>

        {error ? (
          <p className="rj-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="rj-modal__actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={onCancel}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={submitting}
            disabled={submitting}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
