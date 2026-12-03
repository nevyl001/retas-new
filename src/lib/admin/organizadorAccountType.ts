/**
 * Clasificación administrativa de cuentas organizadoras en el directorio maestro.
 * Independiente de coaches/alumnos y de la ficha pública con Riviera ID.
 */

export const ORGANIZADOR_ACCOUNT_TYPES = [
  "club",
  "circuito",
  "comunidad",
  "usuario_individual",
] as const;

export type OrganizadorAccountType = (typeof ORGANIZADOR_ACCOUNT_TYPES)[number];

/** Filtro de UI: todos | tipo concreto | sin clasificar. */
export type OrganizadorTipoFilter = "all" | OrganizadorAccountType | "sin_clasificar";

export function isOrganizadorAccountType(
  value: unknown
): value is OrganizadorAccountType {
  return (
    typeof value === "string" &&
    (ORGANIZADOR_ACCOUNT_TYPES as readonly string[]).includes(value)
  );
}

export function parseOrganizadorAccountType(
  value: unknown
): OrganizadorAccountType | null {
  if (value == null) return null;
  const raw = String(value).trim().toLowerCase();
  if (!raw || raw === "sin_clasificar" || raw === "none" || raw === "null") {
    return null;
  }
  return isOrganizadorAccountType(raw) ? raw : null;
}

export function organizadorTipoLabel(
  tipo: OrganizadorAccountType | null | undefined
): string {
  switch (tipo) {
    case "club":
      return "Club";
    case "circuito":
      return "Circuito de torneos";
    case "comunidad":
      return "Comunidad";
    case "usuario_individual":
      return "Usuario individual";
    default:
      return "Sin clasificar";
  }
}

export function countByOrganizadorTipo<
  T extends { organizador_tipo?: OrganizadorAccountType | null }
>(rows: readonly T[]): Record<OrganizadorTipoFilter, number> {
  const counts: Record<OrganizadorTipoFilter, number> = {
    all: rows.length,
    club: 0,
    circuito: 0,
    comunidad: 0,
    usuario_individual: 0,
    sin_clasificar: 0,
  };
  for (const row of rows) {
    const tipo = parseOrganizadorAccountType(row.organizador_tipo);
    if (!tipo) counts.sin_clasificar += 1;
    else counts[tipo] += 1;
  }
  return counts;
}

export function matchesOrganizadorTipoFilter(
  tipo: OrganizadorAccountType | null | undefined,
  filter: OrganizadorTipoFilter
): boolean {
  if (filter === "all") return true;
  const parsed = parseOrganizadorAccountType(tipo);
  if (filter === "sin_clasificar") return parsed == null;
  return parsed === filter;
}
