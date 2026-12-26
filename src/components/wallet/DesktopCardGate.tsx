import React, { useEffect, useRef, useState } from "react";
import { cardPath, profilePath } from "./session";

export const DESKTOP_CARD_MEDIA_QUERY = "(min-width: 1024px)";
const CANONICAL_MOBILE_ORIGIN = "https://appriviera.rivieraopen.com";

export function isDesktopCardViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia(DESKTOP_CARD_MEDIA_QUERY).matches;
}

export function useIsDesktopCardViewport(): boolean {
  const [desktop, setDesktop] = useState<boolean>(isDesktopCardViewport);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function")
      return;
    const mql = window.matchMedia(DESKTOP_CARD_MEDIA_QUERY);
    const sync = () => setDesktop(mql.matches);
    sync();
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", sync);
      return () => mql.removeEventListener("change", sync);
    }
    if (typeof mql.addListener === "function") {
      mql.addListener(sync);
      return () => mql.removeListener(sync);
    }
    return undefined;
  }, []);

  return desktop;
}

export function buildMobileCardShareUrl(rivieraId: string): string {
  return CANONICAL_MOBILE_ORIGIN + cardPath(rivieraId);
}

async function copyText(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      /* fallback debajo */
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function DesktopCardGate({
  rivieraId,
  mode,
  onClose,
}: {
  rivieraId: string;
  mode: "modal" | "page";
  onClose?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const mobileUrl = buildMobileCardShareUrl(rivieraId);
  const profileHref = profilePath(rivieraId);

  const handleCopy = async () => {
    const ok = await copyText(mobileUrl);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 2600);
  };

  return (
    <section
      className={
        "rc29-desktop-gate" +
        (mode === "page" ? " rc29-desktop-gate--page" : "")
      }
      aria-labelledby="rc29-desktop-gate-title"
    >
      {mode === "modal" && onClose && (
        <button
          type="button"
          className="rid-dialog-close rc29-desktop-gate__close"
          aria-label="Cerrar"
          onClick={onClose}
        >
          ×
        </button>
      )}

      <div className="rc29-desktop-gate__mark">
        <img
          src="/riviera-open-isotipo-white.png"
          alt="Riviera Open"
        />
      </div>

      <span className="rc29-desktop-gate__eyebrow">
        RIVIERA PRIVILEGES · VERSIÓN MÓVIL
      </span>

      <h2 id="rc29-desktop-gate-title" className="rc29-desktop-gate__title">
        Ábrela desde tu celular
      </h2>

      <p className="rc29-desktop-gate__copy">
        Tu credencial digital, QR y check-in están diseñados exclusivamente para
        móvil. En escritorio puedes consultar tu perfil y ranking.
      </p>

      <div className="rc29-desktop-gate__actions">
        {mode === "modal" && onClose ? (
          <button
            type="button"
            className="rc29-desktop-gate__primary"
            onClick={onClose}
          >
            Ver mi ranking y perfil
          </button>
        ) : (
          <a className="rc29-desktop-gate__primary" href={profileHref}>
            Ver mi ranking y perfil
          </a>
        )}

        <button
          type="button"
          className="rc29-desktop-gate__copy-btn"
          onClick={() => void handleCopy()}
        >
          {copied ? "✓ Copiado" : "Copiar enlace para mi celular"}
        </button>
        {copied && (
          <span className="rc29-desktop-gate__sr" role="status" aria-live="polite">
            Enlace copiado: {mobileUrl}
          </span>
        )}
      </div>
    </section>
  );
}
