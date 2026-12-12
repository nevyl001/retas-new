import React from "react";

/**
 * Escena arquitectónica monocromática integrada al fondo de /rivieracam:
 * vista desde una esquina interior de cancha de pádel (dos paneles de cristal,
 * cinta superior de red en diagonal sobre el tercio derecho y línea de servicio).
 * Decorativa (aria-hidden, pointer-events: none) con iluminación ambiental
 * orgánica y haces telemétricos lentos (prefers-reduced-motion seguro).
 */
export const RivieraCamPadelBackdrop: React.FC = () => {
  return (
    <div className="rcam-scene" aria-hidden="true">
      <div className="rcam-scene__ambient rcam-scene__ambient--emerald" />
      <div className="rcam-scene__ambient rcam-scene__ambient--white" />
      <svg
        className="rcam-scene__svg"
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMaxYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          {/* Fondo carbón a grafito sutil */}
          <linearGradient id="rcamSceneBase" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#09090b" />
            <stop offset="55%" stopColor="#0e0e11" />
            <stop offset="100%" stopColor="#141418" />
          </linearGradient>

          {/* Piso en perspectiva */}
          <linearGradient id="rcamFloorPlane" x1="0.35" y1="0.52" x2="1" y2="1">
            <stop offset="0%" stopColor="#0c0c0f" stopOpacity="0.2" />
            <stop offset="48%" stopColor="#141418" stopOpacity="0.82" />
            <stop offset="100%" stopColor="#0a0a0c" stopOpacity="0.96" />
          </linearGradient>

          {/* Panel de cristal trasero (más profundo) */}
          <linearGradient id="rcamGlassBack" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e4e4e7" stopOpacity="0.065" />
            <stop offset="42%" stopColor="#ffffff" stopOpacity="0.025" />
            <stop offset="100%" stopColor="#a1a1aa" stopOpacity="0.055" />
          </linearGradient>

          {/* Panel de cristal lateral derecho (más cercano al espectador) */}
          <linearGradient id="rcamGlassSide" x1="0" y1="0" x2="1" y2="0.85">
            <stop offset="0%" stopColor="#e4e4e7" stopOpacity="0.1" />
            <stop offset="55%" stopColor="#d4d4d8" stopOpacity="0.035" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.08" />
          </linearGradient>

          {/* Brillo neutro para el canto del cristal */}
          <linearGradient id="rcamEdgeSilver" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f4f4f5" stopOpacity="0.34" />
            <stop offset="55%" stopColor="#d4d4d8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#a1a1aa" stopOpacity="0.04" />
          </linearGradient>

          {/* Cinta superior de la red en diagonal */}
          <linearGradient id="rcamNetTape" x1="0" y1="0" x2="1" y2="0.45">
            <stop offset="0%" stopColor="#e4e4e7" stopOpacity="0.12" />
            <stop offset="28%" stopColor="#fafafa" stopOpacity="0.58" />
            <stop offset="76%" stopColor="#e4e4e7" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#d4d4d8" stopOpacity="0.16" />
          </linearGradient>

          {/* Máscara para que la malla de red se desvanezca hacia el piso */}
          <linearGradient id="rcamMeshFade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="65%" stopColor="#ffffff" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <mask id="rcamNetMeshMask">
            <polygon points="1030,455 1640,342 1640,615 1030,685" fill="url(#rcamMeshFade)" />
          </mask>

          {/* Destello estrecho que recorre el canto del cristal hasta la cinta de la red */}
          <linearGradient id="rcamGlintStroke" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#fafafa" stopOpacity="0.88" />
            <stop offset="100%" stopColor="#d4d4d8" stopOpacity="0.18" />
          </linearGradient>

          {/* Pulso telemétrico esmeralda sutil para líneas de piso y cristal */}
          <linearGradient id="rcamTelemetryEmerald" x1="0" y1="0" x2="1" y2="0.4">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0" />
            <stop offset="50%" stopColor="#34d399" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>

          {/* Viñeta izquierda para garantizar contraste sobre título y tarjetas */}
          <linearGradient id="rcamLeftScrim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#09090b" stopOpacity="0.96" />
            <stop offset="46%" stopColor="#09090b" stopOpacity="0.82" />
            <stop offset="72%" stopColor="#09090b" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="0" />
          </linearGradient>

          <filter id="rcamGlintGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Lienzo base */}
        <rect width="1600" height="900" fill="url(#rcamSceneBase)" />

        {/* Piso interior en perspectiva */}
        <polygon
          points="560,920 1165,575 1640,635 1640,920"
          fill="url(#rcamFloorPlane)"
        />

        {/* Panel de cristal 1 (pared trasera hacia la esquina interior) */}
        <polygon
          points="790,95 1165,40 1165,575 790,695"
          fill="url(#rcamGlassBack)"
        />
        {/* Junta intermedia de paneles traseros */}
        <line
          x1="978"
          y1="68"
          x2="978"
          y2="635"
          stroke="rgba(244, 244, 245, 0.14)"
          strokeWidth="1.5"
        />
        {/* Borde superior del cristal trasero */}
        <line
          x1="790"
          y1="95"
          x2="1165"
          y2="40"
          stroke="rgba(244, 244, 245, 0.2)"
          strokeWidth="1.5"
        />
        {/* Zócalo base cristal trasero */}
        <line
          x1="790"
          y1="695"
          x2="1165"
          y2="575"
          stroke="rgba(244, 244, 245, 0.16)"
          strokeWidth="1.5"
        />

        {/* Panel de cristal 2 (pared lateral derecha saliendo por el borde) */}
        <polygon
          points="1165,40 1630,-10 1630,638 1165,575"
          fill="url(#rcamGlassSide)"
        />
        {/* Canto vertical del panel lateral (profundidad arquitectónica) */}
        <polygon
          points="1165,40 1179,38 1179,577 1165,575"
          fill="rgba(244, 244, 245, 0.1)"
        />
        <line
          x1="1165"
          y1="40"
          x2="1165"
          y2="575"
          stroke="url(#rcamEdgeSilver)"
          strokeWidth="2"
        />
        <line
          x1="1179"
          y1="38"
          x2="1179"
          y2="577"
          stroke="rgba(244, 244, 245, 0.22)"
          strokeWidth="1.2"
        />
        {/* Junta intermedia del panel derecho */}
        <line
          x1="1398"
          y1="15"
          x2="1398"
          y2="607"
          stroke="rgba(244, 244, 245, 0.15)"
          strokeWidth="1.5"
        />
        {/* Borde superior y zócalo del cristal lateral */}
        <line
          x1="1165"
          y1="40"
          x2="1630"
          y2="-10"
          stroke="rgba(244, 244, 245, 0.22)"
          strokeWidth="1.5"
        />
        <line
          x1="1165"
          y1="575"
          x2="1630"
          y2="638"
          stroke="rgba(244, 244, 245, 0.18)"
          strokeWidth="1.5"
        />

        {/* Línea de servicio y T central situando el piso */}
        <line
          x1="875"
          y1="742"
          x2="1620"
          y2="842"
          stroke="rgba(244, 244, 245, 0.24)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <line
          x1="1245"
          y1="792"
          x2="1405"
          y2="606"
          stroke="rgba(244, 244, 245, 0.16)"
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Malla sutil debajo de la cinta de la red */}
        <g mask="url(#rcamNetMeshMask)" stroke="rgba(244, 244, 245, 0.28)" strokeWidth="1">
          <line x1="1030" y1="485" x2="1640" y2="375" />
          <line x1="1030" y1="518" x2="1640" y2="412" />
          <line x1="1030" y1="552" x2="1640" y2="450" />
          <line x1="1030" y1="586" x2="1640" y2="488" />
          <line x1="1120" y1="435" x2="1120" y2="665" />
          <line x1="1220" y1="418" x2="1220" y2="652" />
          <line x1="1320" y1="400" x2="1320" y2="640" />
          <line x1="1420" y1="382" x2="1420" y2="628" />
          <line x1="1520" y1="364" x2="1520" y2="616" />
        </g>

        {/* Poste interior de red */}
        <line
          x1="1030"
          y1="452"
          x2="1030"
          y2="672"
          stroke="rgba(244, 244, 245, 0.28)"
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* Cinta superior de la red cruzando en diagonal el tercio derecho */}
        <path
          d="M 1030 455 Q 1335 404 1640 342"
          stroke="url(#rcamNetTape)"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M 1030 455 Q 1335 404 1640 342"
          stroke="rgba(255, 255, 255, 0.22)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* Pulsos telemétricos broadcast continuos (8s-12s) recorriendo canto, piso y red */}
        <path
          className="rcam-scene__glint-edge"
          d="M 1165 40 L 1165 575"
          stroke="url(#rcamGlintStroke)"
          strokeWidth="2.4"
          strokeLinecap="round"
          pathLength={100}
          filter="url(#rcamGlintGlow)"
        />
        <path
          className="rcam-scene__glint-net"
          d="M 1030 455 Q 1335 404 1640 342"
          stroke="url(#rcamGlintStroke)"
          strokeWidth="3.8"
          strokeLinecap="round"
          pathLength={100}
          filter="url(#rcamGlintGlow)"
        />
        <path
          className="rcam-scene__glint-service"
          d="M 875 742 L 1620 842"
          stroke="url(#rcamTelemetryEmerald)"
          strokeWidth="2.4"
          strokeLinecap="round"
          pathLength={100}
          filter="url(#rcamGlintGlow)"
        />

        {/* Protección de contraste sobre el lado izquierdo para lectura y tarjetas */}
        <rect width="1600" height="900" fill="url(#rcamLeftScrim)" />
      </svg>
    </div>
  );
};
