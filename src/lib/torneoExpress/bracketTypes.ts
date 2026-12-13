import type { StandingRowExpress } from "./types";

export type BracketFase = "semifinal" | "cuartos" | "octavos";

export const BRACKET_FASE_SLOTS: Record<BracketFase, number> = {
  semifinal: 4,
  cuartos: 8,
  octavos: 16,
};

export interface BracketQualifier {
  seed: number;
  parejaId: string;
  parejaLabel: string;
  grupoId: string;
  grupoNombre: string;
  grupoOrden: number;
  /** Puesto dentro del grupo. Puede ser 4.º o posterior cuando el cuadro lo necesita. */
  posEnGrupo: number;
  isMejorTercero: boolean;
  pj: number;
  pg: number;
  pp: number;
  ptsFav: number;
  ptsCon: number;
  dif: number;
  puntos: number;
  /** Sets de la fase de grupos. El modo de la tabla los usa para el seed. */
  setsFav?: number;
  setsCon?: number;
}

export type BracketSlotEntry =
  | { type: "team"; qualifier: BracketQualifier }
  | { type: "bye" };

export interface BracketClashWarning {
  cruceIndex: number;
  slotA: number;
  slotB: number;
  mensaje: string;
}

export interface BracketBuildResult {
  slots: BracketSlotEntry[];
  qualifiers: BracketQualifier[];
  byeCount: number;
  fase: BracketFase;
  advertencias: BracketClashWarning[];
  /** Resultado de resolverBracket cuando aplica. */
  resolver?: BracketResolverResult;
  /** Solo V2: aviso cuando las revanchas de grupo son inevitables. */
  avisoGrupoInevitable?: string;
}

export interface ClasificadosSummary {
  fijos: BracketQualifier[];
  tercerosCandidatos: BracketQualifier[];
  mejoresTercerosNecesarios: number;
  /** Posición de los "mejores" extra: 3.° en la regla general, 2.° con 7 grupos. */
  posicionExtra: 2 | 3;
  totalClasificados: number;
}

export type BracketResolverTipo = "limpio" | "con_byes" | "hibrido";

export interface BracketResolverByeExtra {
  qualifier: BracketQualifier;
  motivo: "impar_en_fase_previa";
}

export interface BracketResolverPartidoPrevia {
  cruceIndex: number;
  local: BracketQualifier;
  visitante: BracketQualifier;
  choqueDeGrupo: boolean;
}

export interface BracketResolverArbol {
  faseElegida: BracketFase;
  fasePrevia: BracketFase | null;
  plazasObjetivo: number;
  plazasCuadro: number;
  rondaInicial: BracketFase;
}

export interface BracketResolverResult {
  valido: boolean;
  tipo: BracketResolverTipo;
  byeDirecto: BracketQualifier[];
  enFasePrevia: BracketQualifier[];
  byeExtra: BracketResolverByeExtra | null;
  partidosPrevios: BracketResolverPartidoPrevia[];
  arbol: BracketResolverArbol;
  descripcion: string;
  slots: BracketSlotEntry[];
  advertencias: BracketClashWarning[];
}

export function standingToQualifier(
  row: StandingRowExpress,
  posEnGrupo: number,
  isMejorTercero: boolean
): Omit<BracketQualifier, "seed"> {
  return {
    parejaId: row.parejaId,
    parejaLabel: row.parejaLabel,
    grupoId: row.grupoId,
    grupoNombre: row.grupoNombre,
    grupoOrden: row.grupoOrden,
    posEnGrupo,
    isMejorTercero,
    pj: row.pj,
    pg: row.pg,
    pp: row.pp,
    ptsFav: row.ptsFav,
    ptsCon: row.ptsCon,
    dif: row.dif,
    puntos: row.puntos,
    setsFav: row.setsFav ?? 0,
    setsCon: row.setsCon ?? 0,
  };
}
