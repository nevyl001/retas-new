import React, { useEffect, useRef, useState } from "react";
import { CourtLines } from "../components/CourtLines";
import { officialClipUrl } from "../utils/paymentLinks";

const CLIP_URL = officialClipUrl();
export const PAGOS_CONCEPT_EXAMPLE = "Reta varonil — Sábado 21 de nov";

export const PagosLandingPage: React.FC = () => {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyExample = async () => {
    const copyWithField = () => {
      const field = document.createElement("textarea");
      field.value = PAGOS_CONCEPT_EXAMPLE;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.left = "-9999px";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(field);
      return ok;
    };

    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(PAGOS_CONCEPT_EXAMPLE);
        } catch {
          if (!copyWithField()) return;
        }
      } else if (!copyWithField()) {
        return;
      }
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="pagos-checkout" aria-labelledby="pagos-pay-title">
      <CourtLines className="pagos-checkout__court" />
      <div className="pagos-checkout__intro">
        <h1 id="pagos-pay-title">REALIZA TU PAGO.</h1>
        <p className="pagos-checkout__lead">
          Asegura tu lugar en el partido en menos de 30 segundos.
        </p>
      </div>

      <div className="pagos-panel">
        <ol className="pagos-steps">
          <li>
            <span className="pagos-step__index">01</span>
            <div>
              <h2>MONTO</h2>
              <p>Ingresa en Clip la cantidad exacta que te indicó el organizador.</p>
            </div>
          </li>
          <li>
            <span className="pagos-step__index">02</span>
            <div>
              <h2>CONCEPTO DE PAGO</h2>
              <p>Escribe el nombre de la reta, torneo o liga por la que pagas.</p>
              <div className="pagos-example">
                <p>{PAGOS_CONCEPT_EXAMPLE}</p>
                <button
                  type="button"
                  className="pagos-copy"
                  onClick={() => void copyExample()}
                  aria-live="polite"
                >
                  {copied ? "¡Copiado!" : "Copiar"}
                </button>
              </div>
            </div>
          </li>
        </ol>

        {CLIP_URL ? (
          <a className="pagos-pay" href={CLIP_URL} target="_blank" rel="noopener noreferrer">
            PAGAR AHORA EN CLIP
            <span aria-hidden="true">↗</span>
            <span className="pagos-sr">, se abre Clip en una pestaña nueva</span>
          </a>
        ) : null}

        <p className="pagos-trust">
          Pago directo y seguro en Clip · Sin registro ni guardado de tarjeta.
        </p>
      </div>
    </section>
  );
};
