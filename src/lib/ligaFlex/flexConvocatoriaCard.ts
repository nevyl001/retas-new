import type { FlexConvocatoriaTopPlayer } from "./flexConvocatoriaMessage";
import { formatFlexFecha, formatFlexTimeRange } from "./flexConvocatoriaMessage";

export const FLEX_CARD_LOGO_SRC = "/riviera-open-isotipo-white.png";

export type FlexCardFormat = "convocatoria" | "top3";

export type FlexCardPlayer = FlexConvocatoriaTopPlayer & {
  fotoUrl?: string | null;
  jornadasJugadas?: number;
  detalle?: string | null;
};

export type FlexCardInput = {
  ligaNombre?: string;
  format: FlexCardFormat;
  jornadaNumero: number;
  categoria: string;
  sede: string;
  fecha: string;
  horaInicio: string;
  horaFin: string;
  minJugadores: number;
  maxJugadores: number;
  domain: string;
  standings: readonly FlexCardPlayer[];
};

export type FlexCardPlan = {
  width: number;
  height: number;
  format: FlexCardFormat;
  fileName: string;
  leaders: FlexCardPlayer[];
  notice: string | null;
  showLogistics: boolean;
};

type CanvasImage = CanvasImageSource & {
  width?: number;
  height?: number;
};

export type FlexCardDeps = {
  canvas?: HTMLCanvasElement;
  loadImage?: (src: string) => Promise<CanvasImage | null>;
  fontsReady?: Promise<unknown>;
};

export function flexConvocatoriaFileName(
  jornadaNumero: number,
  format: FlexCardFormat
): string {
  const numero =
    Number.isInteger(jornadaNumero) && jornadaNumero > 0 ? jornadaNumero : 0;
  return format === "top3"
    ? `riviera-flex-j${numero}-top3.png`
    : `riviera-flex-j${numero}-convocatoria.png`;
}

export function selectFlexCardLeaders(
  standings: readonly FlexCardPlayer[]
): { leaders: FlexCardPlayer[]; notice: string | null } {
  const ranked = standings.slice(0, 3);
  const leaders = ranked.filter((row) => row.puntos > 0);
  if (leaders.length === 0) {
    return {
      leaders: [],
      notice: "Aún no hay Top 3 definido en la tabla general",
    };
  }
  return { leaders, notice: null };
}

export function planFlexConvocatoriaCard(input: FlexCardInput): FlexCardPlan {
  const { leaders, notice } = selectFlexCardLeaders(input.standings);
  const format = input.format;
  return {
    width: 1080,
    height: format === "top3" ? 1080 : 1350,
    format,
    fileName: flexConvocatoriaFileName(input.jornadaNumero, format),
    leaders,
    notice,
    showLogistics: format === "convocatoria",
  };
}

export function loadCanvasImage(
  src: string,
  timeoutMs = 3000
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    image.crossOrigin = "anonymous";
    image.onload = () => {
      window.clearTimeout(timer);
      finish(image.naturalWidth > 0 ? image : null);
    };
    image.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    image.src = src;
  });
}

function isSecurityError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "SecurityError" || error.code === 18)
  );
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  try {
    if (typeof canvas.toBlob === "function") {
      return new Promise((resolve, reject) => {
        try {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new DOMException("Tainted canvas", "SecurityError"));
          }, "image/png");
        } catch (error) {
          reject(error);
        }
      });
    }
    const dataUrl = canvas.toDataURL("image/png");
    const binary = atob(dataUrl.split(",")[1] ?? "");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return Promise.resolve(new Blob([bytes], { type: "image/png" }));
  } catch (error) {
    return Promise.reject(error);
  }
}

