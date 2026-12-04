import React, { useEffect, useReducer, useState } from "react";
import {
  getIsBrandingReady,
  getIsBrandingTransitioning,
  subscribeBrandingTransition,
} from "./brandingTransition";

interface BrandingTransitionGateProps {
  children: React.ReactNode;
}

/**
 * Espera el branding inicial antes del primer paint de la app.
 * Tras el primer ready, **no desmonta** el árbol en restores/token refresh:
 * el splash lo cubre `html.branding-transitioning` en index.html.
 * Desmontar aquí borraba formularios y navegación al volver de otra pestaña
 * (p. ej. /rivieracam con sesión AppRiviera).
 */
export const BrandingTransitionGate: React.FC<BrandingTransitionGateProps> = ({
  children,
}) => {
  const [, revision] = useReducer((n: number) => n + 1, 0);
  const [everReady, setEverReady] = useState(() => getIsBrandingReady());

  useEffect(() => subscribeBrandingTransition(() => revision()), []);

  const isTransitioning = getIsBrandingTransitioning();
  const isReady = getIsBrandingReady();

  useEffect(() => {
    if (isReady) setEverReady(true);
  }, [isReady, revision]);

  if (!everReady && (isTransitioning || !isReady)) {
    return null;
  }

  return <>{children}</>;
};
