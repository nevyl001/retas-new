import { buildStandingsForGrupo, puestoResuelto } from "./standings";
import type { StandingRowExpress } from "./types";
import type {
  BracketBuildResult,
  BracketFase,
  BracketQualifier,
  BracketSlotEntry,
  ClasificadosSummary,
} from "./bracketTypes";
import {
  BRACKET_FASE_SLOTS,
  standingToQualifier,
} from "./bracketTypes";
import {
  reglaClasificacion,
  type FormatoClasificacion,
} from "./reglaClasificacion";
import {
  previsualizarResolverBracket,
  resolverBracket,
} from "./resolverBracket";
import { resolveBracketAlgorithmVersion } from "./bracketAlgorithmVersion";
import { generateBracketV2 } from "./bracketV2";
import {
  DEFAULT_CLASIFICACION_MODO,
  type TorneoExpressBundle,
  type TorneoExpressClasificacionModo,
  type TorneoExpressGrupo,
} from "./types";

export { validarChoques } from "./resolverBracket";

/** Mismo orden que la tabla general, sin separar por puesto de grupo. */
function compareQualifiers(
  a: BracketQualifier,
  b: BracketQualifier,
  modo: TorneoExpressClasificacionModo
): number {
  if (modo === "setto_pg") {
    const puntosA = a.puntos ?? a.pg * 2;
    const puntosB = b.puntos ?? b.pg * 2;
    if (puntosB !== puntosA) return puntosB - puntosA;
    if (b.dif !== a.dif) return b.dif - a.dif;
    const setsA = (a.setsFav ?? 0) - (a.setsCon ?? 0);
    const setsB = (b.setsFav ?? 0) - (b.setsCon ?? 0);
    if (setsB !== setsA) return setsB - setsA;
    if ((b.setsFav ?? 0) !== (a.setsFav ?? 0)) {
      return (b.setsFav ?? 0) - (a.setsFav ?? 0);
    }
    return a.seed - b.seed;
  }
  if (b.ptsFav !== a.ptsFav) return b.ptsFav - a.ptsFav;
  if (b.dif !== a.dif) return b.dif - a.dif;
  if (b.pg !== a.pg) return b.pg - a.pg;
  return a.seed - b.seed;
}

/**
 * Filas de un puesto. Si el desempate ya está resuelto, es una sola pareja.
 * Si sigue empatado, entran todas las que comparten el puesto para no dejar
 * el cuadro incompleto.
 */
function filasEnPuesto(
  tabla: StandingRowExpress[],
  posicion: number
): StandingRowExpress[] {
  const resuelto = puestoResuelto(tabla, posicion);
  if (resuelto) return [resuelto];
  return tabla.filter((row) => row.posicion === posicion);
}

function groupToken(nombre: string, orden: number): string {
  const trimmed = nombre.trim();
  if (trimmed.length > 0 && trimmed.length <= 2) return trimmed.toUpperCase();
  const tail = trimmed.match(/(?:^|\s)([A-Za-z0-9]{1,3})$/);
  if (tail) return tail[1].toUpperCase();
  return String.fromCharCode(65 + (Math.max(0, orden) % 26));
}

export function grupoBadgeLabel(q: BracketQualifier): string {
  return `${q.posEnGrupo}°${groupToken(q.grupoNombre ?? "", q.grupoOrden)}`;
}

/**
 * Máximo de "mejores" extra que pueden entrar (el resto del hueco son BYE):
 * mejores terceros en la regla general, mejores segundos cuando solo pasan
 * los primeros lugares.
 */
export function mejoresTercerosNecesarios(
  numGrupos: number,
  fase: BracketFase,
  formato?: FormatoClasificacion
): number {
  const regla = reglaClasificacion(numGrupos, fase, formato);
  if (!regla.completaConExtras) return 0;
  const slots = BRACKET_FASE_SLOTS[fase];
  const fijos = Math.min(slots, numGrupos * regla.porGrupo);
  const gap = Math.max(0, slots - fijos);
  return Math.min(numGrupos, gap);
}

