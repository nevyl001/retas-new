import React from "react";
import type { View } from "./Membership";

export const BLACK_WHATSAPP_NUMBER = "525514745677";

export function buildBlackWhatsAppMessage(view: View, renew = false): string {
  const { card: c, state: s } = view;
  const cleanName = (c.name || "").replace(/[\r\n]+/g, " ").trim();
  const planLabel = s.plan === "BLACK" ? "BLACK" : "ESSENTIAL";
  const price = s.price ?? 99;
  return [
    renew
      ? `Hola, Riviera Open. Quiero gestionar o renovar mi membresía RIVIERA BLACK ($${price} MXN / mes).`
      : `Hola, Riviera Open. Quiero solicitar la activación de RIVIERA BLACK ($${price} MXN / mes).`,
    `Nombre: ${cleanName}`,
    `Riviera ID: ${c.rid}`,
    `Plan actual: ${planLabel}`,
  ].join("\n\n");
}

export function buildBlackWhatsAppUrl(view: View, renew = false): string {
  return (
    "https://wa.me/" +
    BLACK_WHATSAPP_NUMBER +
    "?text=" +
    encodeURIComponent(buildBlackWhatsAppMessage(view, renew))
  );
}

export function BlackPayment({
  view,
  renew = false,
  compact = false,
}: {
  view: View;
  renew?: boolean;
  compact?: boolean;
}) {
  const { card: c, state: s } = view;
  const label = renew
    ? "Gestionar BLACK por WhatsApp"
    : "Solicitar BLACK por WhatsApp";
  if (!(s.whatsappBlack || s.payments) || !s.price || !c.name || !s.selected) {
    return (
      <button type="button" className="rc29-join rc29-join--disabled" disabled>
        {label}
      </button>
    );
  }
  const href = buildBlackWhatsAppUrl(view, renew);
  return (
    <div className="rc29-wa-block">
      {!compact && (
        <p className="rc29-wa-note">
          RIVIERA BLACK · ${s.price} MXN / mes · Activación asistida por WhatsApp.
          Sin cobros en la app ni renovación automática.
        </p>
      )}
      <a
        className="rc29-join rc29-join--wa"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className="rc29-wa-dot" aria-hidden="true" />
        <span>{label}</span>
      </a>
    </div>
  );
}
