import { officialClipUrl } from "../../pagos/utils/paymentLinks";
import React from "react";
import type { View } from "./Membership";

export function BlackPayment({
  view,
  renew = false,
}: {
  view: View;
  renew?: boolean;
}) {
  const { card: c, state: s } = view;
  const label = renew ? "Renovar mi BLACK" : "Quiero formar parte";
  if (!s.payments || !s.price || !c.name || !s.selected)
    return <button disabled>{label}</button>;
  const text = [
    renew
      ? "Hola, Riviera Open. Quiero renovar mi membresía Riviera BLACK."
      : "Hola, Riviera Open. Quiero formar parte de Riviera BLACK y disfrutar de los beneficios de Riviera Card Privileges.",
    "Nombre: " + c.name.replace(/[\r\n]+/g, " "),
    "Riviera ID: " + c.rid,
    "Concepto: BLACK CARD · $" +
      s.price +
      " MXN mensuales. Envío el comprobante para su verificación.",
  ].join("\n\n");
  const clip = officialClipUrl();
  return (
    <>
      <p>
        Concepto BLACK CARD · ${s.price} MXN. Envía tu comprobante por WhatsApp.
      </p>
      {clip && (
        <a
          className="rc29-join"
          href={clip}
          target="_blank"
          rel="noopener noreferrer"
        >
          Pagar con Clip
        </a>
      )}
      <a
        className="rc29-join"
        href={"https://wa.me/525514745677?text=" + encodeURIComponent(text)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {label}
      </a>
    </>
  );
}
