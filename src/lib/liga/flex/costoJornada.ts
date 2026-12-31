/** MXN por jugador. Solo un importe ausente hereda la tarifa de liga. Cero es gratis. */
export function resolveCostoJornada(propio?: number | null, base?: number | null): number | null {
  const amount = propio ?? base;
  return amount != null && Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/** Vacío restablece el precio base. Undefined indica un formato inválido. */
export function parseCostoJornada(value: string): number | null | undefined {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(normalized) ? Number(normalized) : undefined;
}

export function costoJornadaLabel(amount?: number | null): string {
  if (amount == null || !Number.isFinite(amount) || amount < 0) return "Por confirmar";
  if (amount === 0) return "Gratis";
  const price = amount.toLocaleString("es-MX", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `$${price} MXN`;
}

export function costoMensajeJornada(amount?: number | null): string | null {
  if (amount == null) return null;
  return amount === 0 ? "Gratis" : `${costoJornadaLabel(amount)} por jugador`;
}
