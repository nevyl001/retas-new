import React, { useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { navigateAppTo } from "../../lib/appRouting";
import { PadelCourtIllustration } from "./PadelCourtIllustration";
import "./PublicRivieraIdLanding.css";

const NOT_FOUND_MESSAGE =
  "No encontramos un perfil público con ese Riviera ID";
const CONNECTION_ERROR_MESSAGE =
  "No pudimos conectarnos para consultar ese Riviera ID. Verifica tu conexión e intenta nuevamente.";

export function normalizeRivieraIdInput(raw: string): string {
  return raw.trim().toUpperCase();
}

export const PublicRivieraIdLanding: React.FC = () => {
  const [rivieraIdInput, setRivieraIdInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    const normalized = normalizeRivieraIdInput(rivieraIdInput);
    if (!normalized) {
      setErrorMessage(NOT_FOUND_MESSAGE);
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      // Misma resolución que la ficha pública: identidad activa por Riviera ID.
      // No exige visible_publico (eso solo afecta listados/ranking).
      const { data, error } = await supabase.rpc(
        "resolve_public_player_identity",
        { p_jugador_id: null, p_riviera_id: normalized }
      );

      if (error) {
        setErrorMessage(CONNECTION_ERROR_MESSAGE);
        setLoading(false);
        return;
      }

      const rows = Array.isArray(data) ? data : [];
      const first = rows[0] as
        | {
            canonical_jugador_id?: unknown;
            anchor_jugador_id?: unknown;
          }
        | undefined;
      const jugadorId = String(
        first?.canonical_jugador_id ?? first?.anchor_jugador_id ?? ""
      ).trim();
      if (!jugadorId) {
        setErrorMessage(NOT_FOUND_MESSAGE);
        setLoading(false);
        return;
      }

      navigateAppTo(`/ranking/jugador/${encodeURIComponent(normalized)}`);
    } catch {
      setErrorMessage(CONNECTION_ERROR_MESSAGE);
      setLoading(false);
    }
  };

  return (
    <main className="rpl-page">
      <div className="rpl-shell">
        <section className="rpl-content" aria-labelledby="rpl-heading">
          <div className="rpl-brand-block">
            <img
              src="/logo-riviera.png"
              alt="Riviera Open"
              className="rpl-logo"
              width={52}
              height={52}
            />

            <header className="rpl-header">
              <h1 id="rpl-heading" className="rpl-title">
                Riviera Open
              </h1>
              <p className="rpl-subtitle">
                Ingresa tu Riviera ID para consultar tu perfil y tu ranking.
              </p>
            </header>
          </div>

          <form className="rpl-form" onSubmit={handleSubmit} noValidate>
            <div className="rpl-field">
              <label className="rpl-label" htmlFor="riviera-id-input">
                Riviera ID
              </label>
              <input
                id="riviera-id-input"
                name="rivieraId"
                type="text"
                className="rpl-input"
                value={rivieraIdInput}
                onChange={(e) => {
                  setRivieraIdInput(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="RIV-00000011"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                disabled={loading}
                aria-invalid={errorMessage ? "true" : "false"}
                aria-describedby={errorMessage ? "riviera-id-error" : undefined}
              />

              {errorMessage && (
                <p
                  id="riviera-id-error"
                  className="rpl-error"
                  role="alert"
                >
                  {errorMessage}
                </p>
              )}
            </div>

            <button
              type="submit"
              className="rpl-submit"
              disabled={loading}
            >
              {loading ? "Consultando…" : "Ver mi perfil"}
            </button>
          </form>
        </section>

        <div className="rpl-visual">
          <PadelCourtIllustration />
        </div>
      </div>
    </main>
  );
};
