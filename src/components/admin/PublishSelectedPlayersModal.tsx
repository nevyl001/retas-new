import React from "react";
import type {
  PublicacionSeleccionItem,
  PublicacionSeleccionPlan,
} from "../../lib/admin/publicacionOficial";
import "./GrantPlayerAccessModal.css";

interface PublishSelectedPlayersModalProps {
  open: boolean;
  plan: PublicacionSeleccionPlan;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: (
    frozenElegibles: PublicacionSeleccionItem[],
    preOmitidosCount: number
  ) => void | Promise<void>;
}

export const PublishSelectedPlayersModal: React.FC<
  PublishSelectedPlayersModalProps
> = ({ open, plan, submitting, onCancel, onConfirm }) => {
  if (!open) return null;

  const preOmitidosCount = plan.yaPublicados.length + plan.noElegibles.length;

  const handleConfirm = () => {
    if (submitting || !plan.canConfirm) return;
    // Copia fija de los IDs incluidos en esta confirmación.
    const frozenElegibles = plan.elegibles.map((item) => ({ ...item }));
    void onConfirm(frozenElegibles, preOmitidosCount);
  };

  return (
    <div
      className="grant-access-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-selected-title"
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
          <h2 id="publish-selected-title">Publicar en el sitio oficial</h2>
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
          Se publicará únicamente la selección confirmada ({plan.items.length}{" "}
          {plan.items.length === 1 ? "jugador seleccionado" : "jugadores seleccionados"}
          ): <strong>{plan.elegibles.length}</strong> por publicar
          {plan.yaPublicados.length > 0
            ? ` · ${plan.yaPublicados.length} ya ${
                plan.yaPublicados.length === 1 ? "publicado" : "publicados"
              }`
            : ""}
          {plan.noElegibles.length > 0
            ? ` · ${plan.noElegibles.length} no ${
                plan.noElegibles.length === 1 ? "elegible" : "elegibles"
              }`
            : ""}
          .
        </p>

        {plan.fueraDeFiltroCount > 0 ? (
          <p className="account-controls__publish-modal-note">
            Incluye {plan.fueraDeFiltroCount}{" "}
            {plan.fueraDeFiltroCount === 1
              ? "jugador seleccionado fuera del filtro visible"
              : "jugadores seleccionados fuera del filtro visible"}
            .
          </p>
        ) : null}

        <ul
          className="account-controls__publish-modal-list"
          aria-label="Jugadores incluidos en la publicación"
        >
          {plan.items.map((item) => (
            <li
              key={item.jugadorId}
              className={`account-controls__publish-modal-item account-controls__publish-modal-item--${item.categoria}`}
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
                      Cedido
                    </span>
                  ) : null}
                  <span
                    className={`account-controls__publish-badge account-controls__publish-badge--${item.categoria}`}
                  >
                    {item.categoria === "elegible"
                      ? "Por publicar"
                      : item.categoria === "ya_publicado"
                        ? "Ya publicado"
                        : "No elegible"}
                  </span>
                </div>
              </div>
              <p className="account-controls__publish-modal-reason">
                {item.motivo}
              </p>
            </li>
          ))}
        </ul>

        {!plan.canConfirm ? (
          <p className="account-controls__publish-modal-empty">
            No queda ningún jugador elegible por publicar en esta selección.
          </p>
        ) : null}

        <footer className="grant-access-modal__footer">
          <button
            type="button"
            className="grant-access-modal__btn grant-access-modal__btn--ghost"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="grant-access-modal__btn grant-access-modal__btn--primary"
            onClick={handleConfirm}
            disabled={submitting || !plan.canConfirm}
          >
            {submitting
              ? "Publicando…"
              : `Publicar en el sitio oficial (${plan.elegibles.length})`}
          </button>
        </footer>
      </div>
    </div>
  );
};
