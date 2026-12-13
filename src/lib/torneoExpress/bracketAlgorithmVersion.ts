export type BracketAlgorithmVersion = 1 | 2;

/**
 * Torneos sin versión persistida usan el motor original.
 * No se reescribe su registro al leerlos.
 */
export function resolveBracketAlgorithmVersion(
  value: unknown
): BracketAlgorithmVersion {
  if (value == null || value === "") return 1;
  const numeric = typeof value === "number" ? value : Number(value);
  if (numeric === 1 || numeric === 2) return numeric;
  throw new Error(
    "La versión del motor de cruces de este torneo no es reconocida."
  );
}
