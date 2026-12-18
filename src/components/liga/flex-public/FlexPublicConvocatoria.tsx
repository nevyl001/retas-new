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
  leaveFlexConvocatoria,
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
  brandIdentity?: React.ReactNode;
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
  brandIdentity,
  confirmados,
  onJoined,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const [rivieraInput, setRivieraInput] = useState("");
  const [preview, setPreview] = useState<FlexPublicPlayerCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warn" | "danger">("danger");
  const [success, setSuccess] = useState<string | null>(null);
  const [successTitle, setSuccessTitle] = useState("¡Lugar confirmado!");
  const [full, setFull] = useState(false);
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const [extra, setExtra] = useState<FlexConvocatoriaRosterPlayer[]>([]);
  const [withdrawnIds, setWithdrawnIds] = useState<string[]>([]);
  const [leaveTarget, setLeaveTarget] =
    useState<FlexConvocatoriaRosterPlayer | null>(null);
  const [leaveInput, setLeaveInput] = useState("");

  useEffect(() => {
    setWithdrawnIds((current) => {
      if (current.length === 0) return current;
      const present = new Set(confirmados.map((row) => row.id));
      const next = current.filter((id) => present.has(id));
      return next.length === current.length ? current : next;
    });
  }, [confirmados]);

  useEffect(() => {
    if (closed) {
      setLeaveTarget(null);
      setLeaveInput("");
    }
  }, [closed]);

  const withdrawnSet = new Set(withdrawnIds);
  const extraById = new Map(extra.map((player) => [player.id, player]));
  const roster = [
    ...confirmados
      .filter((row) => !withdrawnSet.has(row.id))
      .map((row) => {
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
    ...extra.filter(
      (player) =>
        !withdrawnSet.has(player.id) &&
        !confirmados.some((row) => row.id === player.id)
    ),
  ];

  const count = roster.length;
  const cap = maxJugadores != null && maxJugadores > 0 ? maxJugadores : null;
  const minVal =
    minJugadores != null && minJugadores > 0 ? minJugadores : null;
  const cupoLleno = full || (cap != null && count >= cap);
  const formClosed = closed || cupoLleno;
  const statusTone = closed ? "closed" : cupoLleno ? "full" : "open";
  const status = closed
    ? "CERRADA"
    : cupoLleno
      ? "CUPO LLENO"
      : "CONVOCATORIA ABIERTA";
  const progress = cap ? Math.min(100, Math.round((count / cap) * 100)) : 0;
  const hasLowerMin = cap != null && minVal != null && minVal < cap;
  const minRatio = hasLowerMin
    ? Math.min(100, Math.max(0, (minVal / cap) * 100))
    : null;
  const available = cap != null ? Math.max(0, cap - count) : null;
  const confirmedList = cap != null ? roster.slice(0, cap) : roster;
  const waitlistList =
    cap != null && roster.length > cap ? roster.slice(cap) : [];
  const hasWhen = Boolean(whenLabel && whenLabel !== "Fecha por confirmar");
  const cleanCategoria = categoria?.trim() || "";
  const cleanClub = club.trim();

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
    setWithdrawnIds((current) =>
      current.filter((id) => id !== result.card.jugadorId)
    );
    setExtra((current) => [
      ...current.filter((player) => player.id !== result.card.jugadorId),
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
    setSuccessTitle("¡Lugar confirmado!");
    setSuccess(`${result.card.nombre} ya tiene lugar en esta jornada.`);
    onJoined();
  };

  const confirmLeave = async () => {
    if (!leaveTarget) return;
    const trimmed = leaveInput.trim();
    if (!trimmed) {
      showError(
        "Escribe el Riviera ID para confirmar la baja. Ejemplo: RIV-00000630.",
        "warn"
      );
      return;
    }

    setBusy(true);
    setError(null);
    const target = leaveTarget;
    const result = await leaveFlexConvocatoria(jornadaId, trimmed, target.id);
    setBusy(false);
    if (!result.ok) {
      showError(
        flexConvocatoriaErrorMessage(result.error, "leave"),
        result.error === "invalid_riviera_id" ? "warn" : "danger"
      );
      return;
    }

    const removedIds = Array.from(
      new Set([target.id, result.card.jugadorId].filter(Boolean))
    );
    setExtra((current) =>
      current.filter((player) => !removedIds.includes(player.id))
    );
    setWithdrawnIds((current) =>
      Array.from(new Set([...current, ...removedIds]))
    );
    setFull(false);
    if (joinedId && removedIds.includes(joinedId)) {
      setJoinedId(null);
    }
    setLeaveTarget(null);
    setLeaveInput("");
    setSuccessTitle("Lugar liberado");
    setSuccess(
      `${result.card.nombre} se dio de baja y su lugar quedó disponible.`
    );
    onJoined();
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
          <span
            className={`flex-call__status-pill${isWaitlist ? " is-waitlist" : ""}`}
          >
            {isWaitlist ? "Espera" : "Confirmado"}
          </span>
        )}
        {player.rating != null ? (
          <span
            className={`flex-call__status-dot${isWaitlist ? " is-waitlist" : ""}`}
            aria-hidden
          />
        ) : null}
        {!closed ? (
          <button
            type="button"
            className={`flex-call__remove-btn${
              leaveTarget?.id === player.id ? " is-active" : ""
            }`}
            disabled={busy}
            aria-label={`Quitar a ${player.nombre}`}
            onClick={() => {
              setPreview(null);
              setError(null);
              setSuccess(null);
              setLeaveInput("");
              setLeaveTarget(player);
              cardRef.current?.scrollIntoView?.({
                behavior: "smooth",
                block: "nearest",
              });
            }}
          >
            Quitar
          </button>
        ) : null}
      </div>
    </li>
  );

  const renderMinStatus = () => {
    if (cupoLleno) {
      return (
        <p className="flex-call__min is-full">
          <span className="flex-call__min-dot" aria-hidden />
          Cupo completo
        </p>
      );
    }
    if (cap == null) return null;
    if (hasLowerMin && minVal != null) {
      if (count >= minVal) {
        return (
          <p className="flex-call__min is-confirmed">
            <span className="flex-call__min-dot" aria-hidden />
            Jornada confirmada
          </p>
        );
      }
      const faltan = Math.max(0, cap - count);
      return (
        <p className="flex-call__min">
          Mín. <strong>{minVal}</strong> para abrir · Faltan{" "}
          <strong>{faltan}</strong> {faltan === 1 ? "lugar" : "lugares"}
        </p>
      );
    }
    const faltan = Math.max(0, cap - count);
    return (
      <p className="flex-call__min">
        Cupo: <strong>{cap}</strong> jugadores · Faltan{" "}
        <strong>{faltan}</strong> {faltan === 1 ? "lugar" : "lugares"}
      </p>
    );
  };

  return (
    <div className="flex-call">
      <header className="flex-call__bar">
        <a className="flex-call__back" href={ligaHref}>
          ← Ver liga y tabla
        </a>
        {brandIdentity ?? (
          <span className="flex-call__brand" aria-label="Riviera Open">
            <img src={RIVIERA_ISOTIPO_SRC} alt="" />
            <span className="flex-call__brand-label">Riviera Open</span>
          </span>
        )}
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
          Asegura tu lugar ingresando tu Riviera ID.
        </p>
      </section>

      <div className="flex-call__grid">
        <section
          ref={cardRef}
          className="flex-call__card"
          aria-label={leaveTarget ? "Confirmar baja" : "Confirma tu lugar"}
        >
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
                className="flex-call__meter-fill"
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

          {renderMinStatus()}

          {leaveTarget ? (
            <form
              className="flex-call__preview flex-call__leave"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void confirmLeave();
              }}
            >
              <div className="flex-call__leave-head">
                <span className="flex-call__leave-tag">
                  Cancelar asistencia
                </span>
              </div>
              <div className="flex-call__pass">
                <ConvocatoriaAvatar fotoUrl={leaveTarget.fotoUrl} size="md" />
                <div className="flex-call__pass-info">
                  <strong>{leaveTarget.nombre}</strong>
                  {leaveTarget.rivieraId ? (
                    isValidRivieraId(leaveTarget.rivieraId) ? (
                      <RivieraIdBadge
                        rivieraId={leaveTarget.rivieraId}
                        embedded
                      />
                    ) : (
                      <small>{leaveTarget.rivieraId}</small>
                    )
                  ) : (
                    <small>Jugador confirmado</small>
                  )}
                </div>
                {leaveTarget.rating != null ? (
                  <span className="flex-call__pass-rating">
                    {leaveTarget.rating.toFixed(2)}
                  </span>
                ) : null}
              </div>
              <p className="flex-call__leave-hint">
                Ingresa el Riviera ID de <strong>{leaveTarget.nombre}</strong>{" "}
                para liberar su lugar en esta jornada.
              </p>
              <div className="flex-call__label-row">
                <label htmlFor="flex-call-leave-riviera">
                  Confirmar Riviera ID
                </label>
              </div>
              <div className="flex-call__input-wrap">
                <span className="flex-call__input-icon" aria-hidden>
                  <IdCardIcon />
                </span>
                <input
                  id="flex-call-leave-riviera"
                  value={leaveInput}
                  placeholder="RIV-00000630"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="text"
                  onChange={(event) => {
                    const next = event.target.value.toUpperCase();
                    const normalized = normalizeRivieraIdLoose(next);
                    setLeaveInput(normalized ?? next);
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
              <button
                type="submit"
                className="flex-call__cta flex-call__cta--danger"
                disabled={busy}
              >
                <span>{busy ? "Quitando…" : "Confirmar baja"}</span>
                {!busy ? <ArrowRightIcon /> : null}
              </button>
              <button
                type="button"
                className="flex-call__quiet"
                disabled={busy}
                onClick={() => {
                  setLeaveTarget(null);
                  setLeaveInput("");
                  setError(null);
                }}
              >
                Volver
              </button>
            </form>
          ) : formClosed ? (
            <p className="flex-call__closed" role="status">
              {closed
                ? "La convocatoria de esta jornada ya cerró."
                : "El cupo de esta jornada ya está lleno. Si algún jugador se baja, toca Quitar junto a su nombre para liberar su lugar."}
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
                    <strong>{successTitle}</strong>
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
                  ? "Cupo completo"
                  : `${available} ${available === 1 ? "disponible" : "disponibles"}`
                : `${count} confirmados`}
            </span>
          </header>

          {roster.length === 0 ? (
            <div className="flex-call__empty">
              <img
                className="flex-call__empty-logo"
                src={RIVIERA_ISOTIPO_SRC}
                alt=""
              />
              <strong>Aún no hay confirmados</strong>
              <p>Aparecerás aquí en cuanto confirmes tu Riviera ID.</p>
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
