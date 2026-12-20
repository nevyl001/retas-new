import React, { useState } from "react";
import type { View } from "./Membership";
import { officialClipUrl } from "../../pagos/utils/paymentLinks";

export function receiptUrl(name: string, rid: string, reference: string) {
  const message = [
    "Hola, realicé mi pago de Riviera Black Card.",
    "",
    "Concepto: BLACK CARD.",
    "Importe: $49 MXN.",
    "Jugador: " + name.replace(/[\r\n]+/g, " ") + ".",
    "Riviera ID: " + rid + ".",
    "Referencia: " + reference + ".",
    "",
    "Adjunto mi comprobante para solicitar la activación.",
  ].join("\n");
  return "https://wa.me/525514745677?text=" + encodeURIComponent(message);
}

export function BlackPayment({ view }: { view: View }) {
  const { state: s, card: c } = view;
  const [notice, say] = useState("");
  const clip = officialClipUrl();
  if (!s.pending) return null;
  return (
    <details open className="rm-pay">
      <summary>Consultar activación de Riviera Black</summary>
      <section className="rm-box">
        <h3>Tu Riviera Black está pendiente de confirmación de pago.</h3>
        <p>Riviera ID · {c.rid}</p>
        <small>Referencia de solicitud</small>
        <code>{s.pending}</code>
        {s.gift && <p>Disfrutas de BLACK por cortesía. No necesitas pagar.</p>}
        {!s.gift && s.payments && clip ? (
          <>
            <strong>Completa tu pago para activar Riviera Black.</strong>
            <p>
              Si ya pagaste, evita repetir el pago. En Clip introduce
              manualmente el importe y la descripción.
            </p>
            <b>$49.00 MXN</b>
            <code>BLACK CARD</code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText("BLACK CARD");
                  say("Concepto copiado.");
                } catch {
                  say("Selecciona y copia BLACK CARD manualmente.");
                }
              }}
            >
              Copiar concepto
            </button>
            <small role="status">{notice}</small>
            <a href={clip} target="_blank" rel="noreferrer">
              Pagar con Clip
            </a>
          </>
        ) : (
          !s.gift && <p>Los cobros están deshabilitados.</p>
        )}
        {s.payments && (
          <>
            <p>
              Una vez realizado tu pago, envíanos tu comprobante por WhatsApp
              para activar tu Riviera Black Card.
            </p>
            <a
              href={receiptUrl(c.name, c.rid, s.pending)}
              target="_blank"
              rel="noreferrer"
            >
              Enviar comprobante por WhatsApp
            </a>
            <small>
              Adjunta el archivo manualmente. El equipo comprobará el ingreso en
              Clip antes de activar BLACK.
            </small>
          </>
        )}
      </section>
    </details>
  );
}
