import type { BracketFase } from "./bracketTypes";

/**
 * Quién avanza de la fase de grupos al cuadro.
 *
 * El organizador elige el formato:
 * - Solo primeros lugares
 * - Primeros y mejores segundos
 * - Primeros y segundos de cada grupo
 * - Primeros, segundos y mejores terceros
 *
 * Si no hay formato elegido, se sugiere uno según grupos y fase:
 * - 7 grupos: primeros + el mejor segundo
 * - Si el 1.° y el 2.° no caben en la fase: primeros + mejores segundos
 * - En el resto: 1.° y 2.° de cada grupo, y mejores terceros si sobran plazas
 */
export const GRUPOS_PRIMEROS_Y_MEJOR_SEGUNDO = 7;

export type FormatoClasificacion =
  | "primeros"
  | "primeros_mejores_segundos"
  | "primeros_segundos"
  | "primeros_segundos_terceros";

export const FORMATOS_CLASIFICACION: {
  id: FormatoClasificacion;
  label: string;
  hint: string;
}[] = [
  {
    id: "primeros",
    label: "Solo primeros lugares",
    hint: "Pasa el 1.° de cada grupo.",
  },
  {
    id: "primeros_mejores_segundos",
    label: "Primeros y mejores segundos",
    hint: "Pasan los 1.° y se completa con los mejores 2.°.",
  },
  {
    id: "primeros_segundos",
    label: "Primeros y segundos",
    hint: "Pasan el 1.° y el 2.° de cada grupo.",
  },
  {
    id: "primeros_segundos_terceros",
    label: "Primeros, segundos y mejores terceros",
    hint: "Pasan el 1.° y el 2.°, y se completa con los mejores 3.°.",
  },
];

export type ReglaClasificacion = {
  formato: FormatoClasificacion;
  /** Posiciones que pasan directo de cada grupo (1 = solo el primero, 2 = 1.° y 2.°). */
  porGrupo: 1 | 2;
  /** Posición de los "mejores" que completan el cuadro (2.° o 3.°). */
  posicionExtra: 2 | 3;
  /** Si el cuadro se completa con mejores 2.° / 3.° y puestos siguientes. */
  completaConExtras: boolean;
  /** Fase obligatoria cuando la regla cierra exactamente un cuadro. */
  faseUnica: BracketFase | null;
};

export function isFormatoClasificacion(
  value: unknown
): value is FormatoClasificacion {
  return (
    value === "primeros" ||
    value === "primeros_mejores_segundos" ||
    value === "primeros_segundos" ||
    value === "primeros_segundos_terceros"
  );
}

export function formatoClasificacionSugerido(
  numGrupos: number,
  fase?: BracketFase
): FormatoClasificacion {
  if (numGrupos === GRUPOS_PRIMEROS_Y_MEJOR_SEGUNDO) {
    return "primeros_mejores_segundos";
  }
  const plazas =
    fase === "semifinal" ? 4 : fase === "cuartos" ? 8 : fase === "octavos" ? 16 : null;
  if (plazas != null && numGrupos * 2 > plazas) {
    return "primeros_mejores_segundos";
  }
  return "primeros_segundos_terceros";
}

export function reglaClasificacion(
  numGrupos: number,
  fase?: BracketFase,
  formato?: FormatoClasificacion
): ReglaClasificacion {
  const chosen = formato ?? formatoClasificacionSugerido(numGrupos, fase);
  const faseUnica =
    !formato && numGrupos === GRUPOS_PRIMEROS_Y_MEJOR_SEGUNDO ? "cuartos" : null;

  if (chosen === "primeros") {
    return {
      formato: chosen,
      porGrupo: 1,
      posicionExtra: 2,
      completaConExtras: false,
      faseUnica: null,
    };
  }
  if (chosen === "primeros_mejores_segundos") {
    return {
      formato: chosen,
      porGrupo: 1,
      posicionExtra: 2,
      completaConExtras: true,
      faseUnica,
    };
  }
  if (chosen === "primeros_segundos") {
    return {
      formato: chosen,
      porGrupo: 2,
      posicionExtra: 3,
      completaConExtras: false,
      faseUnica: null,
    };
  }
  return {
    formato: chosen,
    porGrupo: 2,
    posicionExtra: 3,
    completaConExtras: true,
    faseUnica: null,
  };
}

/** "mejor tercero" / "mejores segundos", según la regla. */
export function etiquetaMejoresExtra(
  posicionExtra: 2 | 3,
  cantidad: number
): string {
  const ordinal = posicionExtra === 2 ? "segundo" : "tercero";
  return cantidad === 1 ? `mejor ${ordinal}` : `mejores ${ordinal}s`;
}
