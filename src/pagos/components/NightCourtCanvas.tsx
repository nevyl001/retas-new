import React, { useEffect, useRef } from "react";

type Vec2 = { x: number; y: number };

const BASE_COURT_STROKE = "rgba(255, 255, 255, 0.14)";
const INNER_COURT_STROKE = "rgba(255, 255, 255, 0.11)";
const NET_TAPE_STROKE = "rgba(16, 185, 129, 0.28)";
const NET_MESH_STROKE = "rgba(255, 255, 255, 0.055)";

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Proyecta coordenadas normalizadas de cancha hacia perspectiva aérea nocturna:
 * x: [-1, 1] ancho de cancha; z: [0, 1] desde línea de fondo cercana (0) al horizonte lejano (1);
 * yElev: altura vertical sobre el plano de la cancha (red / parábola de pelota).
 */
function projectCourt(
  x: number,
  z: number,
  width: number,
  height: number,
  yElev = 0
): Vec2 {
  const cx = width * 0.5;
  const nearY = height * 0.96;
  const farY = height * 0.19;
  const perspective = 1.65;
  const scale = perspective / (perspective + z * 1.45);
  const minScale = perspective / (perspective + 1.45);
  const depthFactor = (1 - scale) / (1 - minScale);

  const halfBaseWidth = Math.min(width * 0.54, 460);
  const sx = cx + x * halfBaseWidth * scale;
  const sy = lerp(nearY, farY, depthFactor) - yElev * scale * height * 0.18;
  return { x: sx, y: sy };
}

