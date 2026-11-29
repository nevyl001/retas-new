export interface PublicacionOficialEstado {
  rivieraId: string | null;
  officialPlayerKey?: string | null;
  esCedido: boolean;
  publicadoGlobal: boolean;
  publicacionPropia: boolean;
  perfilPublicadoId?: string | null;
  origenOrganizadorId: string | null;
  origenNombre: string | null;
  conflicto: boolean;
  puedePublicar: boolean;
  puedeRetirar: boolean;
  motivoBloqueo: string | null;
}

export interface PublicacionOficialResult {
  ok: boolean;
  code:
    | "publicado"
    | "ya_publicado"
    | "retirado"
    | "sin_cambio"
    | "conflicto"
    | "prohibido"
    | "no_autorizado";
  publicado: boolean;
  perfilPublicadoId: string | null;
  origenNombre: string | null;
  organizadorPublicadoId: string | null;
}

export interface PublicacionMasivaResult {
  ok: boolean;
  publicados: number;
  yaPublicados: number;
  retirados: number;
  conflictos: number;
  bloqueados: number;
  noAutorizados: number;
}

export interface ControlPublicacionOficial {
  checked: boolean;
  disabled: boolean;
  title: string;
  nota: string | null;
  notaTono: "muted" | "conflicto";
}

export function publicacionLocalFallback(
  visible: boolean,
  archivado: boolean
): PublicacionOficialEstado {
  return {
    rivieraId: null,
    esCedido: false,
    publicadoGlobal: visible,
    publicacionPropia: visible,
    origenOrganizadorId: null,
    origenNombre: null,
    conflicto: false,
    puedePublicar: !archivado && !visible,
    puedeRetirar: !archivado && visible,
    motivoBloqueo: archivado ? "El jugador está archivado." : null,
  };
}

export function controlPublicacionOficial(
  estado: PublicacionOficialEstado,
  archivado: boolean
): ControlPublicacionOficial {
  const origen = estado.origenNombre ? ` Origen: ${estado.origenNombre}.` : "";

  if (archivado) {
    return {
      checked: estado.publicadoGlobal,
      disabled: true,
      title: "El jugador está archivado.",
      nota: null,
      notaTono: "muted",
    };
  }

  if (estado.conflicto) {
    return {
      checked: estado.publicadoGlobal,
      disabled: true,
      title:
        "Esta identidad tiene más de una publicación o perfiles enlazados a identidades distintas. No se eliminó ni se fusionó ningún jugador.",
      nota: "Conflicto de identidad",
      notaTono: "conflicto",
    };
  }

  if (estado.esCedido && estado.publicadoGlobal) {
    return {
      checked: true,
      disabled: true,
      title: `Ya publicado en sitio oficial. Esta cuenta tiene acceso a la identidad, no una ficha oficial propia.${origen}`,
      nota: estado.origenNombre
        ? `Ya publicado en sitio oficial · ${estado.origenNombre}`
        : "Ya publicado en sitio oficial",
      notaTono: "muted",
    };
  }

  if (estado.esCedido && !estado.puedePublicar) {
    return {
      checked: false,
      disabled: true,
      title: `La cuenta propietaria publica esta identidad.${origen}`,
      nota: "Cedido",
      notaTono: "muted",
    };
  }

  if (estado.esCedido && estado.puedePublicar) {
    return {
      checked: false,
      disabled: false,
      title: `Publica la identidad global existente, en la cuenta de origen.${origen}`,
      nota: "Cedido",
      notaTono: "muted",
    };
  }

  if (estado.publicadoGlobal && estado.puedeRetirar) {
    return {
      checked: true,
      disabled: false,
      title: "Publicado en el sitio oficial. Puedes retirarlo.",
      nota: null,
      notaTono: "muted",
    };
  }

  if (estado.publicadoGlobal) {
    return {
      checked: true,
      disabled: true,
      title: estado.motivoBloqueo ?? "Ya publicado en sitio oficial.",
      nota: "Ya publicado en sitio oficial",
      notaTono: "muted",
    };
  }

  return {
    checked: false,
    disabled: !estado.puedePublicar,
    title: estado.puedePublicar
      ? "Publicar en el sitio oficial."
      : (estado.motivoBloqueo ?? "No se puede publicar esta identidad."),
    nota: null,
    notaTono: "muted",
  };
}

