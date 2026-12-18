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

function paintClubCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  nombre: string,
  logo: CanvasImage | null
): void {
  ctx.save();
  roundedRect(ctx, x, y, size, size, 28);
  ctx.clip();
  const glow = ctx.createRadialGradient(
    x + size * 0.5,
    y + size * 0.35,
    10,
    x + size * 0.5,
    y + size * 0.45,
    size * 0.7
  );
  glow.addColorStop(0, "#1c1c22");
  glow.addColorStop(1, "#070709");
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, size, size);
  if (logo) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    const mark = size * 0.42;
    ctx.drawImage(logo, x + (size - mark) / 2, y + size * 0.22, mark, mark);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size * 0.62, size * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fill();
  ctx.fillStyle = "#FAFAFA";
  ctx.font = `600 ${Math.round(size * 0.09)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initials(nombre), x + size / 2, y + size * 0.62);
  ctx.restore();
}

function paintPhoto(
  ctx: CanvasRenderingContext2D,
  image: CanvasImage,
  x: number,
  y: number,
  size: number
): void {
  const sourceWidth = image.width || size;
  const sourceHeight = image.height || size;
  const scale = Math.max(size / sourceWidth, size / sourceHeight);
  const drawnWidth = sourceWidth * scale;
  const drawnHeight = sourceHeight * scale;
  const offsetX = x + (size - drawnWidth) / 2;
  const offsetY = y;
  ctx.save();
  roundedRect(ctx, x, y, size, size, 28);
  ctx.clip();
  ctx.drawImage(image, offsetX, offsetY, drawnWidth, drawnHeight);
  ctx.restore();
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

function paintCard(
  ctx: CanvasRenderingContext2D,
  plan: FlexCardPlan,
  input: FlexCardInput,
  photos: readonly (CanvasImage | null)[],
  logo: CanvasImage | null
): void {
  const { width, height } = plan;
  paintBackground(ctx, width, height);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  if (logo) {
    ctx.drawImage(logo, 72, 64, 56, 56);
  }
  ctx.fillStyle = "#FAFAFA";
  ctx.font = "600 28px Inter, system-ui, sans-serif";
  ctx.fillText("RIVIERA LEAGUE FLEX", logo ? 148 : 72, 102);
  ctx.fillStyle = "#A1A1AA";
  ctx.font = "500 22px Inter, system-ui, sans-serif";
  const categoria = input.categoria.trim();
  ctx.fillText(
    categoria
      ? `Jornada ${input.jornadaNumero} · ${categoria}`
      : `Jornada ${input.jornadaNumero}`,
    72,
    146
  );

  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(72, 180);
  ctx.lineTo(width - 72, 180);
  ctx.stroke();

  if (plan.leaders.length === 0) {
    ctx.fillStyle = "#FAFAFA";
    ctx.font = "600 40px Inter, system-ui, sans-serif";
    const notice = plan.notice ?? "Aún no hay Top 3 definido en la tabla general";
    wrapText(ctx, notice, 72, 280, width - 144, 52);
  } else {
    paintLeaders(ctx, plan, photos, logo, width);
  }

  if (plan.showLogistics) {
    const fecha = input.fecha.trim()
      ? formatFlexFecha(input.fecha)
      : "Fecha por confirmar";
    const sede = input.sede.trim() || "Sede por confirmar";
    const horario = formatFlexTimeRange(input.horaInicio, input.horaFin);
    ctx.fillStyle = "#D4FF00";
    ctx.fillRect(72, height - 210, 42, 3);
    ctx.fillStyle = "#FAFAFA";
    ctx.font = "600 28px Inter, system-ui, sans-serif";
    ctx.fillText(`${fecha} · ${horario}`, 72, height - 150);
    ctx.fillStyle = "#A1A1AA";
    ctx.font = "500 24px Inter, system-ui, sans-serif";
    ctx.fillText(
      `${sede} · Mín. ${input.minJugadores} · Máx. ${input.maxJugadores} jugadores`,
      72,
      height - 108
    );
    ctx.fillText(input.domain.trim() || "rivieraopen.com", 72, height - 68);
  }
}

function paintLeaders(
  ctx: CanvasRenderingContext2D,
  plan: FlexCardPlan,
  photos: readonly (CanvasImage | null)[],
  logo: CanvasImage | null,
  width: number
): void {
  const count = plan.leaders.length;
  const gap = 28;
  const cardWidth =
    count === 1 ? 420 : Math.min(300, Math.floor((width - 144 - gap * (count - 1)) / count));
  const total = cardWidth * count + gap * (count - 1);
  let x = Math.round((width - total) / 2);
  const y = plan.format === "top3" ? 280 : 240;
  plan.leaders.forEach((player, index) => {
    const photo = photos[index] ?? null;
    ctx.fillStyle = "#D4FF00";
    ctx.font = "700 28px Inter, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`#${index + 1}`, x, y);
    const portraitY = y + 24;
    if (photo) paintPhoto(ctx, photo, x, portraitY, cardWidth);
    else paintClubCard(ctx, x, portraitY, cardWidth, player.nombre, logo);
    const textY = portraitY + cardWidth + 48;
    ctx.fillStyle = "#FAFAFA";
    ctx.font = "600 28px Inter, system-ui, sans-serif";
    ctx.fillText(truncate(ctx, player.nombre, cardWidth), x, textY);
    ctx.fillStyle = "#D4FF00";
    ctx.font = "700 26px Inter, system-ui, sans-serif";
    ctx.fillText(`${player.puntos} pts`, x, textY + 40);
    const detail =
      player.detalle?.trim() ||
      (player.jornadasJugadas != null ? `${player.jornadasJugadas} JJ` : "");
    if (detail) {
      ctx.fillStyle = "#A1A1AA";
      ctx.font = "500 20px Inter, system-ui, sans-serif";
      ctx.fillText(truncate(ctx, detail, cardWidth), x, textY + 72);
    }
    x += cardWidth + gap;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): void {
  const words = text.split(/\s+/);
  let line = "";
  let cursor = y;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, cursor);
      line = word;
      cursor += lineHeight;
    } else {
      line = next;
    }
  }
  if (line) ctx.fillText(line, x, cursor);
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
