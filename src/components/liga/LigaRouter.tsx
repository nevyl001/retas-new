import React from "react";
import { LigaDetallePublica } from "./LigaDetallePublica";
import { LigaJornadaPublica } from "./LigaJornadaPublica";
import { LigaGestionar } from "./LigaGestionar";
import { LigaHome } from "./LigaHome";
import { LigaJornadaView } from "./LigaJornada";
import { LigaNueva } from "./LigaNueva";
import { LigaPageShell } from "./LigaPageShell";
import { LigaVerificarCorreoPublica } from "./LigaVerificarCorreoPublica";

export type LigaRoute =
  | { kind: "home" }
  | { kind: "nueva" }
  | { kind: "gestionar"; ligaId: string }
  | { kind: "jornada"; ligaId: string; numero: number }
  | { kind: "publica"; ligaId: string }
  | { kind: "publicaJornada"; ligaId: string; numero: number }
  | { kind: "publicaPantalla"; ligaId: string; numero: number }
  | { kind: "verificarCorreo" }
  | { kind: "unknown" };

export function parseLigaPath(pathname: string): LigaRoute {
  const path = pathname.replace(/\/+$/, "") || "/";

  if (path === "/public/verificar-correo") {
    return { kind: "verificarCorreo" };
  }

  const pantalla = path.match(
    /^\/public\/liga\/([^/]+)\/jornada\/(\d+)\/pantalla$/i
  );
  if (pantalla) {
    return {
      kind: "publicaPantalla",
      ligaId: pantalla[1],
      numero: Number(pantalla[2]),
    };
  }

  const publicaJornada = path.match(
    /^\/public\/liga\/([^/]+)\/jornada\/(\d+)$/i
  );
  if (publicaJornada) {
    return {
      kind: "publicaJornada",
      ligaId: publicaJornada[1],
      numero: Number(publicaJornada[2]),
    };
  }

  const publica = path.match(/^\/public\/liga\/([^/]+)$/i);
  if (publica) return { kind: "publica", ligaId: publica[1] };

  if (path === "/liga") return { kind: "home" };
  if (path === "/liga/nueva") return { kind: "nueva" };

  const gestionar = path.match(/^\/liga\/([^/]+)\/gestionar$/i);
  if (gestionar) return { kind: "gestionar", ligaId: gestionar[1] };

  const jornada = path.match(/^\/liga\/([^/]+)\/jornada\/(\d+)$/i);
  if (jornada) {
    return {
      kind: "jornada",
      ligaId: jornada[1],
      numero: Number(jornada[2]),
    };
  }

  return { kind: "unknown" };
}

export function isLigaPublicPath(pathname: string): boolean {
  const kind = parseLigaPath(pathname).kind;
  return (
    kind === "publica" ||
    kind === "publicaJornada" ||
    kind === "publicaPantalla" ||
    kind === "verificarCorreo"
  );
}

/** Pantalla completa pública solo en la vista pública de jornada/pantalla, no en el resumen público de la liga. */
export function isLigaPublicFullscreenPath(pathname: string): boolean {
  const kind = parseLigaPath(pathname).kind;
  return kind === "publicaJornada" || kind === "publicaPantalla";
}

export const LigaRouter: React.FC<{ pathname: string }> = ({ pathname }) => {
  const route = parseLigaPath(pathname);

  switch (route.kind) {
    case "home":
      return <LigaHome />;
    case "nueva":
      return <LigaNueva />;
    case "gestionar":
      return <LigaGestionar ligaId={route.ligaId} />;
    case "jornada":
      return <LigaJornadaView ligaId={route.ligaId} numero={route.numero} />;
    case "publica":
      return <LigaDetallePublica ligaId={route.ligaId} />;
    case "publicaJornada":
      return (
        <LigaJornadaPublica ligaId={route.ligaId} numero={route.numero} />
      );
    case "publicaPantalla":
      return (
        <LigaJornadaPublica ligaId={route.ligaId} numero={route.numero} />
      );
    case "verificarCorreo":
      return <LigaVerificarCorreoPublica />;
    default:
      return (
        <LigaPageShell>
          <p className="liga-error">Ruta de liga no válida.</p>
        </LigaPageShell>
      );
  }
};
