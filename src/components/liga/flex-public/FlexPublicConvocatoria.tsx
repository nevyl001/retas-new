import React, { useState } from "react";
import {
  JugadorPhotoFallback,
  RIVIERA_ISOTIPO_SRC,
} from "../../jugadores/JugadorPhotoFallback";
import { RivieraIdBadge } from "../../jugadores/RivieraIdBadge";
import { isValidRivieraId } from "../../../lib/rivieraJugadores/rivieraIdDisplay";
import "../../jugadores/riviera-jugadores.css";
import { isPhotographicSplitVsFoto } from "../jornada-public/ligaJornadaMatchNames";
import { normalizeRivieraIdLoose } from "../../../lib/retaAbierta/normalizeRivieraId";
import {
  flexConvocatoriaErrorMessage,
  joinFlexConvocatoria,
  previewFlexConvocatoriaRivieraId,
  type FlexPublicPlayerCard,
} from "../../../lib/ligaFlex/flexPublicConvocatoria";

export type FlexConvocatoriaRosterPlayer = {
  id: string;
  nombre: string;
  rivieraId: string | null;
  fotoUrl: string | null;
  rating: number | null;
};

type Props = {
  ligaNombre: string;
  club: string;
  categoria: string | null;
  jornadaNumero: number;
  jornadaId: string;
  whenLabel: string;
  minJugadores: number | null;
  maxJugadores: number | null;
  closed: boolean;
  ligaHref: string;
  shareUrl: string;
  confirmados: FlexConvocatoriaRosterPlayer[];
  onJoined: () => void;
};

const ConvocatoriaAvatar: React.FC<{ fotoUrl: string | null }> = ({
  fotoUrl,
}) => {
  const candidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl!.trim() : null;
  const [failed, setFailed] = useState(false);
  const showImg = Boolean(candidate) && !failed;

  return (
    <span className="flex-call__avatar" aria-hidden>
      {showImg ? (
        <img
          src={candidate!}
          alt=""
          onError={() => setFailed(true)}
        />
      ) : (
        <JugadorPhotoFallback variant="avatar" />
      )}
    </span>
  );
};

