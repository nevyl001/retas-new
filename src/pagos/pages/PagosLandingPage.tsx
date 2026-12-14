import React, { useEffect, useMemo, useRef, useState } from "react";
import { officialClipUrl } from "../utils/paymentLinks";

const CLIP_URL = officialClipUrl();

const CONCEPT_CHIPS = ["Reta", "Liga Flex", "Torneo", "Otro"] as const;
type ConceptChip = (typeof CONCEPT_CHIPS)[number];

type CopiedTarget = "monto" | "concepto" | null;

function sanitizeQueryParam(raw: string | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, " ").trim().slice(0, 100);
  return clean || null;
}

function parseMontoFromSearch(raw: string | null): {
  display: string;
  copyValue: string;
} | null {
  const clean = sanitizeQueryParam(raw);
  if (!clean) return null;
  const numericOnly = clean.replace(/[$,\s]/g, "").replace(/mxn$/i, "").trim();
  const num = Number(numericOnly);
  if (numericOnly && Number.isFinite(num) && num > 0) {
    const formatted = Number.isInteger(num)
      ? `$${num.toLocaleString("es-MX")} MXN`
      : `$${num.toLocaleString("es-MX", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} MXN`;
    return {
      display: formatted,
      copyValue: Number.isInteger(num) ? String(num) : num.toFixed(2),
    };
  }
  return {
    display: clean,
    copyValue: clean,
  };
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  const copyWithField = () => {
    const field = document.createElement("textarea");
    field.value = text;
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
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return copyWithField();
      }
    }
    return copyWithField();
  } catch {
    return false;
  }
}

export const PagosLandingPage: React.FC = () => {
  const urlPrefill = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    const params = new URLSearchParams(search);
    return {
      monto: parseMontoFromSearch(params.get("monto")),
      concepto: sanitizeQueryParam(params.get("concepto")),
    };
  }, []);

  const [conceptType, setConceptType] = useState<ConceptChip | null>(null);
  const [conceptDetail, setConceptDetail] = useState("");
  const [userEditedConcept, setUserEditedConcept] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<CopiedTarget>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const trimmedDetail = conceptDetail.replace(/\s+/g, " ").trim();

  const builtConcept = useMemo(() => {
    if (!userEditedConcept && urlPrefill.concepto) {
      return urlPrefill.concepto;
    }
    if (conceptType && trimmedDetail) {
      return conceptType === "Otro"
        ? trimmedDetail
        : `${conceptType} · ${trimmedDetail}`;
    }
    if (conceptType) return conceptType;
    if (trimmedDetail) return trimmedDetail;
    return "";
  }, [userEditedConcept, urlPrefill.concepto, conceptType, trimmedDetail]);

  const handleCopy = async (target: "monto" | "concepto", text: string) => {
    if (!text) return;
    const ok = await writeTextToClipboard(text);
    if (!ok) {
      setCopiedTarget(null);
      return;
    }
    setCopiedTarget(target);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedTarget(null), 1800);
  };

  return (
    <section className="pagos-checkout" aria-labelledby="pagos-pay-title">
      <div className="pagos-checkout__intro">
        <h1 id="pagos-pay-title">REALIZA TU PAGO</h1>
        <p className="pagos-checkout__lead">
          Completa tu pago en Clip en menos de 30 segundos.
        </p>
      </div>

      <div className="pagos-panel">
        <ol className="pagos-steps">
          <li>
            <span className="pagos-step__index">01</span>
            <div className="pagos-step__body">
              <h2>MONTO</h2>
              {urlPrefill.monto ? (
                <div className="pagos-ready-row">
                  <strong className="pagos-ready-row__value pagos-ready-row__value--amount">
                    {urlPrefill.monto.display}
                  </strong>
                  <button
                    type="button"
                    className={`pagos-copy${
                      copiedTarget === "monto" ? " is-copied" : ""
                    }`}
                    onClick={() =>
                      void handleCopy("monto", urlPrefill.monto!.copyValue)
                    }
                    aria-live="polite"
                  >
                    {copiedTarget === "monto" ? "¡Copiado! ✓" : "Copiar"}
                  </button>
                </div>
              ) : (
                <p className="pagos-step__hint">
                  Ingresa en Clip la cantidad exacta que te indicó el organizador.
                </p>
              )}
            </div>
          </li>

          <li>
            <span className="pagos-step__index">02</span>
            <div className="pagos-step__body">
              <h2>CONCEPTO DE PAGO</h2>

              <div
                className="pagos-chips"
                role="group"
                aria-label="Tipo de pago"
              >
                {CONCEPT_CHIPS.map((chip) => {
                  const active = conceptType === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      aria-pressed={active}
                      className={`pagos-chip${active ? " is-active" : ""}`}
                      onClick={() => {
                        setUserEditedConcept(true);
                        setConceptType((prev) => (prev === chip ? null : chip));
                      }}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>

              <label className="pagos-input-wrap">
                <span className="pagos-sr">Tu nombre o jornada</span>
                <input
                  type="text"
                  className="pagos-input"
                  value={conceptDetail}
                  placeholder="Tu nombre o jornada (ej. Carlos M. · J3)"
                  maxLength={80}
                  onChange={(e) => {
                    setUserEditedConcept(true);
                    setConceptDetail(e.target.value);
                  }}
                />
              </label>

              {builtConcept ? (
                <div className="pagos-ready-row">
                  <p className="pagos-ready-row__value">{builtConcept}</p>
                  <button
                    type="button"
                    className={`pagos-copy${
                      copiedTarget === "concepto" ? " is-copied" : ""
                    }`}
                    onClick={() => void handleCopy("concepto", builtConcept)}
                    aria-live="polite"
                  >
                    {copiedTarget === "concepto" ? "¡Copiado! ✓" : "Copiar"}
                  </button>
                </div>
              ) : null}
            </div>
          </li>
        </ol>

        {CLIP_URL ? (
          <a
            className="pagos-pay"
            href={CLIP_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            PAGAR AHORA EN CLIP
            <span aria-hidden="true">↗</span>
            <span className="pagos-sr">, se abre Clip en una pestaña nueva</span>
          </a>
        ) : null}

        <p className="pagos-trust">
          Pago directo y seguro en Clip · Sin registro.
        </p>
      </div>
    </section>
  );
};
