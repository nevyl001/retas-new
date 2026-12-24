import React from "react";
import type { Entitlement } from "./Membership";

type Balance = Pick<Entitlement, "quota" | "remaining" | "used">;
export function PadelVisitCounter({
  balance,
  compact = false,
}: {
  balance: Balance;
  compact?: boolean;
}) {
  const { quota, remaining, used } = balance;
  if (![quota, remaining, used].every((n) => Number.isSafeInteger(n) && n >= 0))
    return <small role="status">Saldo por actualizar</small>;
  const extra = Math.max(0, remaining - quota);
  const avail = Math.min(remaining, quota);
  return (
    <div
      className="rv-counter"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div>
        <b>
          Check-ins: {used} / {quota}
        </b>
        <span>
          {compact
            ? `${avail} ${avail === 1 ? "disponible" : "disponibles"}`
            : `${avail} de ${quota} disponibles`}
          {extra ? ` · +${extra} extra` : ""}
        </span>
      </div>
      {quota > 30 && (
        <small>
          Primeras 30 visitas · {Math.max(0, remaining - 30)} disponibles
          adicionales
        </small>
      )}
      <div className="rv-balls" aria-hidden="true">
        {Array.from({ length: Math.min(quota, 30) }, (_, index) => (
          <svg
            key={index}
            viewBox="0 0 24 24"
            className={index < remaining ? "rv-ready" : "rv-spent"}
            focusable="false"
          >
            <circle cx="12" cy="12" r="11" fill="currentColor" />
            <path
              d="M3 4.9C11.4 9 11.4 15 3 19.1M21 4.9C12.6 9 12.6 15 21 19.1"
              transform="rotate(-32 12 12)"
              fill="none"
              stroke="var(--rv-face)"
              strokeWidth="1.65"
            />
          </svg>
        ))}
      </div>
    </div>
  );
}
