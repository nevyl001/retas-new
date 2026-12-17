import React from "react";
import { GestionGrupos } from "./GestionGrupos";
import { TorneoExpressInicio } from "./TorneoExpressInicio";
import { CrearTorneoExpressPage } from "./CrearTorneoExpressPage";
import { EventosLista } from "./EventosLista";
import { EventoDetalle } from "./EventoDetalle";
import { EventoNuevaCategoria } from "./EventoNuevaCategoria";
import { TorneosExpressLista } from "./TorneosExpressLista";
import { VistaPublicaEvento } from "./public/VistaPublicaEvento";
import { VistaPublicaEventoEnVivo } from "./public/VistaPublicaEventoEnVivo";
import { TePageShell } from "./TePageShell";
import { VistaPublicaEliminatoria } from "./VistaPublicaEliminatoria";
import { VistaAvisoCuadro } from "./public/VistaAvisoCuadro";
import { VistaPublicaGeneral } from "./VistaPublicaGeneral";
import { VistaPublicaGrupo } from "./VistaPublicaGrupo";
import { VistaPublicaGrupos } from "./VistaPublicaGrupos";
import { VistaPublicaInicio } from "./VistaPublicaInicio";

export type TorneoExpressRoute =
  | { kind: "home" }
  | { kind: "nuevo" }
  | { kind: "eventos" }
  | { kind: "lista-express" }
  | { kind: "evento"; eventoId: string }
  | { kind: "evento-nueva-categoria"; eventoId: string }
  | { kind: "evento-publico"; slug: string }
  | { kind: "evento-en-vivo"; slug: string }
  | { kind: "torneo-en-vivo"; torneoId: string }
  | { kind: "gestionar"; torneoId: string }
  | { kind: "inicio"; torneoId: string }
  | { kind: "grupo"; torneoId: string; grupoId: string }
  | { kind: "general"; torneoId: string }
  | { kind: "grupos"; torneoId: string }
  | { kind: "eliminatoria"; torneoId: string }
  | { kind: "aviso-cuadro" }
  | { kind: "unknown" };

export function parseTorneoExpressPath(
  pathname: string,
  search?: string
): TorneoExpressRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  const query =
    search !== undefined
      ? search
      : typeof window !== "undefined"
        ? window.location.search
        : "";
  if (path === "/torneo-express") return { kind: "home" };
  if (path === "/torneo-express/nuevo") return { kind: "nuevo" };
  if (path === "/torneo-express/eventos") return { kind: "eventos" };
  if (path === "/torneo-express/lista") return { kind: "lista-express" };
  if (path === "/torneo-express/aviso-cuadro") return { kind: "aviso-cuadro" };

  // Público: /eventos/{slug}/en-vivo (pantalla de canchas para TV/proyector)
  const eventoEnVivo = path.match(/^\/eventos\/([^/]+)\/en-vivo$/);
  if (eventoEnVivo) {
    return { kind: "evento-en-vivo", slug: decodeURIComponent(eventoEnVivo[1]) };
  }

  // Público: /eventos/{slug} (arquitectura multi-categoría)
  const eventoPublico = path.match(/^\/eventos\/([^/]+)$/);
  if (eventoPublico) {
    return { kind: "evento-publico", slug: decodeURIComponent(eventoPublico[1]) };
  }

  const nuevaCat = path.match(
    /^\/torneo-express\/evento\/([^/]+)\/nueva-categoria$/
  );
  if (nuevaCat) {
    return { kind: "evento-nueva-categoria", eventoId: nuevaCat[1] };
  }
  const evento = path.match(/^\/torneo-express\/evento\/([^/]+)$/);
  if (evento) return { kind: "evento", eventoId: evento[1] };
  const gestionar = path.match(/^\/torneo-express\/([^/]+)\/gestionar$/);
  if (gestionar) return { kind: "gestionar", torneoId: gestionar[1] };
  // Público: /torneo-express/{id}/en-vivo (pantalla de canchas de una categoría)
  const torneoEnVivo = path.match(/^\/torneo-express\/([^/]+)\/en-vivo$/);
  if (torneoEnVivo) {
    return {
      kind: "torneo-en-vivo",
      torneoId: decodeURIComponent(torneoEnVivo[1]),
    };
  }
  const grupo = path.match(/^\/torneo-express\/([^/]+)\/grupo\/([^/]+)$/);
  if (grupo) return { kind: "grupo", torneoId: grupo[1], grupoId: grupo[2] };
  const general = path.match(/^\/torneo-express\/([^/]+)\/general$/);
  if (general) return { kind: "general", torneoId: general[1] };
  const grupos = path.match(/^\/torneo-express\/([^/]+)\/grupos$/);
  if (grupos) return { kind: "grupos", torneoId: grupos[1] };
  const eliminatoria = path.match(/^\/torneo-express\/([^/]+)\/eliminatoria$/);
  if (eliminatoria) return { kind: "eliminatoria", torneoId: eliminatoria[1] };
  const torneoRoot = path.match(/^\/torneo-express\/([^/]+)$/);
  if (torneoRoot) {
    const torneoId = decodeURIComponent(torneoRoot[1]);
    if (torneoId !== "evento") {
      if (query) {
        try {
          const sp = new URLSearchParams(query);
          const vista = (sp.get("vista") ?? "").trim().toLowerCase();
          const hasGrupo = Boolean((sp.get("grupo") ?? "").trim());
          if (vista === "grupos" || hasGrupo) {
            return { kind: "grupos", torneoId };
          }
          if (vista === "eliminatoria") {
            return { kind: "eliminatoria", torneoId };
          }
        } catch {
          /* ignore */
        }
      }
      return { kind: "inicio", torneoId };
    }
  }
  return { kind: "unknown" };
}

