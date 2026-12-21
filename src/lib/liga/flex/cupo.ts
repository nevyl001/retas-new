/** Cupo vigente de una jornada Flex: el propio si existe, si no el de la liga, si no el de canchas. */
export function resolveFlexJornadaCupo(input: {
  jornadaCupo: number | null | undefined;
  ligaCupo: number | null | undefined;
  canchas: number | null | undefined;
}): number {
  const valid = (n: number | null | undefined): n is number =>
    n != null && Number.isInteger(n) && n >= 4 && n <= 16;
  if (valid(input.jornadaCupo)) return input.jornadaCupo;
  if (valid(input.ligaCupo)) return input.ligaCupo;
  return Math.max(12, Math.min(16, (input.canchas ?? 3) * 4));
}
