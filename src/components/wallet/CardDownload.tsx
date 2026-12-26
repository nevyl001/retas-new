import React, { useEffect, useState } from "react";
import type { View } from "./Membership";

const OFFICIAL_ISOTIPO_SRC = "/riviera-open-isotipo-white.png";
const FALLBACK_INK = "#0f0f0f";
const FALLBACK_WHITE = "#ffffff";
const IMAGE_TIMEOUT_MS = 8000;

type SaveOutcome = "downloaded" | "shared" | "cancelled";

export function buildCardFilename(plan: View["state"]["plan"], rid: string) {
  const tier = plan === "BLACK" ? "Black" : "Essential";
  const safeRid = (rid || "ID").replace(/[^A-Za-z0-9_-]/g, "");
  return `Riviera-${tier}-${safeRid}.png`;
}

function resolveCanvasColor(
  ctx: CanvasRenderingContext2D,
  raw: string,
  fallback: string,
): string {
  const value = raw.trim();
  if (!value) return fallback;
  const prev = ctx.fillStyle;
  ctx.fillStyle = "#010203";
  ctx.fillStyle = value;
  const first = ctx.fillStyle;
  ctx.fillStyle = "#040506";
  ctx.fillStyle = value;
  const second = ctx.fillStyle;
  ctx.fillStyle = prev;
  return first === second ? String(first) : fallback;
}

// Renderizar datos permitidos de forma explícita. Nunca capturar el DOM con el QR.
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      if (ok) resolve(img);
      else reject(new Error("image_load_failed"));
    };
    const timer = setTimeout(() => done(false), IMAGE_TIMEOUT_MS);
    if (!src.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().catch(() => {}).finally(() => done(true));
      } else {
        done(true);
      }
    };
    img.onerror = () => done(false);
    img.src = src;
    if (img.complete && (img.naturalWidth || img.width) > 0) {
      done(true);
    }
  });
}

async function loadOptionalImage(src: string): Promise<HTMLImageElement | null> {
  try {
    const img = await loadImage(src);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    return width > 0 && height > 0 ? img : null;
  } catch {
    return null;
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, body] = dataUrl.split(",");
  if (!body) throw new Error("invalid_data_url");
  const mime = header.match(/data:([^;]+)/)?.[1] || "image/png";
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((value) => resolve(value), "image/png"),
    );
    if (blob) return blob;
  }
  return dataUrlToBlob(canvas.toDataURL("image/png"));
}

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "")) return true;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    return window.matchMedia("(pointer: coarse)").matches;
  }
  return false;
}

