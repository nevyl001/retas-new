import React from "react";
import { ClubEmblem } from "./clubIdentity";

export type PendingArrival = {
  name: string;
  expires: string;
  logo?: string | null;
};

export type ValidatedCheckinBanner = {
  id?: string;
  name: string;
  at: string;
  logo?: string | null;
};

const VALIDATION_WINDOW_MS = 30 * 60 * 1000;

function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return "Ventana vencida";
  if (remainingMs < 60_000) {
    const secs = Math.max(1, Math.ceil(remainingMs / 1000));
    return `Quedan ${secs} s para validación`;
  }
  const mins = Math.min(30, Math.max(1, Math.ceil(remainingMs / 60_000)));
  return mins === 1
    ? "Queda 1 min para validación"
    : `Quedan ${mins} min para validación`;
}

function TimelineItem({
  clubName,
  clubLogo,
  status,
  remainingMs,
  onDismiss,
}: {
  clubName: string;
  clubLogo?: string | null;
  status: "pending" | "expired" | "validated";
  remainingMs: number;
  onDismiss?: () => void;
}) {
  const isPending = status === "pending";
  const isExpired = status === "expired";
  const isValidated = status === "validated";
  const progressPct = isValidated
    ? 100
    : isExpired
      ? 100
      : Math.min(
          96,
          Math.max(
            6,
            Math.round(
              ((VALIDATION_WINDOW_MS - Math.max(0, remainingMs)) /
                VALIDATION_WINDOW_MS) *
                100,
            ),
          ),
        );

  const badgeText = isValidated
    ? "Validado"
    : isExpired
      ? "Ventana vencida"
      : formatCountdown(remainingMs);

  const step2State = isValidated
    ? "done"
    : isExpired
      ? "expired"
      : "active";
  const step3State = isValidated ? "done" : "pending";

  return (
    <section
      className={
        "rm-box rc29-timeline" +
        (isValidated
          ? " rc29-timeline--validated"
          : isExpired
            ? " rc29-timeline--expired"
            : " rc29-timeline--pending")
      }
      role="status"
      aria-live="polite"
      aria-label={`Estado de validación en ${clubName}`}
    >
      <div className="rc29-timeline__head">
        <div className="rc29-timeline__club">
          <ClubEmblem name={clubName} logo={clubLogo} size="sm" />
          <div className="rc29-timeline__club-meta">
            <strong>{clubName}</strong>
            <span className="rc29-timeline__sub">
              {isValidated
                ? "Visita acreditada en tu saldo"
                : isExpired
                  ? "La ventana de 30 min venció"
                  : "Pendiente de validación por recepción"}
            </span>
          </div>
        </div>
        <div className="rc29-timeline__right">
          <span
            className={
              "rc29-timeline__pill" +
              (isValidated
                ? " rc29-timeline__pill--validated"
                : isExpired
                  ? " rc29-timeline__pill--expired"
                  : "")
            }
          >
            {badgeText}
          </span>
          {isValidated && onDismiss && (
            <button
              type="button"
              className="rc29-timeline__dismiss"
              aria-label="Ocultar aviso de validación"
              onClick={onDismiss}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div
        className="rc29-timeline__track"
        aria-hidden="true"
      >
        <span
          className="rc29-timeline__fill"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <ol className="rc29-timeline__steps" aria-label="Etapas de validación">
        <li className="rc29-timeline__step rc29-timeline__step--done">
          <span className="rc29-timeline__dot" aria-hidden="true">
            ✓
          </span>
          <span>Check-in enviado</span>
        </li>
        <li
          className={`rc29-timeline__step rc29-timeline__step--${step2State}`}
        >
          <span className="rc29-timeline__dot" aria-hidden="true">
            {isValidated ? "✓" : isExpired ? "!" : "2"}
          </span>
          <span>Ventana de validación (30 min)</span>
        </li>
        <li
          className={`rc29-timeline__step rc29-timeline__step--${step3State}`}
        >
          <span className="rc29-timeline__dot" aria-hidden="true">
            {isValidated ? "✓" : "3"}
          </span>
          <span>Validado</span>
        </li>
      </ol>

      {isExpired && (
        <small className="rc29-timeline__hint">
          Realiza un nuevo check-in o muestra tu QR temporal en recepción.
        </small>
      )}
      {isPending && (
        <small className="rc29-timeline__hint">
          Recepción valida tu llegada automáticamente dentro de esta ventana.
        </small>
      )}
    </section>
  );
}

export function CheckinTimeline({
  arrivals,
  justValidated,
  now,
  onDismissValidated,
}: {
  arrivals?: PendingArrival[] | null;
  justValidated?: ValidatedCheckinBanner | null;
  now: number;
  onDismissValidated?: () => void;
}) {
  const items = arrivals ?? [];
  if (!items.length && !justValidated) return null;

  return (
    <div className="rc29-timeline-stack">
      {items.map((item) => {
        const expiresMs = Date.parse(item.expires);
        const remainingMs = Number.isFinite(expiresMs) ? expiresMs - now : 0;
        const status = remainingMs > 0 ? "pending" : "expired";
        return (
          <TimelineItem
            key={`${item.name}:${item.expires}`}
            clubName={item.name}
            clubLogo={item.logo}
            status={status}
            remainingMs={remainingMs}
          />
        );
      })}
      {!items.length && justValidated && (
        <TimelineItem
          clubName={justValidated.name}
          clubLogo={justValidated.logo}
          status="validated"
          remainingMs={0}
          onDismiss={onDismissValidated}
        />
      )}
    </div>
  );
}