export function isTorneoExpressPublicPath(pathname: string): boolean {
  const route = parseTorneoExpressPath(pathname);
  return (
    route.kind === "inicio" ||
    route.kind === "evento-publico" ||
    route.kind === "evento-en-vivo" ||
    route.kind === "torneo-en-vivo" ||
    route.kind === "grupo" ||
    route.kind === "general" ||
    route.kind === "grupos" ||
    route.kind === "eliminatoria" ||
    route.kind === "aviso-cuadro"
  );
}

export const TorneoExpressRouter: React.FC<{ pathname: string }> = ({
  pathname,
}) => {
  const route = parseTorneoExpressPath(pathname);

  switch (route.kind) {
    case "home":
      return <TorneoExpressInicio />;
    case "nuevo":
      return <CrearTorneoExpressPage />;
    case "eventos":
      return <EventosLista />;
    case "lista-express":
      return <TorneosExpressLista />;
    case "evento":
      return <EventoDetalle eventoId={route.eventoId} />;
    case "evento-nueva-categoria":
      return <EventoNuevaCategoria eventoId={route.eventoId} />;
    case "evento-publico":
      return <VistaPublicaEvento slug={route.slug} />;
    case "evento-en-vivo":
      return <VistaPublicaEventoEnVivo slug={route.slug} />;
    case "torneo-en-vivo":
      return <VistaPublicaEventoEnVivo torneoId={route.torneoId} />;
    case "gestionar":
      return <GestionGrupos torneoId={route.torneoId} />;
    case "inicio":
      return <VistaPublicaInicio torneoId={route.torneoId} />;
    case "grupo":
      return (
        <VistaPublicaGrupo torneoId={route.torneoId} grupoId={route.grupoId} />
      );
    case "general":
      return <VistaPublicaGeneral torneoId={route.torneoId} />;
    case "grupos":
      return <VistaPublicaGrupos torneoId={route.torneoId} />;
    case "eliminatoria":
      return <VistaPublicaEliminatoria torneoId={route.torneoId} />;
    case "aviso-cuadro":
      return <VistaAvisoCuadro />;
    default:
      return (
        <TePageShell>
          <p className="te-error">Ruta de torneo no válida.</p>
        </TePageShell>
      );
  }
};