function initials(nombre: string): string {
  const letters = nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.slice(0, 1).toUpperCase())
    .join("");
  return letters || "RO";
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let next = text.trim();
  while (next.length > 1 && ctx.measureText(`${next}…`).width > maxWidth) {
    next = next.slice(0, -1);
  }
  return `${next}…`;
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  ctx.fillStyle = "#070709";
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(
    width * 0.5,
    180,
    40,
    width * 0.5,
    220,
    width * 0.72
  );
  glow.addColorStop(0, "#141418");
  glow.addColorStop(1, "rgba(20,20,24,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

// The export has its own dark print surface. Never put text in a club's
// accent color over a photo: the uploaded images can have any luminance.
const ink = "#FAFAFA";
const muted = "#A1A1AA";
const rule = "rgba(255,255,255,0.18)";
const margin = 48;
const gap = 18;
const typeface = 'Inter, system-ui, sans-serif';

function label(
  ctx: CanvasRenderingContext2D, text: string, x: number, y: number,
  size: number, width: number, color = ink, weight = 700,
  align: CanvasTextAlign = "left"
): void {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${typeface}`;
  ctx.textAlign = align;
  ctx.fillText(truncate(ctx, text, width), x, y);
}

function paintPortrait(
  ctx: CanvasRenderingContext2D, photo: CanvasImage | null,
  player: FlexCardPlayer, rank: number, x: number, y: number,
  width: number, height: number
): void {
  ctx.save();
  roundedRect(ctx, x, y, width, height, 22);
  ctx.clip();
  if (photo) {
    const w = photo.width || width;
    const h = photo.height || height;
    const scale = Math.max(width / w, height / h);
    // Center horizontally and preserve the headroom of vertical portraits.
    ctx.drawImage(photo, x + (width - w * scale) / 2, y, w * scale, h * scale);
  } else {
    const glow = ctx.createRadialGradient(x + width / 2, y, 0, x + width / 2, y, height);
    glow.addColorStop(0, "#1c1c22");
    glow.addColorStop(1, "#070709");
    ctx.fillStyle = glow;
    ctx.fillRect(x, y, width, height);
    label(ctx, initials(player.nombre), x + width / 2, y + height * 0.53,
      Math.round(Math.min(width, height) * 0.31), width, ink, 700, "center");
  }
  const shade = ctx.createLinearGradient(0, y + height * 0.53, 0, y + height);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.88)");
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, width, height);
  label(ctx, String(rank).padStart(2, "0"), x + 21, y + height - 24, 89, width - 42);
  ctx.restore();
}

// Keep names on a shared two-line baseline, shrinking before eliding long surnames.
function paintName(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, width: number) {
  const words = name.trim().split(/\s+/);
  for (let size = 39; size >= 29; size -= 2) {
    ctx.font = `700 ${size}px ${typeface}`;
    const lines = [words[0]];
    for (const word of words.slice(1)) {
      const last = lines.length - 1;
      const next = lines[last] + " " + word;
      if (ctx.measureText(next).width <= width) lines[last] = next;
      else lines.push(word);
    }
    if (size > 29 && (lines.length > 2 || lines.some(line => ctx.measureText(line).width > width))) continue;
    label(ctx, lines[0], x, y, size, width);
    if (lines.length > 1) label(ctx, lines.slice(1).join(" "), x, y + 46, size, width);
    return;
  }
}

function paintLeaders(
  ctx: CanvasRenderingContext2D, plan: FlexCardPlan,
  photos: readonly (CanvasImage | null)[], top: number, bottom: number
): void {
  const { width, leaders } = plan;
  const count = leaders.length;
  if (!count) {
    label(ctx, plan.notice || "", width / 2, (top + bottom) / 2, 39,
      width - 2 * margin, ink, 600, "center");
    return;
  }
  const available = width - 2 * margin;
  const column = Math.min(570, (available - (count - 1) * gap) / count);
  const start = (width - count * column - (count - 1) * gap) / 2;
  const photoHeight = bottom - top - 232;

  leaders.forEach((player, index) => {
    const x = start + (column + gap) * index;
    paintPortrait(ctx, photos[index], player, index + 1, x, top, column, photoHeight);
    paintName(ctx, player.nombre, x, top + photoHeight + 59, column);
    ctx.fillStyle = rule;
    ctx.fillRect(x, bottom - 102, column, 2);
    const detail = player.detalle?.trim() ||
      (player.jornadasJugadas != null ? `${player.jornadasJugadas} JJ` : "");
    const detailWidth = detail ? Math.min(130, column * 0.38) : 0;
    const score = `${player.puntos} pts`;
    const scoreWidth = column - detailWidth - 10;
    ctx.font = `700 48px ${typeface}`;
    const size = Math.min(48, Math.floor(48 * scoreWidth / Math.max(1, ctx.measureText(score).width)));
    label(ctx, score, x, bottom - 32, size, scoreWidth);
    if (detail) {
      const offset = Math.min(scoreWidth, ctx.measureText(score).width) + 14;
      label(ctx, `· ${detail}`, x + offset, bottom - 34, 29, column - offset, muted, 600);
    }
  });
}

function paintCard(
  ctx: CanvasRenderingContext2D,
  plan: FlexCardPlan,
  input: FlexCardInput,
  photos: readonly (CanvasImage | null)[],
  logo: CanvasImage | null
): void {
  const { width, height, leaders } = plan;
  const right = width - margin;
  const span = width - 2 * margin;
  paintBackground(ctx, width, height);
  ctx.textBaseline = "alphabetic";

  if (logo) ctx.drawImage(logo, margin - 8, 26, 80, 80);
  const titleX = logo ? margin + 84 : margin;
  const title = (input.ligaNombre?.trim() || "Riviera League Flex").toUpperCase();
  ctx.font = `700 34px ${typeface}`;
  const titleSize = Math.max(24, Math.min(34, Math.floor(34 * 590 / Math.max(1, ctx.measureText(title).width))));
  label(ctx, title, titleX, 78, titleSize, 590);
  label(ctx, "TABLA GENERAL", right, 77, 26, 330, muted, 600, "right");
  ctx.fillStyle = rule;
  ctx.fillRect(margin, 125, span, 2);

  const heading = leaders.length ? `TOP ${leaders.length}` : "TOP 3";
  label(ctx, heading, margin - 5, 258, 126, 428);
  const category = input.categoria.trim();
  label(ctx, `JORNADA ${input.jornadaNumero}`, right, category ? 207 : 232, 45, 535, ink, 700, "right");
  if (category) label(ctx, category, right, 257, 35, 535, muted, 500, "right");

  const bottom = height - (plan.showLogistics ? 302 : 24);
  paintLeaders(ctx, plan, photos, 305, bottom);
  if (!plan.showLogistics) return;

  const date = input.fecha.trim() ? formatFlexFecha(input.fecha) : "Fecha por confirmar";
  const time = formatFlexTimeRange(input.horaInicio, input.horaFin);
  const venue = input.sede.trim() || "Sede por confirmar";
  ctx.fillStyle = rule;
  ctx.fillRect(margin, bottom + 10, span, 2);
  ctx.fillStyle = typeof window === "undefined" ? ink :
    window.getComputedStyle(document.documentElement).getPropertyValue("--brand-accent").trim() || ink;
  ctx.fillRect(margin, bottom + 8, 120, 6);
  label(ctx, "CONVOCATORIA", margin, bottom + 80, 28, span, muted);
  label(ctx, date, margin, bottom + 145, 43, span);
  label(ctx, time, margin, bottom + 202, 42, span);
  label(ctx, venue, margin, bottom + 255, 29, 542, ink, 600);
  label(ctx, input.domain.trim() || "rivieraopen.com", right, bottom + 255, 26, 420, muted, 500, "right");
}

async function loadLeaderPhotos(
  leaders: readonly FlexCardPlayer[],
  loadImage: (src: string) => Promise<CanvasImage | null>
): Promise<(CanvasImage | null)[]> {
  return Promise.all(
    leaders.map((player) => {
      const src = player.fotoUrl?.trim();
      return src ? loadImage(src) : Promise.resolve(null);
    })
  );
}

export async function renderFlexConvocatoriaPng(
  input: FlexCardInput,
  deps: FlexCardDeps = {}
): Promise<Blob> {
  const canvas = deps.canvas ?? document.createElement("canvas");
  const plan = planFlexConvocatoriaCard(input);
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D no disponible.");
  const fontsReady = deps.fontsReady ?? document.fonts?.ready;
  if (fontsReady) await fontsReady;
  const loadImage = deps.loadImage ?? ((src) => loadCanvasImage(src));
  const logo = await loadImage(FLEX_CARD_LOGO_SRC);
  const photos = await loadLeaderPhotos(plan.leaders, loadImage);
  const draw = (usePhotos: boolean) => {
    ctx.clearRect(0, 0, plan.width, plan.height);
    paintCard(ctx, plan, input, usePhotos ? photos : plan.leaders.map(() => null), logo);
  };
  draw(true);
  try {
    return await canvasToBlob(canvas);
  } catch (error) {
    if (!isSecurityError(error)) throw error;
    draw(false);
    return await canvasToBlob(canvas);
  }
}
