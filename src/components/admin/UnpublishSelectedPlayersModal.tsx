import React from "react";
import type {
  RetiroSeleccionItem,
  RetiroSeleccionPlan,
} from "../../lib/admin/publicacionOficial";
import "./GrantPlayerAccessModal.css";

interface UnpublishSelectedPlayersModalProps {
  open: boolean;
  plan: RetiroSeleccionPlan;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: (frozenRetirables: RetiroSeleccionItem[]) => void | Promise<void>;
}

export const UnpublishSelectedPlayersModal: React.FC<
  UnpublishSelectedPlayersModalProps
> = ({ open, plan, submitting, onCancel, onConfirm }) => {
  if (!open) return null;

  const total = plan.retirables.length;

  const handleConfirmClick = () => {
    if (submitting || !plan.canConfirm) return;
    const frozenRetirables = plan.retirables.map((item) => ({
      ...item,
      rowIds: [...item.rowIds],
    }));
    void onConfirm(frozenRetirables);
  };

  return (
    <div
      className="grant-access-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unpublish-selected-title"
    >
      <button
        type="button"
        className="grant-access-modal__backdrop"
        aria-label="Cerrar"
        onClick={() => {
          if (!submitting) onCancel();
        }}
        disabled={submitting}
      />
      <div className="grant-access-modal__panel account-controls__publish-modal-panel">
        <header className="grant-access-modal__header">
          <h2 id="unpublish-selected-title">Quitar del sitio oficial</h2>
          <button
            type="button"
            className="grant-access-modal__close"
            onClick={onCancel}
            disabled={submitting}
            aria-label="Cerrar confirmación"
          >
            ×
          </button>
        </header>

        <p className="grant-access-modal__intro">
          Estos jugadores dejarán de aparecer en el directorio del sitio oficial.
          Conservarán su cuenta, acceso, puntos, ranking e historial.
        </p>

        <p className="account-controls__publish-modal-note">
          Se retirará la publicación oficial de{" "}
          <strong>
            {total} {total === 1 ? "jugador" : "jugadores"}
          </strong>
          {plan.fueraDeFiltroCount > 0
            ? ` (incluye ${plan.fueraDeFiltroCount} fuera del filtro actual)`
            : ""}
          .
        </p>

        <ul className="account-controls__publish-modal-list">
          {plan.retirables.map((item) => (
            <li
              key={item.identityKey}
              className="account-controls__publish-modal-item account-controls__publish-list-item--unpublish"
            >
              <div className="account-controls__publish-modal-item-top">
                <div className="account-controls__publish-modal-identity">
                  <span className="account-controls__publish-modal-name">
                    {item.nombre}
                  </span>
                  <span className="account-controls__publish-modal-id">
                    {item.rivieraId ?? "Sin Riviera ID"}
                  </span>
                </div>
                <div className="account-controls__publish-modal-badges">
                  {item.fueraDeFiltro ? (
                    <span className="account-controls__publish-badge account-controls__publish-badge--filter">
                      Fuera del filtro
                    </span>
                  ) : null}
                  {item.esCedido ? (
                    <span className="account-controls__publish-badge account-controls__publish-badge--muted">
                      Cedido{item.origenNombre ? ` · ${item.origenNombre}` : ""}
                    </span>
                  ) : null}
                </div>
              </div>
              <p className="account-controls__publish-modal-reason">
                {item.motivo}
              </p>
            </li>
          ))}
        </ul>

        <div className="grant-access-modal__actions">
          <button
            type="button"
            className="account-controls__btn account-controls__btn--ghost"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="account-controls__btn account-controls__btn--unpublish"
            onClick={handleConfirmClick}
            disabled={submitting || !plan.canConfirm}
          >
            {submitting ? "Quitando…" : "Quitar del sitio oficial"}
          </button>
        </div>
      </div>
    </div>
  );
};
