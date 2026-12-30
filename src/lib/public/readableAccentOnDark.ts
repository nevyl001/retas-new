type Rgb = [number, number, number];

/** Fondo aproximado de las tarjetas públicas oscuras. */
const DARK_CARD: Rgb = [16, 16, 20];
const MIN_CONTRAST = 4.5;

function parseHex(value: string | null | undefined): Rgb | null {
  const hex = (value ?? "").trim().replace(/^#/, "");
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null;
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastOnDark(rgb: Rgb): number {
  return (luminance(rgb) + 0.05) / (luminance(DARK_CARD) + 0.05);
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Acento del club legible sobre fondo oscuro. Conserva el color original si
 * ya contrasta; si no, lo aclara lo mínimo necesario. `null` = color inválido.
 */
export function readableAccentOnDark(
  accent: string | null | undefined
): string | null {
  const rgb = parseHex(accent);
  if (!rgb) return null;
  if (contrastOnDark(rgb) >= MIN_CONTRAST) return toHex(rgb);
  for (let step = 1; step <= 20; step += 1) {
    const t = step / 20;
    const mixed = rgb.map((v) => v + (255 - v) * t) as Rgb;
    if (contrastOnDark(mixed) >= MIN_CONTRAST) return toHex(mixed);
  }
  return toHex([255, 255, 255]);
}

/** Acento del club con upgrade; `null` para cuentas con el tema por defecto. */
export function clubAccentOnDark(
  manifest: { brandingKey: string; colors?: { accent?: string | null } } | null | undefined,
  canPaint: boolean
): string | null {
  if (!canPaint || !manifest?.brandingKey || manifest.brandingKey === "riviera") {
    return null;
  }
  return readableAccentOnDark(manifest.colors?.accent);
}
