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
  jornadaHref?: string;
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

const LinkIcon: React.FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);

const CopyIcon: React.FC = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

function buildUpdatedJornadaLink(
  jornadaHref: string | undefined,
  confirmedCount: number
): string {
  const raw =
    jornadaHref?.trim() ||
    (typeof window !== "undefined" ? window.location.href : "");
  if (!raw) return "";
  try {
    const origin =
      typeof window !== "undefined" &&
      window.location.origin &&
      window.location.origin !== "null"
        ? window.location.origin
        : "https://appriviera.rivieraopen.com";
    const parsed = new URL(raw, origin);
    parsed.searchParams.set("confirmados", String(confirmedCount));
    return parsed.toString();
  } catch {
    const sep = raw.includes("?") ? "&" : "?";
    return `${raw}${sep}confirmados=${confirmedCount}`;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for in-app browsers where navigator.clipboard is restricted.
  }
  try {
    if (typeof document === "undefined") return false;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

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
  maxJugadores,
  closed,
  ligaHref,
  jornadaHref,
  brandIdentity,
  confirmados,
  onJoined,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [rivieraInput, setRivieraInput] = useState("");
  const [preview, setPreview] = useState<FlexPublicPlayerCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warn" | "danger">("danger");
  const [success, setSuccess] = useState<string | null>(null);
  const [successTitle, setSuccessTitle] = useState("¡Ya estás apuntado!");
  const [joinedConfirmation, setJoinedConfirmation] = useState<{
    jugadorId: string;
    nombre: string;
  } | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const [extra, setExtra] = useState<FlexConvocatoriaRosterPlayer[]>([]);
  const [withdrawnIds, setWithdrawnIds] = useState<string[]>([]);
  const [leaveTarget, setLeaveTarget] =
    useState<FlexConvocatoriaRosterPlayer | null>(null);
  const [selfLeave, setSelfLeave] = useState(false);
  const [leaveInput, setLeaveInput] = useState("");
  const leaveOpen = Boolean(leaveTarget) || selfLeave;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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
      setSelfLeave(false);
      setLeaveInput("");
      setJoinedConfirmation(null);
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
  const cupoLleno = full || (cap != null && count >= cap);
  const formClosed = closed || cupoLleno;
  const statusTone = closed ? "closed" : cupoLleno ? "full" : "open";
  const status = closed
    ? "CERRADA"
    : cupoLleno
      ? "CUPO LLENO"
      : "CONVOCATORIA ABIERTA";
  const playerCountLabel = count === 1 ? "1 jugador" : `${count} jugadores`;
  const confirmedCountLabel =
    count === 1 ? "1 confirmado" : `${count} confirmados`;
  const updatedLink = buildUpdatedJornadaLink(jornadaHref, count);
  const confirmedList = roster;
  const waitlistList: FlexConvocatoriaRosterPlayer[] = [];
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
    setLinkCopied(false);
    setJoinedConfirmation({
      jugadorId: result.card.jugadorId,
      nombre: result.card.nombre,
    });
    setSuccessTitle("¡Ya estás apuntado!");
    setSuccess(`${result.card.nombre} ya tiene lugar en esta jornada.`);
    onJoined();
  };

  const handleCopyUpdatedLink = async () => {
    const ok = await copyTextToClipboard(updatedLink);
    if (!ok) {
      showError(
        "No pudimos copiar automáticamente; selecciona el link y cópialo manualmente.",
        "warn"
      );
      return;
    }
    setError(null);
    setLinkCopied(true);
    if (copyTimerRef.current != null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setLinkCopied(false);
    }, 2800);
  };

  const confirmLeave = async () => {
    if (!leaveTarget && !selfLeave) return;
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
    const result = await leaveFlexConvocatoria(
      jornadaId,
      trimmed,
      target?.id ?? null
    );
    setBusy(false);
    if (!result.ok) {
      showError(
        flexConvocatoriaErrorMessage(result.error, "leave"),
        result.error === "invalid_riviera_id" ? "warn" : "danger"
      );
      return;
    }

    const removedIds = [target?.id, result.card.jugadorId].filter(
      (id): id is string => Boolean(id)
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
    if (
      joinedConfirmation &&
      removedIds.includes(joinedConfirmation.jugadorId)
    ) {
      setJoinedConfirmation(null);
    }
    setLeaveTarget(null);
    setSelfLeave(false);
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
              setJoinedConfirmation(null);
              setLeaveInput("");
              setSelfLeave(false);
              setLeaveTarget(player);
              cardRef.current?.scrollIntoView?.({
                behavior: "smooth",
                block: "nearest",
              });
            }}
          >
            Baja
          </button>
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
          aria-label={leaveOpen ? "Confirmar baja" : "Confirma tu lugar"}
        >
          <div className="flex-call__card-head">
            <h2>Confirma tu lugar</h2>
            <span className="flex-call__counter-text">{playerCountLabel}</span>
          </div>

          {leaveOpen ? (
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
              {leaveTarget ? (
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
              ) : null}
              <p className="flex-call__leave-hint">
                {leaveTarget ? (
                  <>
                    Ingresa el Riviera ID de <strong>{leaveTarget.nombre}</strong>{" "}
                    para liberar su lugar en esta jornada.
                  </>
                ) : (
                  "Escribe tu Riviera ID para cancelar tu asistencia y liberar el lugar."
                )}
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
                  setJoinedConfirmation(null);
                  setLeaveTarget(null);
                  setSelfLeave(false);
                  setLeaveInput("");
                  setError(null);
                }}
              >
                Volver
              </button>
            </form>
          ) : closed ? (
            <p className="flex-call__closed" role="status">
              La convocatoria de esta jornada ya cerró.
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
          ) : joinedConfirmation ? (
            <div className="flex-call__preview flex-call__joined">
              <div className="flex-call__ok flex-call__ok--joined" role="status">
                <span className="flex-call__ok-icon" aria-hidden>
                  <CheckIcon />
                </span>
                <div>
                  <strong>¡Ya estás apuntado!</strong>
                  <p>
                    {joinedConfirmation.nombre} ya tiene lugar en esta jornada.
                    Copia este link en el grupo para confirmar tu asistencia.
                  </p>
                </div>
              </div>

              <div className="flex-call__share-box">
                <div className="flex-call__share-head">
                  <label htmlFor="flex-call-updated-link">Link actualizado</label>
                  <span className="flex-call__share-badge">
                    {confirmedCountLabel}
                  </span>
                </div>
                <div className="flex-call__share-url-wrap">
                  <span className="flex-call__input-icon" aria-hidden>
                    <LinkIcon />
                  </span>
                  <input
                    id="flex-call-updated-link"
                    type="text"
                    readOnly
                    value={updatedLink}
                    aria-label="Link actualizado de la convocatoria"
                    onClick={(event) => event.currentTarget.select()}
                  />
                </div>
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
                onClick={() => void handleCopyUpdatedLink()}
              >
                {linkCopied ? <CheckIcon /> : <CopyIcon />}
                <span>
                  {linkCopied
                    ? "Link copiado — pégalo en el grupo"
                    : "Copiar link"}
                </span>
              </button>

              {cupoLleno ? (
                <p className="flex-call__share-full" role="status">
                  Con tu lugar quedó completo el cupo de la jornada.
                </p>
              ) : null}

              <div className="flex-call__share-actions">
                {!cupoLleno ? (
                  <button
                    type="button"
                    className="flex-call__quiet"
                    onClick={() => {
                      setJoinedConfirmation(null);
                      setSuccess(null);
                      setError(null);
                      setLinkCopied(false);
                    }}
                  >
                    Apuntar a otro jugador
                  </button>
                ) : null}
                {roster.length > 0 ? (
                  <button
                    type="button"
                    className="flex-call__quiet"
                    disabled={busy}
                    onClick={() => {
                      setJoinedConfirmation(null);
                      setPreview(null);
                      setError(null);
                      setSuccess(null);
                      setLeaveTarget(null);
                      setLeaveInput("");
                      setSelfLeave(true);
                    }}
                  >
                    Cancelar mi asistencia
                  </button>
                ) : null}
              </div>
            </div>
          ) : formClosed ? (
            <>
              <p className="flex-call__closed" role="status">
                El cupo de esta jornada ya está lleno. Si quieres bajarte, toca Cancelar mi asistencia.
              </p>
              {roster.length > 0 ? (
                <button
                  type="button"
                  className="flex-call__quiet"
                  disabled={busy}
                  onClick={() => {
                    setPreview(null);
                    setError(null);
                    setSuccess(null);
                    setLeaveTarget(null);
                    setLeaveInput("");
                    setSelfLeave(true);
                  }}
                >
                  Cancelar mi asistencia
                </button>
              ) : null}
            </>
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
              {!closed && roster.length > 0 ? (
                <button
                  type="button"
                  className="flex-call__quiet"
                  disabled={busy}
                  onClick={() => {
                    setPreview(null);
                    setError(null);
                    setSuccess(null);
                    setLeaveTarget(null);
                    setLeaveInput("");
                    setSelfLeave(true);
                    cardRef.current?.scrollIntoView?.({
                      behavior: "smooth",
                      block: "nearest",
                    });
                  }}
                >
                  Cancelar mi asistencia
                </button>
              ) : null}
            </form>
          )}
        </section>

        <section className="flex-call__roster" aria-label="Confirmados">
          <header className="flex-call__roster-head">
            <h2>Confirmados</h2>
            <span className="flex-call__roster-badge">{playerCountLabel}</span>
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
