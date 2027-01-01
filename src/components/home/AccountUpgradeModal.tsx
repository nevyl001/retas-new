import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import type { GameModeId } from "./gameModesConfig";
import {
  UPGRADE_MODULE_DETAILS,
  type AccountPlanSummary,
} from "../../lib/admin/accountPlan";
import { buildAccountUpgradeWhatsAppUrl } from "./unlockGameModesWhatsApp";
import { TablerIcon } from "../ui/TablerIcon";
import "./account-upgrade-modal.css";

interface AccountUpgradeModalProps {
  open: boolean;
  onClose: () => void;
  clubName: string;
  email?: string | null;
  planSummary: AccountPlanSummary;
  focusModeId?: GameModeId | null;
}

export const AccountUpgradeModal: React.FC<AccountUpgradeModalProps> = ({
  open,
  onClose,
  clubName,
  email,
  planSummary,
  focusModeId = null,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const focusedModule = focusModeId ? UPGRADE_MODULE_DETAILS[focusModeId] : null;
  const whatsappUrl = buildAccountUpgradeWhatsAppUrl({
    clubName,
    email,
    planTier: planSummary.tierLabel,
    moduleTitle: focusedModule?.title ?? null,
  });

  const modalContent = (
    <div
      className="ops-upgrade-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="ops-upgrade-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ops-upgrade-modal-title"
      >
        <div className="ops-upgrade-dialog__head">
          <div className="ops-upgrade-dialog__eyebrow-row">
            <span className="ops-upgrade-dialog__pill">
              <TablerIcon name="lock" size={12} />
              <span>{focusedModule ? "Upgrade" : `Plan ${planSummary.tierLabel}`}</span>
            </span>
            <span className="ops-upgrade-dialog__account">{clubName}</span>
          </div>
          <button
            type="button"
            className="ops-upgrade-dialog__close"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <TablerIcon name="x" size={18} />
          </button>
        </div>

        <h2 id="ops-upgrade-modal-title" className="ops-upgrade-dialog__title">
          {focusedModule
            ? `Activar ${focusedModule.title}`
            : "Plan y upgrades de la cuenta"}
        </h2>

        <p className="ops-upgrade-dialog__subtitle">
          {focusedModule
            ? focusedModule.tagline
            : `Tu cuenta opera actualmente en el plan ${planSummary.tierLabel} con ${planSummary.activeCount} de ${planSummary.totalCount} módulos activos.`}
        </p>

        {focusedModule ? (
          <div className="ops-upgrade-dialog__panel">
            <span className="ops-upgrade-dialog__panel-label">
              Qué desbloquea en tu cuenta
            </span>
            <ul className="ops-upgrade-dialog__list">
              {focusedModule.highlights.map((item) => (
                <li key={item}>
                  <TablerIcon name="check" size={15} className="ops-upgrade-dialog__check" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="ops-upgrade-dialog__modules">
            <div className="ops-upgrade-dialog__summary-bar">
              <span>Módulos habilitados</span>
              <strong className="ops-tabular">
                {planSummary.activeCount} / {planSummary.totalCount}
              </strong>
            </div>

            {planSummary.lockedModes.length > 0 ? (
              <div className="ops-upgrade-dialog__group">
                <span className="ops-upgrade-dialog__panel-label">
                  Disponibles para activar
                </span>
                <ul className="ops-upgrade-dialog__mode-list">
                  {planSummary.lockedModes.map((mode) => {
                    const detail = UPGRADE_MODULE_DETAILS[mode.id];
                    const modeUrl = buildAccountUpgradeWhatsAppUrl({
                      clubName,
                      email,
                      planTier: planSummary.tierLabel,
                      moduleTitle: detail.title,
                    });
                    return (
                      <li key={mode.id} className="ops-upgrade-dialog__mode-item is-locked">
                        <div className="ops-upgrade-dialog__mode-info">
                          <span className="ops-upgrade-dialog__mode-name">{detail.title}</span>
                          <span className="ops-upgrade-dialog__mode-desc">{mode.description}</span>
                        </div>
                        <a
                          href={modeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ops-upgrade-dialog__mode-action"
                        >
                          <TablerIcon name="lock" size={12} />
                          <span>Activar</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <div className="ops-upgrade-dialog__all-active">
                <TablerIcon name="circle-check" size={16} />
                <span>Todos los modos de juego están activos en esta cuenta.</span>
              </div>
            )}

            <div className="ops-upgrade-dialog__group">
              <span className="ops-upgrade-dialog__panel-label">Activos en tu plan</span>
              <div className="ops-upgrade-dialog__chips">
                {planSummary.activeModes.map((mode) => (
                  <span key={mode.id} className="ops-upgrade-dialog__chip">
                    <span className="ops-upgrade-dialog__chip-dot" aria-hidden />
                    {mode.title}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        <dl className="ops-upgrade-dialog__meta">
          <div>
            <dt>Club</dt>
            <dd>{clubName}</dd>
          </div>
          {email ? (
            <div>
              <dt>Correo</dt>
              <dd>{email}</dd>
            </div>
          ) : null}
          <div>
            <dt>Plan vigente</dt>
            <dd className="ops-tabular">{planSummary.tierLabel}</dd>
          </div>
        </dl>

        <div className="ops-upgrade-dialog__actions">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ops-upgrade-dialog__cta"
          >
            <TablerIcon name="brand-whatsapp" size={17} />
            <span>
              {focusedModule
                ? `Solicitar ${focusedModule.title} por WhatsApp`
                : "Gestionar upgrade por WhatsApp"}
            </span>
          </a>
          <button
            type="button"
            className="ops-upgrade-dialog__secondary"
            onClick={onClose}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined" || !document.body) {
    return modalContent;
  }

  return createPortal(modalContent, document.body);
};
