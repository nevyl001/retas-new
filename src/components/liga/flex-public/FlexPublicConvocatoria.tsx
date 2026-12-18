import React, { useEffect, useRef, useState } from "react";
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

const CalendarIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect x="3" y="4" width="18" height="18" rx="2" />
    <path d="M16 2v4M8 2v4M3 10h18" />
  </svg>
);

const MapPinIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" />
    <circle cx="12" cy="10" r="3" />
  </svg>
);

const CopyIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

const ShareIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
    <polyline points="16 6 12 2 8 6" />
    <line x1="12" x2="12" y1="2" y2="15" />
  </svg>
);

const CheckIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

const IdCardIcon: React.FC = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect width="20" height="14" x="2" y="5" rx="2" />
    <circle cx="8" cy="12" r="2" />
    <path d="M14 10h4M14 14h2" />
  </svg>
);

const ArrowRightIcon: React.FC = () => (
  <svg
    className="flex-call__cta-arrow"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </svg>
);

const AlertIcon: React.FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <circle cx="12" cy="12" r="10" />
    <line x1="12" x2="12" y1="8" y2="12" />
    <line x1="12" x2="12.01" y1="16" y2="16" />
  </svg>
);

const ConvocatoriaAvatar: React.FC<{
  fotoUrl: string | null;
  size?: "sm" | "md";
}> = ({ fotoUrl, size = "sm" }) => {
  const candidate = isPhotographicSplitVsFoto(fotoUrl) ? fotoUrl!.trim() : null;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [candidate]);

  const showImg = Boolean(candidate) && !failed;

  return (
    <span
      className={`flex-call__avatar flex-call__avatar--${size}`}
      aria-hidden
    >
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
  const [errorTone, setErrorTone] = useState<"warn" | "danger">("danger");
  const [success, setSuccess] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const [extra, setExtra] = useState<FlexConvocatoriaRosterPlayer[]>([]);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const extraById = new Map(extra.map((player) => [player.id, player]));
  const roster = [
    ...confirmados.map((row) => {
      const local = extraById.get(row.id);
      if (!local) return row;
      return {
        ...row,
        nombre:
          row.nombre && row.nombre !== "Jugador" ? row.nombre : local.nombre,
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
  const statusTone = closed ? "closed" : cupoLleno ? "full" : "open";
  const status = closed
    ? "CERRADA"
    : cupoLleno
      ? "CUPO LLENO"
      : "CONVOCATORIA ABIERTA";
  const progress = cap ? Math.min(100, Math.round((count / cap) * 100)) : 0;
  const minRatio =
    cap != null && minJugadores != null && minJugadores > 0 && minJugadores < cap
      ? Math.min(100, Math.max(0, (minJugadores / cap) * 100))
      : null;
  const faltan =
    minJugadores != null && minJugadores > 0
      ? Math.max(0, minJugadores - count)
      : null;
  const available = cap != null ? Math.max(0, cap - count) : null;
  const confirmedList = cap != null ? roster.slice(0, cap) : roster;
  const waitlistList = cap != null && roster.length > cap ? roster.slice(cap) : [];
  const hasWhen = Boolean(whenLabel && whenLabel !== "Fecha por confirmar");
  const cleanCategoria = categoria?.trim() || "";
  const cleanClub = club.trim();
  const emptyPreviewSlots =
    cap != null ? Math.min(6, cap) : 6;

  const showError = (message: string, tone: "warn" | "danger") => {
    setErrorTone(tone);
    setError(message);
  };

  const lookup = async () => {
    const trimmed = rivieraInput.trim();
    if (!trimmed) {
      setSuccess(null);
      showError(
        "Escribe tu Riviera ID para continuar. Ejemplo: RIV-00000630.",
        "warn"
      );
      return;
    }

    setBusy(true);
    setError(null);
    setSuccess(null);
    const result = await previewFlexConvocatoriaRivieraId(jornadaId, trimmed);
    setBusy(false);
    if (!result.ok) {
      setPreview(null);
      if (result.error === "full") setFull(true);
      showError(
        flexConvocatoriaErrorMessage(result.error),
        result.error === "invalid_riviera_id" ? "warn" : "danger"
      );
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
      showError(flexConvocatoriaErrorMessage(result.error), "danger");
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

  const markCopied = () => {
    setCopied(true);
    if (copyTimerRef.current != null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  const shareOrCopy = async () => {
    if (canNativeShare) {
      try {
        await navigator.share({
          title: `${ligaNombre} · Jornada ${jornadaNumero}`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      markCopied();
    } catch {
      showError("No se pudo copiar el enlace.", "warn");
    }
  };

  const renderRosterRow = (
    player: FlexConvocatoriaRosterPlayer,
    orderNumber: number,
    isWaitlist = false
  ) => (
    <li
      key={player.id}
      className={[
        "flex-call__roster-row",
        player.id === joinedId ? "is-new" : "",
        isWaitlist ? "is-waitlist" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="flex-call__order">
        {String(orderNumber).padStart(2, "0")}
      </span>
      <ConvocatoriaAvatar fotoUrl={player.fotoUrl} size="sm" />
      <div className="flex-call__player">
        <strong>{player.nombre}</strong>
        {player.rivieraId ? (
          isValidRivieraId(player.rivieraId) ? (
            <RivieraIdBadge rivieraId={player.rivieraId} embedded />
          ) : (
            <small>{player.rivieraId}</small>
          )
        ) : null}
      </div>
      <div className="flex-call__roster-meta">
        {player.rating != null ? (
          <em className="flex-call__rating">{player.rating.toFixed(2)}</em>
        ) : (
          <span className={`flex-call__status-pill${isWaitlist ? " is-waitlist" : ""}`}>
            {isWaitlist ? "Espera" : "Confirmado"}
          </span>
        )}
        {player.rating != null ? (
          <span
            className={`flex-call__status-dot${isWaitlist ? " is-waitlist" : ""}`}
            aria-hidden
          />
        ) : null}
      </div>
    </li>
  );

  return (
    <div className="flex-call">
      <header className="flex-call__bar">
        <a className="flex-call__back" href={ligaHref}>
          ← Ver liga y tabla
        </a>
        <div className="flex-call__bar-right">
          <button
            type="button"
            className={`flex-call__share${copied ? " is-copied" : ""}`}
            onClick={() => void shareOrCopy()}
          >
            {copied ? (
              <CheckIcon />
            ) : canNativeShare ? (
              <ShareIcon />
            ) : (
              <CopyIcon />
            )}
            <span>
              {copied ? "Copiado" : canNativeShare ? "Compartir" : "Copiar"}
            </span>
          </button>
          <span className="flex-call__live" aria-live="polite">
            {copied ? "Enlace copiado" : ""}
          </span>
          <span className="flex-call__brand" aria-label="Riviera Open">
            <img src={RIVIERA_ISOTIPO_SRC} alt="" />
            <span className="flex-call__brand-label">Riviera Open</span>
          </span>
        </div>
      </header>

      <section className="flex-call__hero">
        <p className={`flex-call__eyebrow is-${statusTone}`}>
          <span className="flex-call__eyebrow-dot" aria-hidden />
          <span>
            {status} · Jornada {jornadaNumero}
          </span>
        </p>
        <h1>{ligaNombre}</h1>
        {hasWhen || cleanClub || cleanCategoria ? (
          <div className="flex-call__meta-row">
            {hasWhen ? (
              <span className="flex-call__meta-item">
                <CalendarIcon />
                <span>{whenLabel}</span>
              </span>
            ) : null}
            {cleanClub ? (
              <span className="flex-call__meta-item">
                <MapPinIcon />
                <span>{cleanClub}</span>
              </span>
            ) : null}
            {cleanCategoria ? (
              <span className="flex-call__meta-chip">{cleanCategoria}</span>
            ) : null}
          </div>
        ) : null}
        <p className="flex-call__lead">
          Cada partido suma en tu tabla de liga, ranking del club y nivel oficial.
        </p>
      </section>

      <div className="flex-call__grid">
        <section className="flex-call__card" aria-label="Confirma tu lugar">
          <div className="flex-call__card-head">
            <h2>Confirma tu lugar</h2>
            {cap != null ? (
              <span className="flex-call__counter">
                {count} <small>/ {cap}</small>
              </span>
            ) : (
              <span className="flex-call__counter-text">
                {count} confirmados
              </span>
            )}
          </div>

          {cap != null ? (
            <div className="flex-call__meter" aria-hidden>
              <span
                className={`flex-call__meter-fill${progress > 0 ? " is-active" : ""}`}
                style={{ width: `${progress}%` }}
              />
              {minRatio != null ? (
                <span
                  className="flex-call__meter-min"
                  style={{ left: `${minRatio}%` }}
                />
              ) : null}
            </div>
          ) : null}

          {cupoLleno ? (
            <p className="flex-call__min is-full">
              <span className="flex-call__min-dot" aria-hidden />
              Cupo lleno
            </p>
          ) : faltan != null ? (
            <p className={`flex-call__min${faltan === 0 ? " is-confirmed" : ""}`}>
              {faltan === 0 ? (
                <>
                  <span className="flex-call__min-dot" aria-hidden />
                  Jornada confirmada
                </>
              ) : (
                <>
                  Mín. <strong>{minJugadores}</strong> para abrir · Faltan{" "}
                  <strong>{faltan}</strong>{" "}
                  {faltan === 1 ? "lugar" : "lugares"}
                </>
              )}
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
              <div className="flex-call__pass">
                <ConvocatoriaAvatar fotoUrl={preview.fotoUrl} size="md" />
                <div className="flex-call__pass-info">
                  <strong>{preview.nombre}</strong>
                  <RivieraIdBadge rivieraId={preview.rivieraId} embedded />
                </div>
                {preview.rating != null ? (
                  <span className="flex-call__pass-rating">
                    {preview.rating.toFixed(2)}
                  </span>
                ) : null}
              </div>
              {error ? (
                <p
                  className={`flex-call__error is-${errorTone}`}
                  role="alert"
                >
                  <AlertIcon />
                  <span>{error}</span>
                </p>
              ) : null}
              <button
                type="button"
                className="flex-call__cta"
                disabled={busy}
                onClick={() => void confirm()}
              >
                <span>{busy ? "Confirmando…" : "Confirmar asistencia"}</span>
                {!busy ? <ArrowRightIcon /> : null}
              </button>
              <button
                type="button"
                className="flex-call__quiet"
                onClick={() => {
                  setPreview(null);
                  setError(null);
                }}
              >
                Cambiar ID
              </button>
            </div>
          ) : (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void lookup();
              }}
            >
              <div className="flex-call__label-row">
                <label htmlFor="flex-call-riviera">Riviera ID</label>
              </div>
              <div className="flex-call__input-wrap">
                <span className="flex-call__input-icon" aria-hidden>
                  <IdCardIcon />
                </span>
                <input
                  id="flex-call-riviera"
                  value={rivieraInput}
                  placeholder="RIV-00000630"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="text"
                  onChange={(event) => {
                    const next = event.target.value.toUpperCase();
                    const normalized = normalizeRivieraIdLoose(next);
                    setRivieraInput(normalized ?? next);
                    setError(null);
                  }}
                />
              </div>
              {error ? (
                <p
                  className={`flex-call__error is-${errorTone}`}
                  role="alert"
                >
                  <AlertIcon />
                  <span>{error}</span>
                </p>
              ) : null}
              {success ? (
                <div className="flex-call__ok" role="status">
                  <span className="flex-call__ok-icon" aria-hidden>
                    <CheckIcon />
                  </span>
                  <div>
                    <strong>¡Lugar confirmado!</strong>
                    <p>{success}</p>
                  </div>
                </div>
              ) : null}
              <button
                type="submit"
                className="flex-call__cta"
                disabled={busy}
              >
                <span>{busy ? "Buscando…" : "Continuar"}</span>
                {!busy ? <ArrowRightIcon /> : null}
              </button>
            </form>
          )}
        </section>

        <section className="flex-call__roster" aria-label="Confirmados">
          <header className="flex-call__roster-head">
            <h2>Confirmados</h2>
            <span className={`flex-call__roster-badge${cupoLleno ? " is-full" : ""}`}>
              {available != null
                ? available === 0
                  ? "Cupo lleno"
                  : `${available} ${available === 1 ? "disponible" : "disponibles"}`
                : `${count} confirmados`}
            </span>
          </header>

          {roster.length === 0 ? (
            <div className="flex-call__empty">
              <div className="flex-call__empty-halo" aria-hidden>
                <img src={RIVIERA_ISOTIPO_SRC} alt="" />
              </div>
              <strong>Sé el primero en abrir la lista</strong>
              <p>Tu nombre aparecerá aquí en cuanto confirmes tu Riviera ID.</p>
              <div className="flex-call__empty-slots" aria-hidden>
                {Array.from({ length: emptyPreviewSlots }, (_, idx) => (
                  <span key={idx}>{String(idx + 1).padStart(2, "0")}</span>
                ))}
              </div>
            </div>
          ) : (
            <>
              <ol className="flex-call__roster-list">
                {confirmedList.map((player, index) =>
                  renderRosterRow(player, index + 1, false)
                )}
              </ol>
              {waitlistList.length > 0 ? (
                <div className="flex-call__waitlist">
                  <p className="flex-call__waitlist-label">Lista de espera</p>
                  <ol className="flex-call__roster-list">
                    {waitlistList.map((player, index) =>
                      renderRosterRow(
                        player,
                        confirmedList.length + index + 1,
                        true
                      )
                    )}
                  </ol>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