export function mensajePublicacionIndividual(
  nombre: string,
  result: PublicacionOficialResult
): string {
  if (result.code === "publicado") {
    return `«${nombre}» publicado en el sitio oficial.`;
  }
  if (result.code === "ya_publicado") {
    return `«${nombre}» ya está publicado en el sitio oficial.`;
  }
  if (result.code === "retirado") {
    return `«${nombre}» quitado del sitio oficial.`;
  }
  if (result.code === "conflicto") {
    return `«${nombre}» tiene un conflicto de identidad. No se publicó ni se fusionó.`;
  }
  if (result.code === "prohibido") {
    return `«${nombre}» no puede tener una publicación independiente.`;
  }
  if (result.code === "no_autorizado") {
    return "No tienes permiso para cambiar esta publicación.";
  }
  return `«${nombre}» no cambió su publicación.`;
}

export function mensajePublicacionMasiva(
  result: PublicacionMasivaResult,
  publicar: boolean
): string {
  if (!result.ok) {
    return "No tienes permiso para cambiar estas publicaciones.";
  }
  const partes: string[] = [];
  if (result.publicados > 0) {
    partes.push(`${result.publicados} publicados en la identidad global`);
  }
  if (result.retirados > 0) {
    partes.push(`${result.retirados} retirados del sitio oficial`);
  }
  if (result.yaPublicados > 0) {
    partes.push(
      publicar
        ? `${result.yaPublicados} ya estaban publicados y no se duplicaron`
        : `${result.yaPublicados} siguen publicados en su identidad global`
    );
  }
  if (result.bloqueados > 0) {
    partes.push(`${result.bloqueados} se dejaron sin cambio`);
  }
  if (result.conflictos > 0) {
    partes.push(`${result.conflictos} con conflicto de identidad, sin fusionar`);
  }
  if (result.noAutorizados > 0) {
    partes.push(`${result.noAutorizados} sin permiso`);
  }
  if (partes.length === 0) {
    return publicar
      ? "Nadie nuevo pasó al sitio oficial."
      : "No se retiró ninguna publicación.";
  }
  return partes.join(". ") + ".";
}

export type PublicacionSeleccionCategoria =
  | "elegible"
  | "ya_publicado"
  | "no_elegible";

export interface PublicacionSeleccionJugadorInput {
  id: string;
  nombre: string;
  estado: string;
  publicacion: PublicacionOficialEstado;
}

export interface PublicacionSeleccionItem {
  jugadorId: string;
  nombre: string;
  rivieraId: string | null;
  esCedido: boolean;
  origenNombre: string | null;
  fueraDeFiltro: boolean;
  categoria: PublicacionSeleccionCategoria;
  motivo: string;
}

export interface PublicacionSeleccionPlan {
  items: PublicacionSeleccionItem[];
  elegibles: PublicacionSeleccionItem[];
  yaPublicados: PublicacionSeleccionItem[];
  noElegibles: PublicacionSeleccionItem[];
  fueraDeFiltroCount: number;
  canConfirm: boolean;
}

export function classifyJugadorForPublication(
  j: PublicacionSeleccionJugadorInput,
  fueraDeFiltro = false
): PublicacionSeleccionItem {
  const archivado = j.estado === "archivado";
  const pub = j.publicacion;

  let categoria: PublicacionSeleccionCategoria;
  let motivo: string;

  if (archivado) {
    categoria = "no_elegible";
    motivo = "El jugador está archivado.";
  } else if (pub.conflicto) {
    categoria = "no_elegible";
    motivo =
      pub.motivoBloqueo ??
      "Conflicto de identidad: no se publicará ni se fusionará.";
  } else if (pub.publicadoGlobal) {
    categoria = "ya_publicado";
    motivo = pub.origenNombre
      ? `Ya publicado en sitio oficial (${pub.origenNombre}). Se omitirá sin duplicar.`
      : "Ya publicado en el sitio oficial. Se omitirá.";
  } else if (!pub.puedePublicar) {
    categoria = "no_elegible";
    motivo =
      pub.motivoBloqueo ??
      (pub.esCedido
        ? "La cuenta propietaria publica esta identidad."
        : "No elegible para publicar según las reglas actuales.");
  } else {
    categoria = "elegible";
    motivo =
      pub.esCedido && pub.origenNombre
        ? `Publicará su identidad global (origen: ${pub.origenNombre}).`
        : "Listo para publicar en el sitio oficial.";
  }

  return {
    jugadorId: j.id,
    nombre: j.nombre,
    rivieraId: pub.rivieraId,
    esCedido: pub.esCedido,
    origenNombre: pub.origenNombre,
    fueraDeFiltro,
    categoria,
    motivo,
  };
}

export function getOfficialIdentityKey(
  j: PublicacionSeleccionJugadorInput
): string {
  const key =
    j.publicacion.officialPlayerKey?.trim() ||
    j.publicacion.rivieraId?.trim() ||
    j.publicacion.perfilPublicadoId?.trim() ||
    j.id;
  return key.toLowerCase();
}

