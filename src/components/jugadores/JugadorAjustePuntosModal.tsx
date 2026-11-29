import React, { useEffect, useRef, useState } from "react";
import { adjustRankingPuntosManual } from "../../lib/rivieraJugadores/rivieraJugadoresService";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

interface JugadorAjustePuntosModalProps {
  open: boolean;
  jugador: RivieraJugadorWithStats | null;
  organizadorId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const JugadorAjustePuntosModal: React.FC<JugadorAjustePuntosModalProps> = ({
  open,
  jugador,
  organizadorId,
  onClose,
  onSaved,
}) => {
  const [delta, setDelta] = useState("");
  const [motivo, setMotivo] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const operationIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setDelta("");
      setMotivo("");
      setError(null);
      savingRef.current = false;
      operationIdRef.current = null;
    }
  }, [open, jugador?.id]);

  if (!open || !jugador) return null;

  const puntosActuales = jugador.stats?.puntos_totales ?? 0;
  const deltaNum = delta.trim() === "" ? null : Number(delta);
  const deltaValid =
    deltaNum !== null && Number.isFinite(deltaNum) && Math.trunc(deltaNum) !== 0;
  const puntosNuevos =
    deltaValid && deltaNum !== null
      ? puntosActuales + Math.trunc(deltaNum)
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    if (!deltaValid || deltaNum === null) {
      setError("Escribe un número distinto de cero (positivo suma, negativo resta).");
      return;
    }
    if (motivo.trim().length < 3) {
      setError(
        "Indica el motivo del ajuste (mínimo 3 caracteres) para que el jugador lo vea en su historial."
      );
      return;
    }
    if (!operationIdRef.current) {
      operationIdRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `ajuste-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await adjustRankingPuntosManual(
        organizadorId,
        jugador.id,
        Math.trunc(deltaNum),
        motivo.trim(),
        { operationId: operationIdRef.current }
      );
      operationIdRef.current = null;
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo guardar el ajuste"
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="rj-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="rj-modal"
        role="dialog"
        aria-labelledby="rj-ajuste-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="rj-ajuste-title">Ajustar puntos</h2>
        <p className="rj-modal__sub">{jugador.nombre}</p>
        <p className="rj-ajuste-actual">
          Puntos actuales:{" "}
          <strong>{puntosActuales.toLocaleString("es-MX")}</strong>
        </p>
        <form onSubmit={handleSubmit}>
          <div className="rj-field">
            <label htmlFor="rj-ajuste-delta">Puntos a sumar o restar</label>
            <input
              id="rj-ajuste-delta"
              type="number"
              step={1}
              value={delta}
              onChange={(e) => {
                setDelta(e.target.value);
                operationIdRef.current = null;
              }}
              placeholder="Ej. 50 o -20"
              autoFocus
              required
            />
            <p className="rj-field__hint">
              Número positivo suma; negativo resta del ranking.
            </p>
          </div>
          {puntosNuevos !== null && (
            <p className="rj-ajuste-preview">
              Nuevo total:{" "}
              <strong>{Math.max(0, puntosNuevos).toLocaleString("es-MX")}</strong>{" "}
              pts
            </p>
          )}
          <div className="rj-field">
            <label htmlFor="rj-ajuste-motivo">Motivo (visible al jugador)</label>
            <input
              id="rj-ajuste-motivo"
              value={motivo}
              onChange={(e) => {
                setMotivo(e.target.value);
                operationIdRef.current = null;
              }}
              placeholder="Ej. Corrección por error de captura"
              maxLength={120}
              required
            />
            <p className="rj-field__hint">
              El jugador verá este motivo en su historial de carrera.
            </p>
          </div>
          {error && (
            <p style={{ color: "#ff3b30", fontSize: "0.8125rem" }}>{error}</p>
          )}
          <div className="rj-modal__actions">
            <button
              type="button"
              className="rj-btn rj-btn--ghost"
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rj-btn rj-btn--primary"
              disabled={saving || !deltaValid}
            >
              {saving ? "Guardando…" : "Aplicar ajuste"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