export async function saveCard(
  { card, state }: View,
  root: HTMLElement,
): Promise<SaveOutcome> {
  if (!state.selected) throw new Error("card_not_selected");
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 680;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_unavailable");
  const style = getComputedStyle(root);
  let ink = resolveCanvasColor(
    ctx,
    style.getPropertyValue("--night"),
    FALLBACK_INK,
  );
  let white = resolveCanvasColor(
    ctx,
    style.getPropertyValue("--snow"),
    FALLBACK_WHITE,
  );
  if (ink === white) {
    ink = FALLBACK_INK;
    white = FALLBACK_WHITE;
  }
  const black = state.plan === "BLACK";
  const [logoImg, photoImg] = await Promise.all([
    loadOptionalImage(OFFICIAL_ISOTIPO_SRC),
    card.photo && /^(data:image\/|https:\/\/)/.test(card.photo)
      ? loadOptionalImage(card.photo)
      : Promise.resolve(null),
  ]);

  // Superficie editorial obsidiana con acentos metálicos sobrios para ambos planes
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 1080, 680);
  if (typeof ctx.createLinearGradient === "function") {
    const bgGrad = ctx.createLinearGradient(0, 0, 1080, 680);
    if (black) {
      bgGrad.addColorStop(0, "#141418");
      bgGrad.addColorStop(0.55, "#09090b");
      bgGrad.addColorStop(1, "#050507");
    } else {
      bgGrad.addColorStop(0, "#1c1c22");
      bgGrad.addColorStop(0.55, "#111115");
      bgGrad.addColorStop(1, "#0b0b0e");
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 1080, 680);
  }

  // Banda superior sobria confinada dentro del marco arquitectónico
  ctx.save();
  drawRoundedRect(ctx, 18, 18, 1044, 644, 24);
  ctx.clip();
  ctx.fillStyle = black ? "#070709" : "#0d0d11";
  ctx.fillRect(18, 18, 1044, 120);
  ctx.fillStyle = black
    ? "rgba(255, 255, 255, 0.16)"
    : "rgba(255, 255, 255, 0.10)";
  ctx.fillRect(18, 137, 1044, 1);
  ctx.restore();

  // Marco arquitectónico perimetral
  ctx.strokeStyle = black
    ? "rgba(255, 255, 255, 0.22)"
    : "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 18, 18, 1044, 644, 24);
  ctx.stroke();

  if (logoImg) {
    ctx.drawImage(logoImg, 54, 30, 76, 76);
  }
  ctx.fillStyle = white;
  ctx.font = "bold 36px sans-serif";
  ctx.fillText("RIVIERA OPEN", 150, 74);
  ctx.fillStyle = "rgba(255, 255, 255, 0.58)";
  ctx.font = "600 18px sans-serif";
  ctx.fillText("RIVIERA PRIVILEGES · IDENTIDAD DEPORTIVA", 150, 104);

  // Píldora metálica del nivel
  const pillW = black ? 156 : 196;
  const pillX = 1020 - pillW;
  ctx.fillStyle = black
    ? "rgba(255, 255, 255, 0.14)"
    : "rgba(255, 255, 255, 0.08)";
  drawRoundedRect(ctx, pillX, 46, pillW, 46, 23);
  if (typeof ctx.fill === "function") ctx.fill();
  ctx.strokeStyle = black
    ? "rgba(255, 255, 255, 0.32)"
    : "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, pillX, 46, pillW, 46, 23);
  ctx.stroke();
  ctx.fillStyle = white;
  ctx.textAlign = "center";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText(black ? "BLACK" : "ESSENTIAL", pillX + pillW / 2, 76);
  ctx.textAlign = "left";

  // Retrato 4:5 (object-cover object-top) con fallback oficial de Riviera Open
  const boxX = 60;
  const boxY = 176;
  const boxW = 196;
  const boxH = 245;
  const boxR = 20;
  ctx.save();
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, boxR);
  ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
  if (typeof ctx.fill === "function") ctx.fill();
  ctx.clip();
  if (photoImg) {
    const pw = photoImg.naturalWidth || photoImg.width;
    const ph = photoImg.naturalHeight || photoImg.height;
    const targetRatio = boxW / boxH;
    const srcRatio = pw / ph;
    let sx = 0;
    let sw = pw;
    let sh = ph;
    if (srcRatio > targetRatio) {
      sw = Math.round(ph * targetRatio);
      sx = Math.max(0, Math.round((pw - sw) / 2));
    } else {
      sh = Math.round(pw / targetRatio);
    }
    // Encuadre superior centrado (top center) para no cortar rostros.
    ctx.drawImage(photoImg, sx, 0, sw, sh, boxX, boxY, boxW, boxH);
  } else if (logoImg) {
    const iconSize = 92;
    ctx.drawImage(
      logoImg,
      boxX + (boxW - iconSize) / 2,
      boxY + (boxH - iconSize) / 2,
      iconSize,
      iconSize,
    );
  }
  ctx.restore();
  ctx.strokeStyle = black
    ? "rgba(255, 255, 255, 0.24)"
    : "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, boxR);
  ctx.stroke();

  const textX = boxX + boxW + 44;
  const maxTextW = 1018 - textX;
  ctx.fillStyle = white;
  ctx.font = "bold 48px sans-serif";
  ctx.fillText(card.name || "Jugador Riviera Open", textX, 238, maxTextW);
  ctx.fillStyle = "rgba(255, 255, 255, 0.84)";
  ctx.font = "600 32px monospace";
  ctx.fillText(card.rid, textX, 294);
  const metaLine = [card.category, card.branch, card.level]
    .filter(Boolean)
    .join(" · ");
  if (metaLine) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.64)";
    ctx.font = "500 26px sans-serif";
    ctx.fillText(metaLine, textX, 344, maxTextW);
  }
  ctx.fillStyle = "rgba(52, 211, 153, 0.96)";
  ctx.font = "600 22px sans-serif";
  ctx.fillText("✓ Identidad verificada", textX, metaLine ? 392 : 348);

  // Separador y resumen deportivo
  ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
  ctx.fillRect(60, 456, 960, 1);

  ctx.fillStyle = white;
  ctx.font = "bold 30px sans-serif";
  const rankingLabel = card.ranking || "Sin ranking";
  ctx.fillText(
    black
      ? "Ranking nacional · " +
          rankingLabel +
          "     /     " +
          (card.points ?? "—") +
          " puntos"
      : (card.registration?.name || "Club de registro por confirmar") +
          " · " +
          (card.registration?.position
            ? "#" + card.registration.position
            : "Sin ranking") +
          " · " +
          (card.matches ?? "—") +
          " partidos",
    60,
    508,
    960,
  );
  ctx.fillStyle = "rgba(255, 255, 255, 0.80)";
  ctx.font = "600 26px sans-serif";
  ctx.fillText(
    `Check-ins: ${state.used} / ${state.quota} · Disponibles al descargar: ${state.remaining}`,
    60,
    552,
    960,
  );
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fillRect(60, 580, 960, 1);
  ctx.fillStyle = "rgba(255, 255, 255, 0.56)";
  ctx.font = "22px sans-serif";
  ctx.fillText(
    "Copia identificativa · " +
      new Date().toLocaleDateString("es-MX") +
      " · No acredita vigencia ni permite check-in.",
    60,
    622,
    960,
  );

  const blob = await canvasToPngBlob(canvas);
  const filename = buildCardFilename(state.plan, card.rid);

  if (
    isMobileDevice() &&
    typeof File === "function" &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    const pngFile = new File([blob], filename, { type: "image/png" });
    if (navigator.canShare({ files: [pngFile] })) {
      try {
        await navigator.share({
          files: [pngFile],
          title: `Riviera Privileges · ${card.rid}`,
        });
        return "shared";
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled";
        }
        // Si el navegador rechaza share (p. ej. ventana de gesto), usar descarga directa.
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  return "downloaded";
}

export function CardDownload({ view }: { view: View }) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const [statusNote, setStatusNote] = useState("");

  useEffect(() => {
    if (typeof Image === "undefined") return;
    const warm = new Image();
    warm.crossOrigin = "anonymous";
    warm.src = OFFICIAL_ISOTIPO_SRC;
  }, []);

  useEffect(() => {
    fail(false);
    setStatusNote("");
  }, [view.card.rid, view.state.plan]);

  return (
    <div className="rm-download">
      <button
        disabled={busy}
        aria-busy={busy}
        type="button"
        onClick={async (e) => {
          const target = e.currentTarget;
          wait(true);
          fail(false);
          setStatusNote("");
          try {
            const outcome = await saveCard(view, target);
            if (outcome === "downloaded") {
              setStatusNote("Imagen descargada en tu dispositivo.");
            } else if (outcome === "shared") {
              setStatusNote("Imagen lista para guardar o compartir.");
            }
          } catch {
            fail(true);
          } finally {
            wait(false);
          }
        }}
      >
        Descargar copia identificativa
      </button>
      {busy && (
        <small role="status" className="rm-download-status">
          Preparando imagen de Riviera Privileges…
        </small>
      )}
      {!busy && statusNote && (
        <small role="status" className="rm-download-status">
          {statusNote}
        </small>
      )}
      <small>
        La imagen es identificativa. Para registrar visitas abre tu tarjeta y
        muestra el QR vigente.
      </small>
      {failed && (
        <p role="alert">
          No se pudo crear la imagen. Actualiza la tarjeta y vuelve a
          intentarlo.
        </p>
      )}
    </div>
  );
}
