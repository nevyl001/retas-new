import React from "react";
import "./rivieracam-logo-frame.css";

type Props = {
  logoUrl?: string | null;
  clubName: string;
  size?: "card" | "header";
  className?: string;
};

/**
 * Regla compartida de presentación del logo de club en Riviera Cam:
 * - object-fit: contain, proporciones y colores originales, espacio interior.
 * - Reutilizada en el directorio de /rivieracam, el encabezado de canchas y
 *   la vista previa del editor en Admin principal → Riviera Cam.
 */
export const RivieraCamClubLogoFrame: React.FC<Props> = ({
  logoUrl,
  clubName,
  size = "card",
  className = "",
}) => {
  const initial = (clubName.trim() || "?").slice(0, 1).toUpperCase();
  return (
    <span
      className={`rcam-logo-frame rcam-logo-frame--${size}${
        className ? ` ${className}` : ""
      }`}
    >
      {logoUrl ? (
        <img className="rcam-logo-frame__img" src={logoUrl} alt="" />
      ) : (
        <span className="rcam-logo-frame__mark" aria-hidden="true">
          {initial}
        </span>
      )}
    </span>
  );
};