export interface RetiroPermisoResolucion {
  canRetirar: boolean;
  targetOrganizadorId: string;
  targetJugadorId: string;
  motivo: string;
}

export function resolveRetiroPublicacionOficial(
  j: PublicacionSeleccionJugadorInput,
  organizadorId: string
): RetiroPermisoResolucion {
  const pub = j.publicacion;
  if (j.estado === "archivado") {
    return {
      canRetirar: false,
      targetOrganizadorId: organizadorId,
      targetJugadorId: j.id,
      motivo: "El jugador está archivado.",
    };
  }
  if (pub.conflicto) {
    return {
      canRetirar: false,
      targetOrganizadorId: organizadorId,
      targetJugadorId: j.id,
      motivo:
        pub.motivoBloqueo ??
        "Conflicto de identidad: no se puede retirar automáticamente.",
    };
  }
  if (!pub.publicadoGlobal) {
    return {
      canRetirar: false,
      targetOrganizadorId: organizadorId,
      targetJugadorId: j.id,
      motivo: "No está publicado en el sitio oficial.",
    };
  }
  if (pub.puedeRetirar) {
    return {
      canRetirar: true,
      targetOrganizadorId: organizadorId,
      targetJugadorId: j.id,
      motivo: "Se retirará del sitio oficial.",
    };
  }
  if (
    pub.esCedido &&
    pub.perfilPublicadoId &&
    pub.origenOrganizadorId
  ) {
    return {
      canRetirar: true,
      targetOrganizadorId: pub.origenOrganizadorId,
      targetJugadorId: pub.perfilPublicadoId,
      motivo: pub.origenNombre
        ? `Se retirará su identidad oficial (origen: ${pub.origenNombre}).`
        : "Se retirará su identidad oficial.",
    };
  }
  return {
    canRetirar: false,
    targetOrganizadorId: organizadorId,
    targetJugadorId: j.id,
    motivo:
      pub.motivoBloqueo ?? "No tienes permiso para retirar esta publicación.",
  };
}

export function isElegibleParaPublicar(
  j: PublicacionSeleccionJugadorInput
): boolean {
  return classifyJugadorForPublication(j).categoria === "elegible";
}

export function isAccionableEnModoPublicacion(
  j: PublicacionSeleccionJugadorInput,
  organizadorId: string
): boolean {
  return (
    isElegibleParaPublicar(j) ||
    resolveRetiroPublicacionOficial(j, organizadorId).canRetirar
  );
}

export function classifySelectedForPublication(
  jugadores: readonly PublicacionSeleccionJugadorInput[],
  selectedIds: ReadonlySet<string>,
  visibleIds: ReadonlySet<string>
): PublicacionSeleccionPlan {
  const items: PublicacionSeleccionItem[] = [];
  const elegibles: PublicacionSeleccionItem[] = [];
  const yaPublicados: PublicacionSeleccionItem[] = [];
  const noElegibles: PublicacionSeleccionItem[] = [];
  const seenIdentityKeys = new Set<string>();

  for (const j of jugadores) {
    if (!selectedIds.has(j.id)) continue;

    const identityKey = getOfficialIdentityKey(j);
    if (seenIdentityKeys.has(identityKey)) continue;
    seenIdentityKeys.add(identityKey);

    const item = classifyJugadorForPublication(j, !visibleIds.has(j.id));

    items.push(item);
    if (item.categoria === "elegible") elegibles.push(item);
    else if (item.categoria === "ya_publicado") yaPublicados.push(item);
    else noElegibles.push(item);
  }

  return {
    items,
    elegibles,
    yaPublicados,
    noElegibles,
    fueraDeFiltroCount: items.filter((i) => i.fueraDeFiltro).length,
    canConfirm: elegibles.length > 0,
  };
}

export interface RetiroSeleccionItem {
  identityKey: string;
  jugadorId: string;
  rowIds: string[];
  targetOrganizadorId: string;
  targetJugadorId: string;
  nombre: string;
  rivieraId: string | null;
  esCedido: boolean;
  origenNombre: string | null;
  fueraDeFiltro: boolean;
  motivo: string;
}

export interface RetiroSeleccionPlan {
  retirables: RetiroSeleccionItem[];
  omitidosCount: number;
  fueraDeFiltroCount: number;
  canConfirm: boolean;
}

