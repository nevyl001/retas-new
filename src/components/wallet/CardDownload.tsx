import React, { useState } from "react";
import type { View } from "./Membership";

// Renderizar datos permitidos de forma explícita. Nunca capturar el DOM con el QR.
async function image(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function saveCard({ card, state }: View, root: HTMLElement) {
  if (!state.selected) throw Error();
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 680;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error();
  const style = getComputedStyle(root);
  const ink = style.getPropertyValue("--night").trim();
  const white = style.getPropertyValue("--snow").trim();
  const black = state.plan === "BLACK";
  ctx.fillStyle = black ? ink : white;
  ctx.fillRect(0, 0, 1080, 680);
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 1080, 146);
  ctx.drawImage(await image("/riviera-open-isotipo-white.png"), 48, 25, 96, 96);
  ctx.fillStyle = white;
  ctx.font = "bold 44px sans-serif";
  ctx.fillText("RIVIERA OPEN", 174, 90);
  ctx.textAlign = "right";
  ctx.font = "bold 30px sans-serif";
  ctx.fillText(black ? "BLACK" : "ESSENTIAL", 1020, 85);
  ctx.textAlign = "left";
  ctx.fillStyle = black ? white : ink;
  let x = 60;
  if (black && card.photo?.startsWith("data:image/")) {
    const photo = await image(card.photo);
    const d = Math.min(photo.width, photo.height);
    ctx.drawImage(
      photo,
      (photo.width - d) / 2,
      (photo.height - d) / 2,
      d,
      d,
      x,
      200,
      214,
      214,
    );
    x += 254;
  }
  ctx.font = "bold 52px sans-serif";
  ctx.fillText(card.name, x, 258, 1010 - x);
  ctx.font = "36px monospace";
  ctx.fillText(card.rid, x, 323);
  ctx.font = "32px sans-serif";
  ctx.fillText(
    [card.category, card.branch, card.level].filter(Boolean).join(" · "),
    x,
    390,
    1010 - x,
  );
  ctx.font = "bold 32px sans-serif";
  ctx.fillText(
    black?"Ranking nacional · " +
      card.ranking +
      "     /     " +
      (card.points ?? "—") +
      " puntos": (card.registration?.name||"Club de registro por confirmar")+" · "+(card.registration?.position?"#"+card.registration.position:"Sin ranking")+" · "+(card.matches??"—")+" partidos",
    60,
    505,
    965,
  );
  ctx.fillRect(60, 550, 960, 2);
  ctx.font = "26px sans-serif";
  ctx.fillText(
    "Copia identificativa · " +
      new Date().toLocaleDateString("es-MX") +
      " · No acredita vigencia ni permite check-in.",
    60,
    620,
    960,
  );
  const file = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((v) => (v ? resolve(v) : reject(Error())), "image/png"),
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "Riviera-" + (black ? "Black" : "Essential") + ".png";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function CardDownload({ view }: { view: View }) {
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  return (
    <div>
      <button
        disabled={busy}
        type="button"
        onClick={async (e) => {
          wait(true);
          fail(false);
          try {
            await saveCard(view, e.currentTarget);
          } catch {
            fail(true);
          } finally {
            wait(false);
          }
        }}
      >
        Descargar mi Riviera Card {view.state.plan==="BLACK"?"BLACK":"ESSENTIAL"}
      </button>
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
