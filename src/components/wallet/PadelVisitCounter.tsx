import React, { useState } from "react";
import type { Entitlement } from "./Membership";
import { ClubEmblem } from "./clubIdentity";

export type CheckinStamp = {
  id: string;
  at?: string | null;
  name: string;
  method?: string | null;
  logo?: string | null;
};

type Balance = Pick<Entitlement, "quota" | "remaining" | "used">;

const stampDate = new Intl.DateTimeFormat("es-MX", {
  day: "numeric",
  month: "short",
  timeZone: "America/Mexico_City",
});

function formatStatusLabel(method?: string | null): string {
  if (method === "gps") return "Validado · GPS";
  if (method === "camera" || method === "manual" || method === "qr")
    return "Validado · QR";
  return "Validado";
}

export function PadelVisitCounter({
  balance,
  compact = false,
  checkins,
}: {
  balance: Balance;
  compact?: boolean;
  checkins?: CheckinStamp[] | null;
}) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const { quota, remaining, used } = balance;
  if (![quota, remaining, used].every((n) => Number.isSafeInteger(n) && n >= 0))
    return <small role="status">Saldo por actualizar</small>;
  const extra = Math.max(0, remaining - quota);
  const avail = Math.min(remaining, quota);
  const totalSlots = Math.min(quota, 30);
  const stampMode = Array.isArray(checkins);
  const stamps = stampMode ? checkins : [];

  const activeStamp =
    selectedIndex != null && selectedIndex >= avail && selectedIndex < totalSlots
      ? stamps[selectedIndex - avail] ?? null
      : null;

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
      <div
        className={"rv-balls" + (stampMode ? " rv-balls--stamps" : "")}
        aria-hidden={stampMode ? undefined : "true"}
      >
        {Array.from({ length: totalSlots }, (_, index) => {
          const isReady = index < remaining;
          if (!stampMode || isReady) {
            return (
              <svg
                key={index}
                viewBox="0 0 24 24"
                className={isReady ? "rv-ready" : "rv-spent"}
                focusable="false"
                aria-hidden="true"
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
            );
          }

          const usedOrder = index - avail;
          const stamp = stamps[usedOrder];
          const clubName = stamp?.name?.trim() || "Riviera Open";
          const formattedDate =
            stamp?.at && Number.isFinite(Date.parse(stamp.at))
              ? stampDate.format(new Date(stamp.at))
              : null;
          const isSelected = selectedIndex === index;
          const label = formattedDate
            ? `Check-in ${usedOrder + 1}: ${clubName} · ${formattedDate}`
            : `Check-in ${usedOrder + 1}: ${clubName}`;

          return (
            <button
              key={stamp?.id || `stamp-${index}`}
              type="button"
              className={
                "rv-stamp" + (isSelected ? " rv-stamp--selected" : "")
              }
              aria-label={label}
              aria-pressed={isSelected}
              title={label}
              onClick={() =>
                setSelectedIndex((prev) => (prev === index ? null : index))
              }
            >
              <ClubEmblem
                name={stamp?.name}
                logo={stamp?.logo}
                size="xs"
                preferFallbackIcon={!stamp?.name}
              />
            </button>
          );
        })}
      </div>

      {stampMode && selectedIndex != null && selectedIndex >= avail && (
        <div className="rv-stamp-detail" aria-label="Detalle del check-in">
          <div className="rv-stamp-detail__main">
            <ClubEmblem
              name={activeStamp?.name}
              logo={activeStamp?.logo}
              size="sm"
              preferFallbackIcon={!activeStamp?.name}
            />
            <div className="rv-stamp-detail__meta">
              <strong>{activeStamp?.name || "Riviera Open"}</strong>
              <span>
                {activeStamp?.at && Number.isFinite(Date.parse(activeStamp.at))
                  ? `${stampDate.format(new Date(activeStamp.at))} · ${formatStatusLabel(activeStamp.method)}`
                  : "Validado · Red Riviera Open"}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="rv-stamp-detail__close"
            aria-label="Cerrar detalle de check-in"
            onClick={() => setSelectedIndex(null)}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