export function sugerirFaseAutomatica(numGrupos: number): BracketFase {
  const regla = reglaClasificacion(numGrupos);
  if (regla.faseUnica) return regla.faseUnica;
  const fijos = numGrupos * regla.porGrupo;
  if (fijos <= 4) return "semifinal";
  if (fijos <= 8) return "cuartos";
  return "octavos";
}

export function validarFaseElegible(
  numGrupos: number,
  fase: BracketFase,
  formato?: FormatoClasificacion
): { ok: true } | { ok: false; error: string } {
  const regla = reglaClasificacion(numGrupos, fase, formato);
  const fijos = numGrupos * regla.porGrupo;
  const maxPlazas = BRACKET_FASE_SLOTS.octavos;

  if (!formato && regla.faseUnica && fase !== regla.faseUnica) {
    return {
      ok: false,
      error: `Con ${numGrupos} grupos pasan los ${numGrupos} primeros lugares y el mejor segundo (${BRACKET_FASE_SLOTS[regla.faseUnica]} equipos): usa ${labelFase(regla.faseUnica)}.`,
    };
  }

  if (fijos > maxPlazas) {
    return {
      ok: false,
      error:
        regla.porGrupo === 1
          ? `Hay ${fijos} primeros lugares pero el bracket máximo admite ${maxPlazas} plazas.`
          : `Hay ${fijos} clasificados fijos (1° y 2°) pero el bracket máximo admite ${maxPlazas} plazas.`,
    };
  }

  const maxClasificados = Math.min(maxPlazas, fijos + numGrupos);
  try {
    previsualizarResolverBracket(numGrupos, fase, maxClasificados);
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Formato no válido para esta fase.",
    };
  }

  return { ok: true };
}

function labelFase(fase: BracketFase): string {
  if (fase === "semifinal") return "Semifinal";
  if (fase === "cuartos") return "Cuartos de final";
  return "Octavos de final";
}

export function calcularResumenClasificados(
  bundle: TorneoExpressBundle,
  fase: BracketFase,
  formato?: FormatoClasificacion
): ClasificadosSummary {
  const numGrupos = bundle.grupos.length;
  const regla = reglaClasificacion(numGrupos, fase, formato);
  const fijos: BracketQualifier[] = [];
  const extrasCandidatos: BracketQualifier[] = [];

  bundle.grupos.forEach((grupo) => {
    const tabla = getTablaOrdenada(bundle, grupo);
    const primero = puestoResuelto(tabla, 1);
    const segundo = puestoResuelto(tabla, 2);
    const tercero = puestoResuelto(tabla, 3);
    if (primero) {
      fijos.push({
        ...standingToQualifier(primero, 1, false),
        seed: 0,
      });
    }
    if (regla.porGrupo === 2 && segundo) {
      fijos.push({
        ...standingToQualifier(segundo, 2, false),
        seed: 0,
      });
    }
    const extrasDelGrupo =
      regla.posicionExtra === 2
        ? segundo
          ? [segundo]
          : filasEnPuesto(tabla, 2).filter(
              (row) => row.parejaId !== primero?.parejaId
            )
        : tercero
          ? [tercero]
          : filasEnPuesto(tabla, 3);
    extrasDelGrupo.forEach((extra) => {
      extrasCandidatos.push({
        ...standingToQualifier(extra, regla.posicionExtra, false),
        seed: 0,
      });
    });
  });

  const mejoresExtraNec = mejoresTercerosNecesarios(numGrupos, fase, formato);
  const modo = bundle.clasificacion_modo ?? DEFAULT_CLASIFICACION_MODO;
  const extrasOrdenados = [...extrasCandidatos].sort((a, b) =>
    compareQualifiers(a, b, modo)
  );
  const mejoresExtra = extrasOrdenados.slice(0, mejoresExtraNec).map(
    (q) => ({ ...q, isMejorTercero: true })
  );

  const todos = [...fijos, ...mejoresExtra];
  return {
    fijos,
    tercerosCandidatos: extrasCandidatos,
    mejoresTercerosNecesarios: mejoresExtraNec,
    posicionExtra: regla.posicionExtra,
    totalClasificados: todos.length,
  };
}