export function classifySelectedForUnpublication(
  jugadores: readonly PublicacionSeleccionJugadorInput[],
  selectedIds: ReadonlySet<string>,
  visibleIds: ReadonlySet<string>,
  organizadorId: string
): RetiroSeleccionPlan {
  const retirables: RetiroSeleccionItem[] = [];
  const byIdentity = new Map<string, RetiroSeleccionItem>();
  let omitidosCount = 0;

  for (const j of jugadores) {
    if (!selectedIds.has(j.id)) continue;

    const resolucion = resolveRetiroPublicacionOficial(j, organizadorId);
    if (!resolucion.canRetirar) {
      omitidosCount += 1;
      continue;
    }

    const identityKey = getOfficialIdentityKey(j);
    const existing = byIdentity.get(identityKey);
    if (existing) {
      existing.rowIds.push(j.id);
      if (!visibleIds.has(j.id)) {
        existing.fueraDeFiltro = true;
      }
      continue;
    }

    const item: RetiroSeleccionItem = {
      identityKey,
      jugadorId: j.id,
      rowIds: [j.id],
      targetOrganizadorId: resolucion.targetOrganizadorId,
      targetJugadorId: resolucion.targetJugadorId,
      nombre: j.nombre,
      rivieraId: j.publicacion.rivieraId,
      esCedido: j.publicacion.esCedido,
      origenNombre: j.publicacion.origenNombre,
      fueraDeFiltro: !visibleIds.has(j.id),
      motivo: resolucion.motivo,
    };
    byIdentity.set(identityKey, item);
    retirables.push(item);
  }

  return {
    retirables,
    omitidosCount,
    fueraDeFiltroCount: retirables.filter((i) => i.fueraDeFiltro).length,
    canConfirm: retirables.length > 0,
  };
}

export interface RetiroLoteIntento {
  item: RetiroSeleccionItem;
  result?: PublicacionOficialResult | null;
  errorMessage?: string;
  lostResponse?: boolean;
}

export interface RetiroLoteYaRetirado {
  jugadorId: string;
  nombre: string;
  rivieraId: string | null;
}

export interface RetiroLoteResumen {
  retirados: number;
  omitidos: number;
  yaRetiradosEnServidor: RetiroLoteYaRetirado[];
  fallidos: PublicacionLoteFallo[];
  reintentablesIds: string[];
  verificadoTrasPerdidaRespuesta: boolean;
}

export function reconcileRetiroPublicacionLote(
  intentos: readonly RetiroLoteIntento[],
  refreshedJugadores: readonly PublicacionSeleccionJugadorInput[],
  organizadorId: string
): RetiroLoteResumen {
  const byId = new Map<string, PublicacionSeleccionJugadorInput>();
  for (const j of refreshedJugadores) {
    byId.set(j.id, j);
  }

  let retirados = 0;
  let omitidos = 0;
  const yaRetiradosEnServidor: RetiroLoteYaRetirado[] = [];
  const fallidos: PublicacionLoteFallo[] = [];
  const reintentablesIds: string[] = [];
  let verificadoTrasPerdidaRespuesta = false;

  for (const intento of intentos) {
    const { item, result, errorMessage, lostResponse } = intento;
    const latest = byId.get(item.jugadorId);

    if (lostResponse || errorMessage) {
      verificadoTrasPerdidaRespuesta = true;
      if (latest && !latest.publicacion.publicadoGlobal) {
        retirados += 1;
        continue;
      }
      const latestCanRetry = latest
        ? resolveRetiroPublicacionOficial(latest, organizadorId).canRetirar
        : true;
      const motivo =
        !latestCanRetry && latest?.publicacion.motivoBloqueo
          ? latest.publicacion.motivoBloqueo
          : errorMessage ||
            "No se recibió confirmación del servidor. Estado verificado: sigue publicado.";
      fallidos.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
        motivo,
        retryable: latestCanRetry,
      });
      if (latestCanRetry) reintentablesIds.push(...item.rowIds);
      continue;
    }

    if (!result) {
      if (latest && !latest.publicacion.publicadoGlobal) {
        retirados += 1;
      } else {
        fallidos.push({
          jugadorId: item.jugadorId,
          nombre: item.nombre,
          rivieraId: item.rivieraId,
          motivo: "El servidor no devolvió el estado tras intentar retirar.",
          retryable: true,
        });
        reintentablesIds.push(...item.rowIds);
      }
      continue;
    }

    if (result.code === "retirado") {
      retirados += 1;
    } else if (
      result.code === "sin_cambio" ||
      (latest && !latest.publicacion.publicadoGlobal)
    ) {
      omitidos += 1;
      yaRetiradosEnServidor.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
      });
    } else {
      const motivo =
        result.code === "no_autorizado"
          ? "Sin permiso para retirar esta publicación oficial."
          : result.code === "conflicto"
            ? "Conflicto de identidad: no se pudo retirar."
            : result.code === "ya_publicado"
              ? "No se pudo retirar desde esta cuenta: la publicación sigue activa en su club de origen."
              : mensajePublicacionIndividual(item.nombre, result);
      fallidos.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
        motivo,
        retryable: false,
      });
    }
  }

  return {
    retirados,
    omitidos,
    yaRetiradosEnServidor,
    fallidos,
    reintentablesIds,
    verificadoTrasPerdidaRespuesta,
  };
}

