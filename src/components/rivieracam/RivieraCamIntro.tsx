import React, { useLayoutEffect, useRef, useState } from "react";
import "./rivieraCamIntro.css";

const SEEN_KEY = "rivieracam.intro.v1";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function firstVisit() {
  try {
    return sessionStorage.getItem(SEEN_KEY) !== "1";
  } catch {
    return true;
  }
}

export function RivieraCamIntro({ force = false }: { force?: boolean }) {
  const [visible, setVisible] = useState(() => force || firstVisit());
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const overlay = dialog.current;
    if (!visible || !overlay) return;

    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      // El almacenamiento privado nunca debe impedir el acceso.
    }

    const motion = window.matchMedia?.(REDUCED_MOTION);
    if (motion?.matches || !overlay.showModal) {
      setVisible(false);
      return;
    }

    // El diálogo aísla el foco sin retrasar la consulta de sesión.
    overlay.showModal();
    const finish = () => setVisible(false);
    motion?.addEventListener?.("change", finish);
    // Respaldo si una hoja de estilos cancela la animación.
    const timer = window.setTimeout(finish, 2050);
    return () => {
      window.clearTimeout(timer);
      motion?.removeEventListener?.("change", finish);
      overlay.close();
    };
  }, [visible]);

  if (!visible) return null;
  return (
    <dialog
      ref={dialog}
      className="rcam rcam-intro"
      aria-labelledby="rcam-intro-title"
      onCancel={() => setVisible(false)}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setVisible(false);
      }}
    >
      <div className="rcam-intro__lockup">
        <img src="/logo-riviera.png" alt="Riviera Open" width="100" height="100" />
        <p className="rcam-intro__label">RIVIERA CAM</p>
        <p className="rcam-intro__title" id="rcam-intro-title">
          <span><span>Elevando el nivel</span></span>{" "}
          <span><em>del pádel</em></span>
        </p>
      </div>
      <button
        type="button"
        className="rcam-intro__skip"
        aria-label="Saltar introducción"
        onClick={() => setVisible(false)}
      >
        Saltar
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <path d="M2 8h11m-5-5 5 5-5 5" stroke="currentColor" fill="none" />
        </svg>
      </button>
    </dialog>
  );
}