export function getTablaOrdenada(
  bundle: TorneoExpressBundle,
  grupo: TorneoExpressGrupo
) {
  const parejas = bundle.parejasPorGrupo[grupo.id] ?? [];
  const partidos = bundle.partidosPorGrupo[grupo.id] ?? [];
  return buildStandingsForGrupo(
    grupo,
    parejas,
    partidos,
    bundle.clasificacion_modo
  );
}

export function calcularClasificadosFase(
  bundle: TorneoExpressBundle,
  fase: BracketFase,
  opts?: {
    cantidadTerceros?: number;
    skipValidation?: boolean;
    formato?: FormatoClasificacion;
  }
): BracketQualifier[] {
  if (!opts?.skipValidation) {
    const valid = validarFaseElegible(
      bundle.grupos.length,
      fase,
      opts?.formato
    );
    if (!valid.ok) {
      throw new Error(valid.error);
    }
  }

  const resumen = calcularResumenClasificados(bundle, fase, opts?.formato);
  const regla = reglaClasificacion(bundle.grupos.length, fase, opts?.formato);
  if (resumen.fijos.length !== bundle.grupos.length * regla.porGrupo) {
    throw new Error(
      "No hay clasificación. Faltan resultados o hay empates sin resolver en la fase de grupos."
    );
  }
  const modo = bundle.clasificacion_modo ?? DEFAULT_CLASIFICACION_MODO;
  // Extras: mejores terceros (regla general) o mejores segundos.
  const maxTerceros = regla.completaConExtras
    ? opts?.cantidadTerceros ?? resumen.mejoresTercerosNecesarios
    : 0;
  const terceros = [...resumen.tercerosCandidatos]
    .sort((a, b) => compareQualifiers(a, b, modo))
    .slice(0, Math.max(0, Math.min(maxTerceros, resumen.tercerosCandidatos.length)))
    .map((q) => ({ ...q, isMejorTercero: true }));

  const plazas = BRACKET_FASE_SLOTS[fase];
  const fijosEnCuadro =
    regla.porGrupo === 1 && resumen.fijos.length > plazas
      ? [...resumen.fijos]
          .sort((a, b) => compareQualifiers(a, b, modo))
          .slice(0, plazas)
      : resumen.fijos;
  const seleccionados = [...fijosEnCuadro, ...terceros];
  const extrasAlMaximo = maxTerceros >= resumen.mejoresTercerosNecesarios;
  const posteriores: BracketQualifier[] = [];

  if (
    regla.completaConExtras &&
    extrasAlMaximo &&
    seleccionados.length < plazas
  ) {
    const tomados = new Set(seleccionados.map((q) => q.parejaId));
    const posiciones = new Set<number>();
    const tablas = bundle.grupos.map((grupo) => getTablaOrdenada(bundle, grupo));
    tablas.forEach((tabla) => {
      tabla.forEach((row) => {
        if (row.posicion > regla.posicionExtra) posiciones.add(row.posicion);
      });
    });

    for (const posicion of Array.from(posiciones).sort((a, b) => a - b)) {
      if (seleccionados.length + posteriores.length >= plazas) break;
      const pool: BracketQualifier[] = [];
      tablas.forEach((tabla) => {
        filasEnPuesto(tabla, posicion).forEach((row) => {
          if (tomados.has(row.parejaId)) return;
          pool.push({
            ...standingToQualifier(row, row.posicion, true),
            seed: 0,
          });
        });
      });
      pool.sort((a, b) => compareQualifiers(a, b, modo));
      for (const candidato of pool) {
        if (seleccionados.length + posteriores.length >= plazas) break;
        if (tomados.has(candidato.parejaId)) continue;
        tomados.add(candidato.parejaId);
        posteriores.push(candidato);
      }
    }
  }

  const ordenados = [...seleccionados, ...posteriores].sort((a, b) =>
    compareQualifiers(a, b, modo)
  );
  return ordenados.map((q, i) => ({ ...q, seed: i + 1 }));
}

export function swapBracketSlots(
  slots: BracketSlotEntry[],
  origen: number,
  destino: number
): BracketSlotEntry[] {
  if (
    origen === destino ||
    origen < 0 ||
    destino < 0 ||
    origen >= slots.length ||
    destino >= slots.length
  ) {
    return slots;
  }
  const next = [...slots];
  [next[origen], next[destino]] = [next[destino], next[origen]];
  return next;
}

