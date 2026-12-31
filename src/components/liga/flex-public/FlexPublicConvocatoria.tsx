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
  type FlexConvocatoriaSlot,
  type FlexPublicPlayerCard,
} from "../../../lib/ligaFlex/flexPublicConvocatoria";
import { buildFlexPublicShareMessage } from "../../../lib/ligaFlex/flexConvocatoriaMessage";
import { costoJornadaLabel } from "../../../lib/liga/flex/costoJornada";

export const FLEX_CONVOCATORIA_MAX_RESERVES = 2;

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
  costoMxn?: number | null;
  minJugadores: number | null;
  maxJugadores: number | null;
  closed: boolean;
  ligaHref: string;
  jornadaHref?: string;
  brandIdentity?: React.ReactNode;
  confirmados: FlexConvocatoriaRosterPlayer[];
  reservas?: FlexConvocatoriaRosterPlayer[];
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
  confirmedCount: number,
  reserveCount = 0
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
    if (reserveCount > 0) {
      parsed.searchParams.set("reservas", String(reserveCount));
    } else {
      parsed.searchParams.delete("reservas");
    }
    return parsed.toString();
  } catch {
    const sep = raw.includes("?") ? "&" : "?";
    return reserveCount > 0
      ? `${raw}${sep}confirmados=${confirmedCount}&reservas=${reserveCount}`
      : `${raw}${sep}confirmados=${confirmedCount}`;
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
  costoMxn,
  maxJugadores,
  closed,
  ligaHref,
  jornadaHref,
  brandIdentity,
  confirmados,
  reservas = [],
  onJoined,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [rivieraInput, setRivieraInput] = useState("");
  const [preview, setPreview] = useState<FlexPublicPlayerCard | null>(null);
  const [previewSlot, setPreviewSlot] =
    useState<FlexConvocatoriaSlot>("confirmed");
  const [previewReservePosition, setPreviewReservePosition] = useState<
    number | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warn" | "danger">("danger");
  const [success, setSuccess] = useState<string | null>(null);
  const [successTitle, setSuccessTitle] = useState("¡Ya estás apuntado!");
  const [leaveShareReady, setLeaveShareReady] = useState(false);
  const [joinedConfirmation, setJoinedConfirmation] = useState<{
    jugadorId: string;
    nombre: string;
    slot: FlexConvocatoriaSlot;
    reservePosition: number | null;
  } | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [joinedId, setJoinedId] = useState<string | null>(null);
  const [extra, setExtra] = useState<FlexConvocatoriaRosterPlayer[]>([]);
  const [extraReserves, setExtraReserves] = useState<
    FlexConvocatoriaRosterPlayer[]
  >([]);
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
      const present = new Set([
        ...confirmados.map((row) => row.id),
        ...reservas.map((row) => row.id),
      ]);
      const next = current.filter((id) => present.has(id));
      return next.length === current.length ? current : next;
    });
  }, [confirmados, reservas]);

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

  const confirmedIdSet = new Set(roster.map((player) => player.id));
  const extraReservesById = new Map(
    extraReserves.map((player) => [player.id, player])
  );
  const waitlistList: FlexConvocatoriaRosterPlayer[] = [
    ...reservas
      .filter((row) => !withdrawnSet.has(row.id) && !confirmedIdSet.has(row.id))
      .map((row) => {
        const local = extraReservesById.get(row.id);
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
    ...extraReserves.filter(
      (player) =>
        !withdrawnSet.has(player.id) &&
        !confirmedIdSet.has(player.id) &&
        !reservas.some((row) => row.id === player.id)
    ),
  ];

  const count = roster.length;
  const reserveCount = waitlistList.length;
  const totalSignedCount = count + reserveCount;
  const cap = maxJugadores != null && maxJugadores > 0 ? maxJugadores : null;
  const titularesLlenos = full || (cap != null && count >= cap);
  const reservasLlenas = full || reserveCount >= FLEX_CONVOCATORIA_MAX_RESERVES;
  const cupoLleno = titularesLlenos && reservasLlenas;
  const reserveMode =
    !closed && !full && cap != null && count >= cap && !reservasLlenas;
  const reserveRemaining = Math.max(
    0,
    FLEX_CONVOCATORIA_MAX_RESERVES - reserveCount
  );

  const prevCountsRef = useRef({ count, reserveCount });
  useEffect(() => {
    const prev = prevCountsRef.current;
    prevCountsRef.current = { count, reserveCount };
    if (
      full &&
      (count < prev.count || reserveCount < prev.reserveCount) &&
      ((cap != null && count < cap) ||
        reserveCount < FLEX_CONVOCATORIA_MAX_RESERVES)
    ) {
      setFull(false);
    }
  }, [full, cap, count, reserveCount]);
  const formClosed = closed || cupoLleno;
  const statusTone = closed
    ? "closed"
    : cupoLleno
      ? "full"
      : reserveMode
        ? "reserve"
        : "open";
  const status = closed
    ? "CERRADA"
    : cupoLleno
      ? "CUPO LLENO"
      : reserveMode
        ? "CUPOS EN RESERVA"
        : "CONVOCATORIA ABIERTA";
  const playerCountLabel = count === 1 ? "1 jugador" : `${count} jugadores`;
  const reserveCountLabel = `${reserveCount}/${FLEX_CONVOCATORIA_MAX_RESERVES} reserva`;
  const cardCounterLabel =
    reserveCount > 0 || reserveMode
      ? `${playerCountLabel} · ${reserveCountLabel}`
      : playerCountLabel;
  const confirmedCountLabel =
    count === 1 ? "1 confirmado" : `${count} confirmados`;
  const shareBadgeLabel =
    reserveCount > 0
      ? `${confirmedCountLabel} · ${reserveCountLabel}`
      : confirmedCountLabel;
  const updatedLink = buildUpdatedJornadaLink(jornadaHref, count, reserveCount);
  const confirmedList = roster;
  const hasWhen = Boolean(whenLabel && whenLabel !== "Fecha por confirmar");
  const cleanCategoria = categoria?.trim() || "";
  const cleanClub = club.trim();
  const costo = costoJornadaLabel(costoMxn);
  const updatedShareMessage = buildFlexPublicShareMessage({
    costoMxn,
    ligaNombre,
    jornadaNumero,
    categoria: cleanCategoria,
    whenLabel: hasWhen ? whenLabel : null,
    club: cleanClub,
    maxJugadores: cap,
    confirmados: confirmedList.map((player) => player.nombre),
    reservas: waitlistList.map((player) => player.nombre),
    publicUrl: updatedLink,
  });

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
    setLeaveShareReady(false);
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
    const resolvedSlot: FlexConvocatoriaSlot =
      result.slot ?? (reserveMode ? "reserve" : "confirmed");
    setPreviewSlot(resolvedSlot);
    setPreviewReservePosition(
      resolvedSlot === "reserve"
        ? (result.reservePosition ?? reserveCount + 1)
        : null
    );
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
      if (
        result.error === "already_registered" ||
        result.error === "already_in_reserve"
      ) {
        setPreview(null);
      }
      showError(flexConvocatoriaErrorMessage(result.error), "danger");
      return;
    }
    const slot: FlexConvocatoriaSlot =
      result.slot ?? (previewSlot === "reserve" || reserveMode ? "reserve" : "confirmed");
    const reservePosition =
      slot === "reserve"
        ? (result.reservePosition ??
          previewReservePosition ??
          reserveCount + 1)
        : null;

    setWithdrawnIds((current) =>
      current.filter((id) => id !== result.card.jugadorId)
    );
    if (slot === "reserve") {
      setExtraReserves((current) => [
        ...current.filter((player) => player.id !== result.card.jugadorId),
        {
          id: result.card.jugadorId,
          nombre: result.card.nombre,
          rivieraId: result.card.rivieraId,
          fotoUrl: result.card.fotoUrl,
          rating: result.card.rating,
        },
      ]);
      setSuccessTitle("¡Quedaste en reserva!");
      setSuccess(
        `${result.card.nombre} quedó en reserva #${reservePosition} de esta jornada.`
      );
    } else {
      setExtraReserves((current) =>
        current.filter((player) => player.id !== result.card.jugadorId)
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
      setSuccessTitle("¡Ya estás apuntado!");
      setSuccess(`${result.card.nombre} ya tiene lugar en esta jornada.`);
    }
    setJoinedId(result.card.jugadorId);
    setPreview(null);
    setPreviewSlot("confirmed");
    setPreviewReservePosition(null);
    setRivieraInput("");
    setLinkCopied(false);
    setJoinedConfirmation({
      jugadorId: result.card.jugadorId,
      nombre: result.card.nombre,
      slot,
      reservePosition,
    });
    onJoined();
  };

  const handleCopyUpdatedMessage = async () => {
    const ok = await copyTextToClipboard(updatedShareMessage);
    if (!ok) {
      showError(
        "No pudimos copiar automáticamente. Intenta tocar Copiar lista actualizada de nuevo.",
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
    const promoted = result.promotedCard ?? null;
    const promotedFromWaitlist = promoted
      ? waitlistList.find((player) => player.id === promoted.jugadorId) ?? null
      : null;
    setExtra((current) => {
      const filtered = current.filter(
        (player) => !removedIds.includes(player.id)
      );
      if (!promoted) return filtered;
      return [
        ...filtered.filter((player) => player.id !== promoted.jugadorId),
        {
          id: promoted.jugadorId,
          nombre:
            promoted.nombre && promoted.nombre !== "Jugador"
              ? promoted.nombre
              : promotedFromWaitlist?.nombre || "Jugador",
          rivieraId:
            promoted.rivieraId || promotedFromWaitlist?.rivieraId || null,
          fotoUrl: promoted.fotoUrl || promotedFromWaitlist?.fotoUrl || null,
          rating: promoted.rating ?? promotedFromWaitlist?.rating ?? null,
        },
      ];
    });
    setExtraReserves((current) =>
      current.filter(
        (player) =>
          !removedIds.includes(player.id) &&
          player.id !== promoted?.jugadorId
      )
    );
    setWithdrawnIds((current) => {
      const next = new Set([...current, ...removedIds]);
      if (promoted) next.delete(promoted.jugadorId);
      return Array.from(next);
    });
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
    setLinkCopied(false);
    setLeaveShareReady(true);
    setSuccessTitle("Lugar liberado");
    setSuccess(
      promoted
        ? `${result.card.nombre} se dio de baja y ${
            promoted.nombre && promoted.nombre !== "Jugador"
              ? promoted.nombre
              : promotedFromWaitlist?.nombre || "el primer reserva"
          } subió automáticamente de reserva a confirmado.`
        : `${result.card.nombre} se dio de baja y su lugar quedó disponible.`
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
        {isWaitlist
          ? `R${orderNumber}`
          : String(orderNumber).padStart(2, "0")}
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
        {isWaitlist ? (
          <span className="flex-call__status-pill is-waitlist">
            Reserva {orderNumber}
          </span>
        ) : null}
        {player.rating != null ? (
          <em className="flex-call__rating">{player.rating.toFixed(2)}</em>
        ) : !isWaitlist ? (
          <span className="flex-call__status-pill">Confirmado</span>
        ) : null}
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

  const renderEmptyReserveSlot = (slotNumber: number) => (
    <li
      key={`reserve-open-${slotNumber}`}
      className="flex-call__roster-row is-waitlist is-open-slot"
    >
      <span className="flex-call__order">R{slotNumber}</span>
      <span
        className="flex-call__avatar flex-call__avatar--sm flex-call__avatar--reserve-empty"
        aria-hidden
      >
        <JugadorPhotoFallback variant="avatar" />
      </span>
      <div className="flex-call__player">
        <strong>Reserva {slotNumber}</strong>
        <small>Lugar libre en reserva</small>
      </div>
      <div className="flex-call__roster-meta">
        <span className="flex-call__status-pill is-waitlist is-slot-open">
          Libre
        </span>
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
          <span className="flex-call__meta-item flex-call__cost">
            Costo por jugador <strong>{costo}</strong>
          </span>
        </div>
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
            <h2>{reserveMode ? "Apúntate en reserva" : "Confirma tu lugar"}</h2>
            <span className="flex-call__counter-text">{cardCounterLabel}</span>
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
            <div className="flex-call__preview flex-call__closed-wrap">
              <p className="flex-call__closed" role="status">
                La convocatoria de esta jornada ya cerró.
              </p>
            </div>
          ) : preview ? (
            <div className="flex-call__preview">
              <div className="flex-call__pass">
                <ConvocatoriaAvatar fotoUrl={preview.fotoUrl} size="md" />
                <div className="flex-call__pass-info">
                  <strong>{preview.nombre}</strong>
                  <RivieraIdBadge rivieraId={preview.rivieraId} embedded />
                </div>
                {previewSlot === "reserve" ? (
                  <span className="flex-call__pass-reserve">
                    Reserva #{previewReservePosition ?? reserveCount + 1}
                  </span>
                ) : null}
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
                <span>
                  {busy
                    ? "Confirmando…"
                    : previewSlot === "reserve"
                      ? "Confirmar reserva"
                      : "Confirmar asistencia"}
                </span>
                {!busy ? <ArrowRightIcon /> : null}
              </button>
              <button
                type="button"
                className="flex-call__quiet"
                onClick={() => {
                  setPreview(null);
                  setPreviewSlot("confirmed");
                  setPreviewReservePosition(null);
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
                  <strong>
                    {joinedConfirmation.slot === "reserve"
                      ? "¡Quedaste en reserva!"
                      : "¡Ya estás apuntado!"}
                  </strong>
                  <p>
                    {joinedConfirmation.slot === "reserve"
                      ? `${joinedConfirmation.nombre} quedó en reserva #${joinedConfirmation.reservePosition ?? 1} de esta jornada.`
                      : `${joinedConfirmation.nombre} ya tiene lugar en esta jornada.`}
                  </p>
                  <p className="flex-call__ok-hint">
                    {joinedConfirmation.slot === "reserve"
                      ? "Copia la lista actualizada y pégala en el grupo para confirmar tu lugar en reserva."
                      : "Copia la lista actualizada y pégala en el grupo para confirmar tu asistencia."}
                  </p>
                  <span className="flex-call__share-badge flex-call__share-badge--inline">
                    {shareBadgeLabel}
                  </span>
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
                onClick={() => void handleCopyUpdatedMessage()}
              >
                {linkCopied ? <CheckIcon /> : <CopyIcon />}
                <span>
                  {linkCopied
                    ? "Lista copiada — pégala en el grupo"
                    : "Copiar lista actualizada"}
                </span>
              </button>

              {cupoLleno ? (
                <p className="flex-call__share-full" role="status">
                  Con tu lugar quedaron cubiertos el cupo titular y las 2 reservas de esta jornada.
                </p>
              ) : reserveMode ? (
                <p className="flex-call__share-note" role="status">
                  Cupo titular completo ({count}). Quedan {reserveRemaining}{" "}
                  {reserveRemaining === 1
                    ? "lugar en reserva."
                    : "lugares en reserva."}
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
                {totalSignedCount > 0 ? (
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
            <div className="flex-call__preview flex-call__closed-wrap">
              <p className="flex-call__closed" role="status">
                El cupo de esta jornada ya está lleno (incluyendo los 2 lugares en reserva). Si quieres bajarte, toca Cancelar mi asistencia.
              </p>
              {totalSignedCount > 0 ? (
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
            </div>
          ) : (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void lookup();
              }}
            >
              {reserveMode ? (
                <div className="flex-call__reserve-notice" role="status">
                  <strong>Cupo titular completo ({count})</strong>
                  <p>
                    Quedan {reserveRemaining}{" "}
                    {reserveRemaining === 1
                      ? "lugar en reserva."
                      : "lugares en reserva."}{" "}
                    Si alguien se baja, entras automáticamente por orden.
                  </p>
                </div>
              ) : null}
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
                  <div className="flex-call__ok-body">
                    <strong>{successTitle}</strong>
                    <p>{success}</p>
                    {leaveShareReady ? (
                      <button
                        type="button"
                        className="flex-call__inline-copy"
                        onClick={() => void handleCopyUpdatedMessage()}
                      >
                        {linkCopied ? <CheckIcon /> : <CopyIcon />}
                        <span>
                          {linkCopied
                            ? "Lista copiada — pégala en el grupo"
                            : "Copiar lista actualizada"}
                        </span>
                      </button>
                    ) : null}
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
              {!closed && totalSignedCount > 0 ? (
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

          {count === 0 ? (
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
            <ol className="flex-call__roster-list">
              {confirmedList.map((player, index) =>
                renderRosterRow(player, index + 1, false)
              )}
            </ol>
          )}

          {!closed || waitlistList.length > 0 ? (
            <div className="flex-call__waitlist" aria-label="En reserva">
              <div className="flex-call__waitlist-head">
                <h3>En reserva</h3>
                <span className="flex-call__roster-badge is-waitlist">
                  {reserveCount} de {FLEX_CONVOCATORIA_MAX_RESERVES}
                </span>
              </div>
              <ol className="flex-call__roster-list">
                {Array.from(
                  {
                    length: Math.max(
                      closed ? 0 : FLEX_CONVOCATORIA_MAX_RESERVES,
                      waitlistList.length
                    ),
                  },
                  (_, index) => {
                    const player = waitlistList[index];
                    return player
                      ? renderRosterRow(player, index + 1, true)
                      : renderEmptyReserveSlot(index + 1);
                  }
                )}
              </ol>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
};