export interface PublicacionLoteFallo {
  jugadorId: string;
  nombre: string;
  rivieraId: string | null;
  motivo: string;
  retryable: boolean;
}

export interface PublicacionLoteYaPublicado {
  jugadorId: string;
  nombre: string;
  rivieraId: string | null;
  origenNombre: string | null;
}

export interface PublicacionLoteResumen {
  publicados: number;
  omitidos: number;
  yaPublicadosEnServidor: PublicacionLoteYaPublicado[];
  fallidos: PublicacionLoteFallo[];
  reintentablesIds: string[];
  verificadoTrasPerdidaRespuesta: boolean;
}

export interface PublicacionLoteIntento {
  item: PublicacionSeleccionItem;
  result?: PublicacionOficialResult | null;
  errorMessage?: string;
  lostResponse?: boolean;
}

export function reconcilePublicacionLote(
  intentos: readonly PublicacionLoteIntento[],
  preOmitidosCount: number,
  refreshedJugadores: readonly PublicacionSeleccionJugadorInput[]
): PublicacionLoteResumen {
  const byId = new Map<string, PublicacionSeleccionJugadorInput>();
  for (const j of refreshedJugadores) {
    byId.set(j.id, j);
  }

  let publicados = 0;
  let omitidos = preOmitidosCount;
  const yaPublicadosEnServidor: PublicacionLoteYaPublicado[] = [];
  const fallidos: PublicacionLoteFallo[] = [];
  const reintentablesIds: string[] = [];
  let verificadoTrasPerdidaRespuesta = false;

  for (const intento of intentos) {
    const { item, result, errorMessage, lostResponse } = intento;
    const latest = byId.get(item.jugadorId);

    if (lostResponse || errorMessage) {
      verificadoTrasPerdidaRespuesta = true;
      if (latest?.publicacion.publicadoGlobal && !latest.publicacion.conflicto) {
        publicados += 1;
        continue;
      }
      const latestArchivado = latest?.estado === "archivado";
      const canRetry = latest
        ? !latestArchivado &&
          !latest.publicacion.conflicto &&
          latest.publicacion.puedePublicar
        : true;
      const motivo =
        !canRetry && latest?.publicacion.motivoBloqueo
          ? latest.publicacion.motivoBloqueo
          : errorMessage ||
            "No se recibió confirmación del servidor. Estado verificado: pendiente de publicar.";
      fallidos.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
        motivo,
        retryable: canRetry,
      });
      if (canRetry) reintentablesIds.push(item.jugadorId);
      continue;
    }

    if (!result) {
      if (latest?.publicacion.publicadoGlobal && !latest.publicacion.conflicto) {
        publicados += 1;
      } else {
        fallidos.push({
          jugadorId: item.jugadorId,
          nombre: item.nombre,
          rivieraId: item.rivieraId,
          motivo: "El servidor no devolvió estado de publicación.",
          retryable: true,
        });
        reintentablesIds.push(item.jugadorId);
      }
      continue;
    }

    if (result.code === "publicado") {
      publicados += 1;
    } else if (result.code === "ya_publicado") {
      omitidos += 1;
      yaPublicadosEnServidor.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
        origenNombre: latest?.publicacion.origenNombre ?? item.origenNombre,
      });
    } else if (result.code === "sin_cambio") {
      omitidos += 1;
    } else {
      const motivo =
        result.code === "conflicto"
          ? "Conflicto de identidad: no se publicó ni se fusionó."
          : result.code === "prohibido"
            ? "No puede tener una publicación independiente."
            : result.code === "no_autorizado"
              ? "Sin permiso para publicar esta identidad."
              : mensajePublicacionIndividual(item.nombre, result);
      fallidos.push({
        jugadorId: item.jugadorId,
        nombre: item.nombre,
        rivieraId: item.rivieraId,
        motivo,
        retryable: false,
      });
    }
  }

  return {
    publicados,
    omitidos,
    yaPublicadosEnServidor,
    fallidos,
    reintentablesIds,
    verificadoTrasPerdidaRespuesta,
  };
}