export function armarBracket(
  clasificados: BracketQualifier[],
  fase: BracketFase,
  numGrupos: number,
  opts?: {
    algorithmVersion?: unknown;
    clasificacionModo?: TorneoExpressClasificacionModo;
  }
): BracketBuildResult {
  const version = resolveBracketAlgorithmVersion(opts?.algorithmVersion);
  const resolved =
    version === 2
      ? generateBracketV2(
          numGrupos,
          fase,
          clasificados,
          opts?.clasificacionModo
        )
      : resolverBracket(numGrupos, fase, clasificados);
  if (!resolved.valido) {
    throw new Error(resolved.descripcion || "No se pudo armar el bracket.");
  }

  const byeCount = resolved.slots.filter((s) => s.type === "bye").length;
  const qualifiers =
    version === 2
      ? resolved.slots
          .filter(
            (slot): slot is { type: "team"; qualifier: BracketQualifier } =>
              slot.type === "team"
          )
          .map((slot) => slot.qualifier)
          .sort((a, b) => a.seed - b.seed || a.parejaId.localeCompare(b.parejaId))
      : clasificados;

  return {
    slots: resolved.slots,
    qualifiers,
    byeCount,
    fase,
    advertencias: resolved.advertencias,
    resolver: resolved,
    avisoGrupoInevitable:
      version === 2 &&
      "avisoGrupoInevitable" in resolved &&
      typeof resolved.avisoGrupoInevitable === "string"
        ? resolved.avisoGrupoInevitable
        : undefined,
  };
}

export function calcularBracketInicial(
  bundle: TorneoExpressBundle,
  fase: BracketFase,
  opts?: { cantidadTerceros?: number; formato?: FormatoClasificacion }
): BracketBuildResult {
  const clasificados = calcularClasificadosFase(bundle, fase, opts);
  return armarBracket(clasificados, fase, bundle.grupos.length, {
    algorithmVersion: bundle.torneo.bracket_algorithm_version,
    clasificacionModo: bundle.clasificacion_modo ?? DEFAULT_CLASIFICACION_MODO,
  });
}

export function resumenConfirmacion(
  slots: BracketSlotEntry[],
  fase: BracketFase,
  resolver?: BracketBuildResult["resolver"]
): string {
  if (resolver?.descripcion) {
    return `${resolver.descripcion} (${labelFase(fase)}).`;
  }
  const teams = slots.filter((s) => s.type === "team").length;
  const byes = slots.filter((s) => s.type === "bye").length;
  const total = slots.length;
  return `${teams} clasificados + ${byes} BYE = ${total} plazas (${labelFase(fase)}).`;
}

export { previsualizarResolverBracket } from "./resolverBracket";

export function validarAntesDeConfirmar(
  slots: BracketSlotEntry[]
): { ok: true } | { ok: false; error: string } {
  const teamIds = new Set<string>();
  for (const slot of slots) {
    if (slot.type !== "team") continue;
    if (teamIds.has(slot.qualifier.parejaId)) {
      return { ok: false, error: "Hay una pareja repetida en el bracket." };
    }
    teamIds.add(slot.qualifier.parejaId);
  }
  return { ok: true };
}

/** Partidos de primera ronda (índice de cruce → parejas) */
export function crucesPrimeraRonda(slots: BracketSlotEntry[]): Array<{
  cruceIndex: number;
  local: BracketQualifier | null;
  visitante: BracketQualifier | null;
  esBye: boolean;
}> {
  const cruces: Array<{
    cruceIndex: number;
    local: BracketQualifier | null;
    visitante: BracketQualifier | null;
    esBye: boolean;
  }> = [];

  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i];
    const b = slots[i + 1];
    const local = a?.type === "team" ? a.qualifier : null;
    const visitante = b?.type === "team" ? b.qualifier : null;
    const esBye =
      (a?.type === "bye" && b?.type === "team") ||
      (a?.type === "team" && b?.type === "bye") ||
      (a?.type === "bye" && b?.type === "bye");
    cruces.push({
      cruceIndex: i / 2,
      local,
      visitante,
      esBye,
    });
  }
  return cruces;
}
