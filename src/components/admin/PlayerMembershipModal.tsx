import React, { useEffect } from "react";
import { MembershipFocus } from "../wallet/MembershipAdmin";
import "../wallet/wallet.css";
import "./PlayerAccessListModal.css";

interface PlayerMembershipModalProps {
  rivieraId: string;
  jugadorNombre: string;
  onClose: () => void;
  onChanged: () => void;
}

const PlayerMembershipModal: React.FC<PlayerMembershipModalProps> = ({
  rivieraId,
  jugadorNombre,
  onClose,
  onChanged,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="player-access-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-membership-title"
    >
      <button
        type="button"
        className="player-access-modal__backdrop"
        aria-label="Cerrar"
        onClick={onClose}
      />
      <div className="player-access-modal__panel">
        <header className="player-access-modal__header">
          <div>
            <h2 id="player-membership-title">Membresía</h2>
            <p className="player-access-modal__subtitle">
              {jugadorNombre} · {rivieraId}
            </p>
          </div>
          <button
            type="button"
            className="player-access-modal__close"
            aria-label="Cerrar"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="player-access-modal__list player-membership-modal__body rid-wallet rid-wallet--admin">
          <div className="rm">
            <MembershipFocus rid={rivieraId} onChanged={onChanged} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default PlayerMembershipModal;