export const FlexPublicConvocatoria: React.FC<Props> = ({
  ligaNombre,
  club,
  categoria,
  jornadaNumero,
  jornadaId,
  whenLabel,
  minJugadores,
  maxJugadores,
  closed,
  ligaHref,
  shareUrl,
  confirmados,
  onJoined,
}) => {
  const [rivieraInput, setRivieraInput] = useState("");
  const [preview, setPreview] = useState<FlexPublicPlayerCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const [extra, setExtra] = useState<FlexConvocatoriaRosterPlayer[]>([]);

  const extraById = new Map(extra.map((player) => [player.id, player]));
  const roster = [
    ...confirmados.map((row) => {
      const local = extraById.get(row.id);
      if (!local) return row;
      return {
        ...row,
        nombre: row.nombre && row.nombre !== "Jugador" ? row.nombre : local.nombre,
        rivieraId: row.rivieraId || local.rivieraId,
        fotoUrl: row.fotoUrl || local.fotoUrl,
        rating: row.rating ?? local.rating,
      };
    }),
    ...extra.filter((player) => !confirmados.some((row) => row.id === player.id)),
  ];
  const count = roster.length;
  const cap = maxJugadores != null && maxJugadores > 0 ? maxJugadores : null;
  const cupoLleno = full || (cap != null && count >= cap);
  const formClosed = closed || cupoLleno;
  const status = closed ? "CERRADA" : cupoLleno ? "CUPO LLENO" : "CONVOCATORIA ABIERTA";
  const progress = cap ? Math.min(100, Math.round((count / cap) * 100)) : 0;
  const faltan =
    minJugadores != null && minJugadores > 0 ? Math.max(0, minJugadores - count) : null;
  const meta = [whenLabel, club, categoria?.trim() || ""]
    .filter((item) => item && item !== "Fecha por confirmar")
    .join(" · ");

  const lookup = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await previewFlexConvocatoriaRivieraId(jornadaId, rivieraInput);
    setBusy(false);
    if (!result.ok) {
      setPreview(null);
      if (result.error === "full") setFull(true);
      setError(flexConvocatoriaErrorMessage(result.error));
      return;
    }
    setPreview(result.card);
    setRivieraInput(result.card.rivieraId);
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const result = await joinFlexConvocatoria(jornadaId, preview.rivieraId);
    setBusy(false);
    if (!result.ok) {
      if (result.error === "full") setFull(true);
      if (result.error === "already_registered") setPreview(null);
      setError(flexConvocatoriaErrorMessage(result.error));
      return;
    }
    setExtra((current) => [
      ...current,
      {
        id: result.card.jugadorId,
        nombre: result.card.nombre,
        rivieraId: result.card.rivieraId,
        fotoUrl: result.card.fotoUrl,
        rating: result.card.rating,
      },
    ]);
    setJoinedId(result.card.jugadorId);
    setPreview(null);
    setRivieraInput("");
    setSuccess(`${result.card.nombre} ya tiene lugar en esta jornada.`);
    onJoined();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("No se pudo copiar el enlace.");
    }
  };

  return (
    <div className="flex-call">
      <header className="flex-call__bar">
        <a href={ligaHref}>← Ver liga y tabla</a>
        <span className="flex-call__brand">
          <img src={RIVIERA_ISOTIPO_SRC} alt="" />
          Riviera Open
        </span>
      </header>

      <section className="flex-call__hero">
        <p className={`flex-call__eyebrow is-${closed ? "closed" : cupoLleno ? "full" : "open"}`}>
          <span aria-hidden />
          {status} · Jornada {jornadaNumero}
        </p>
        <h1>{ligaNombre}</h1>
        {meta ? <p className="flex-call__meta">{meta}</p> : null}
        <p className="flex-call__lead">Asegura tu lugar ingresando tu Riviera ID.</p>
      </section>

      <div className="flex-call__grid">
        <section className="flex-call__card" aria-label="Confirma tu lugar">
          <div className="flex-call__card-head">
            <h2>Confirma tu lugar</h2>
            <strong>{cap != null ? `${count} / ${cap}` : `${count} confirmados`}</strong>
          </div>
          {cap != null ? (
            <div className="flex-call__meter" aria-hidden>
              <span style={{ width: `${progress}%` }} />
            </div>
          ) : null}
          {faltan != null ? (
            <p className="flex-call__min">
              {faltan === 0
                ? "Jornada confirmada"
                : `Mín. ${minJugadores} jugadores · Faltan ${faltan} para abrir jornada`}
            </p>
          ) : null}

          {formClosed ? (
            <p className="flex-call__closed" role="status">
              {closed
                ? "La convocatoria de esta jornada ya cerró."
                : "El cupo de esta jornada ya está lleno."}
            </p>
          ) : preview ? (
            <div className="flex-call__preview">
              <ConvocatoriaAvatar fotoUrl={preview.fotoUrl} />
              <div>
                <strong>{preview.nombre}</strong>
                <RivieraIdBadge rivieraId={preview.rivieraId} embedded />
              </div>
              {error ? <p className="flex-call__error" role="alert">{error}</p> : null}
              <button type="button" className="flex-call__cta" disabled={busy} onClick={() => void confirm()}>
                {busy ? "Confirmando…" : "Confirmar asistencia"}
              </button>
              <button
                type="button"
                className="is-quiet"
                onClick={() => {
                  setPreview(null);
                  setError(null);
                }}
              >
                Cambiar
              </button>
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void lookup();
              }}
            >
              <label htmlFor="flex-call-riviera">Riviera ID</label>
              <input
                id="flex-call-riviera"
                value={rivieraInput}
                placeholder="Ej. RIV-00000630"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  const next = event.target.value.toUpperCase();
                  const normalized = normalizeRivieraIdLoose(next);
                  setRivieraInput(normalized ?? next);
                  setError(null);
                }}
              />
              {error ? <p className="flex-call__error" role="alert">{error}</p> : null}
              {success ? <p className="flex-call__ok" role="status">{success}</p> : null}
              <button
                type="submit"
                className="flex-call__cta"
                disabled={busy || rivieraInput.trim().length === 0}
              >
                {busy ? "Buscando…" : "Continuar"}
              </button>
            </form>
          )}
          <button type="button" className="flex-call__copy" onClick={() => void copyLink()}>
            {copied ? "✓ Copiado" : "Copiar enlace"}
          </button>
          <p className="flex-call__live" aria-live="polite">
            {copied ? "Enlace copiado" : ""}
          </p>
        </section>

        <section className="flex-call__roster" aria-label="Confirmados">
          <header>
            <h2>Confirmados</h2>
            <span>{cap != null ? `${count} de ${cap}` : `${count} plazas`}</span>
          </header>
          {roster.length === 0 ? (
            <div className="flex-call__empty">
              <img src={RIVIERA_ISOTIPO_SRC} alt="" />
              <strong>Aún no hay confirmados</strong>
              <p>Sé el primero en apartar tu lugar.</p>
            </div>
          ) : (
            <ol>
              {roster.map((player, index) => (
                <li key={player.id} className={player.id === joinedId ? "is-new" : undefined}>
                  <span className="flex-call__order">{String(index + 1).padStart(2, "0")}</span>
                  <ConvocatoriaAvatar fotoUrl={player.fotoUrl} />
                  <div>
                    <strong>{player.nombre}</strong>
                    {player.rivieraId ? (
                      isValidRivieraId(player.rivieraId) ? (
                        <RivieraIdBadge rivieraId={player.rivieraId} embedded />
                      ) : (
                        <small>{player.rivieraId}</small>
                      )
                    ) : null}
                  </div>
                  <em>
                    {player.rating != null
                      ? player.rating.toFixed(2)
                      : "Confirmado"}
                  </em>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
};