function drawCourtLine(
  ctx: CanvasRenderingContext2D,
  p1: Vec2,
  p2: Vec2,
  strokeStyle: string,
  lineWidth: number
): void {
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawTelemetryPulse(
  ctx: CanvasRenderingContext2D,
  from: Vec2,
  to: Vec2,
  progress: number,
  colorRgb: string,
  tailRatio = 0.24
): void {
  const head = progress % 1;
  const tail = Math.max(0, head - tailRatio);
  const startX = lerp(from.x, to.x, tail);
  const startY = lerp(from.y, to.y, tail);
  const endX = lerp(from.x, to.x, head);
  const endY = lerp(from.y, to.y, head);

  const grad = ctx.createLinearGradient(startX, startY, endX, endY);
  grad.addColorStop(0, `rgba(${colorRgb}, 0)`);
  grad.addColorStop(0.65, `rgba(${colorRgb}, 0.28)`);
  grad.addColorStop(1, `rgba(${colorRgb}, 0.62)`);

  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(endX, endY, 1.9, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${colorRgb}, 0.72)`;
  ctx.fill();
}

export const NightCourtCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      return;
    }
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth || 390;
    let height = window.innerHeight || 844;
    let dpr = 1;
    let rafId: number | null = null;
    let startTime: number | null = null;

    const resize = () => {
      width = window.innerWidth || 390;
      height = window.innerHeight || 844;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    resize();

    const drawFrame = (elapsedSec: number) => {
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 1. Piso sutil de cancha iluminada desde arriba
      const nL = projectCourt(-1, 0, width, height);
      const nR = projectCourt(1, 0, width, height);
      const fR = projectCourt(1, 1, width, height);
      const fL = projectCourt(-1, 1, width, height);

      const floorGrad = ctx.createLinearGradient(0, fL.y, 0, nL.y);
      floorGrad.addColorStop(0, "rgba(16, 185, 129, 0.045)");
      floorGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.022)");
      floorGrad.addColorStop(1, "rgba(255, 255, 255, 0.008)");
      ctx.beginPath();
      ctx.moveTo(nL.x, nL.y);
      ctx.lineTo(nR.x, nR.y);
      ctx.lineTo(fR.x, fR.y);
      ctx.lineTo(fL.x, fL.y);
      ctx.closePath();
      ctx.fillStyle = floorGrad;
      ctx.fill();

      // Marcos exteriores e interiores de dobles / pádel
      drawCourtLine(ctx, nL, nR, BASE_COURT_STROKE, 1.35);
      drawCourtLine(ctx, fL, fR, BASE_COURT_STROKE, 1.15);
      drawCourtLine(ctx, nL, fL, BASE_COURT_STROKE, 1.25);
      drawCourtLine(ctx, nR, fR, BASE_COURT_STROKE, 1.25);

      // Líneas de singles / corredores laterales sutiles
      const sNL = projectCourt(-0.78, 0, width, height);
      const sNR = projectCourt(0.78, 0, width, height);
      const sFL = projectCourt(-0.78, 1, width, height);
      const sFR = projectCourt(0.78, 1, width, height);
      drawCourtLine(ctx, sNL, sFL, "rgba(255, 255, 255, 0.075)", 1);
      drawCourtLine(ctx, sNR, sFR, "rgba(255, 255, 255, 0.075)", 1);

      // Líneas de saque (z = 0.22 y z = 0.78) y línea central de saque
      const nearSrvL = projectCourt(-0.78, 0.22, width, height);
      const nearSrvR = projectCourt(0.78, 0.22, width, height);
      const farSrvL = projectCourt(-0.78, 0.78, width, height);
      const farSrvR = projectCourt(0.78, 0.78, width, height);
      const centerNear = projectCourt(0, 0.22, width, height);
      const centerFar = projectCourt(0, 0.78, width, height);
      const centerMid = projectCourt(0, 0.5, width, height);

      drawCourtLine(ctx, nearSrvL, nearSrvR, INNER_COURT_STROKE, 1.1);
      drawCourtLine(ctx, farSrvL, farSrvR, INNER_COURT_STROKE, 1.05);
      drawCourtLine(ctx, centerNear, centerFar, INNER_COURT_STROKE, 1.05);

      // Marcas centrales de fondo
      drawCourtLine(
        ctx,
        projectCourt(0, 0, width, height),
        projectCourt(0, 0.035, width, height),
        BASE_COURT_STROKE,
        1.1
      );
      drawCourtLine(
        ctx,
        projectCourt(0, 1, width, height),
        projectCourt(0, 0.965, width, height),
        BASE_COURT_STROKE,
        1.0
      );

      // Red central en z = 0.50 (línea de suelo + postes + malla + cinta esmeralda)
      const netBaseL = projectCourt(-1.03, 0.5, width, height, 0);
      const netBaseR = projectCourt(1.03, 0.5, width, height, 0);
      const netTopL = projectCourt(-1.03, 0.5, width, height, 0.22);
      const netTopR = projectCourt(1.03, 0.5, width, height, 0.22);

      drawCourtLine(ctx, netBaseL, netBaseR, "rgba(255, 255, 255, 0.08)", 1);
      drawCourtLine(ctx, netBaseL, netTopL, "rgba(255, 255, 255, 0.2)", 1.3);
      drawCourtLine(ctx, netBaseR, netTopR, "rgba(255, 255, 255, 0.2)", 1.3);

      // Malla tenue de la red
      for (let i = 1; i <= 10; i++) {
        const u = i / 11;
        const bx = lerp(netBaseL.x, netBaseR.x, u);
        const by = lerp(netBaseL.y, netBaseR.y, u);
        const tx = lerp(netTopL.x, netTopR.x, u);
        const ty = lerp(netTopL.y, netTopR.y, u);
        drawCourtLine(ctx, { x: bx, y: by }, { x: tx, y: ty }, NET_MESH_STROKE, 0.75);
      }

      // Cinta luminosa esmeralda en lo alto de la red
      ctx.save();
      ctx.shadowColor = "rgba(16, 185, 129, 0.4)";
      ctx.shadowBlur = 10;
      drawCourtLine(ctx, netTopL, netTopR, NET_TAPE_STROKE, 1.5);
      ctx.restore();

      // 2. Pulsos de luz de telemetría (Laser Telemetry)
      if (!reducedMotion) {
        const netPulse = (elapsedSec * 0.14) % 1;
        drawTelemetryPulse(ctx, netTopL, netTopR, netPulse, "16, 185, 129", 0.22);

        const leftPulse = (elapsedSec * 0.11 + 0.32) % 1;
        drawTelemetryPulse(ctx, nL, fL, leftPulse, "228, 228, 231", 0.2);

        const rightPulse = (elapsedSec * 0.11 + 0.78) % 1;
        drawTelemetryPulse(ctx, fR, nR, rightPulse, "16, 185, 129", 0.2);

        const centerPulse = (elapsedSec * 0.16 + 0.5) % 1;
        drawTelemetryPulse(ctx, centerNear, centerMid, centerPulse, "255, 255, 255", 0.3);

        // 3. Trayectoria cinética minimalista (estilo Hawk-Eye en cámara lenta)
        const rallyCycle = 7.2;
        const phase = (elapsedSec % rallyCycle) / rallyCycle;
        const forward = phase < 0.5;
        const t = forward ? phase * 2 : (phase - 0.5) * 2;

        const shotStart = forward
          ? { x: -0.44, z: 0.14 }
          : { x: 0.42, z: 0.68 };
        const shotEnd = forward
          ? { x: 0.42, z: 0.68 }
          : { x: -0.44, z: 0.14 };

        const ballPosAt = (u: number) => {
          const x = lerp(shotStart.x, shotEnd.x, u);
          const z = lerp(shotStart.z, shotEnd.z, u);
          // Arco suave que libra la red en u ~ 0.46 y bota dentro del cuadro de saque en u ~ 0.86
          let arc = 0;
          if (u < 0.86) {
            const airT = u / 0.86;
            arc = Math.sin(airT * Math.PI) * 0.58 + 0.08 * (1 - airT);
          } else {
            const bounceT = (u - 0.86) / 0.14;
            arc = Math.sin(bounceT * Math.PI) * 0.14;
          }
          return projectCourt(x, z, width, height, arc);
        };

        // Estela degradada suave detrás de la pelota
        const trailSamples = 20;
        const trailSpan = 0.2;
        for (let s = 1; s <= trailSamples; s++) {
          const u0 = Math.max(0, t - ((s - 1) / trailSamples) * trailSpan);
          const u1 = Math.max(0, t - (s / trailSamples) * trailSpan);
          if (u0 <= u1) continue;
          const pt0 = ballPosAt(u0);
          const pt1 = ballPosAt(u1);
          const fade = (1 - s / (trailSamples + 1)) * 0.42;
          ctx.beginPath();
          ctx.moveTo(pt0.x, pt0.y);
          ctx.lineTo(pt1.x, pt1.y);
          ctx.strokeStyle = `rgba(16, 185, 129, ${fade.toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, (1 - s / trailSamples) * 2.1);
          ctx.stroke();
        }

        // Destello luminoso de la pelota
        const headPt = ballPosAt(t);
        const halo = ctx.createRadialGradient(
          headPt.x,
          headPt.y,
          0,
          headPt.x,
          headPt.y,
          11
        );
        halo.addColorStop(0, "rgba(255, 255, 255, 0.78)");
        halo.addColorStop(0.35, "rgba(16, 185, 129, 0.35)");
        halo.addColorStop(1, "rgba(16, 185, 129, 0)");
        ctx.beginPath();
        ctx.arc(headPt.x, headPt.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = halo;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(headPt.x, headPt.y, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
        ctx.fill();

        // Ripple sutil al botar en el cuadro de saque (u ~ 0.86)
        const bounceAge = t - 0.86;
        if (bounceAge >= 0 && bounceAge <= 0.14) {
          const rProg = bounceAge / 0.14;
          const bounceGround = projectCourt(shotEnd.x, shotEnd.z, width, height, 0);
          const radius = lerp(3, 24, rProg) * (1 - shotEnd.z * 0.25);
          const alpha = (1 - rProg) * 0.42;

          ctx.beginPath();
          ctx.ellipse(
            bounceGround.x,
            bounceGround.y,
            radius,
            radius * 0.38,
            0,
            0,
            Math.PI * 2
          );
          ctx.strokeStyle = `rgba(16, 185, 129, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.15;
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      if (startTime == null) startTime = now;
      drawFrame((now - startTime) / 1000);
      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      if (reducedMotion) return;
      if (document.hidden) {
        if (rafId != null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else if (rafId == null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      resize();
      if (reducedMotion) drawFrame(0);
    };

    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibilityChange);

    if (reducedMotion) {
      drawFrame(0);
    } else {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafId != null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="pagos-night-court" aria-hidden="true">
      <div className="pagos-night-court__glow" />
      <div className="pagos-night-court__mask">
        <canvas ref={canvasRef} className="pagos-night-court__canvas" aria-hidden="true" />
      </div>
    </div>
  );
};
