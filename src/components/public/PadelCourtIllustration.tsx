import React from "react";

/**
 * Architectural 3/4 elevated padel court SVG (2:1 official FIP plan: 20m x 10m).
 * Long axis ascends diagonally to the right.
 * Pure vector + CSS entrance animation (plays once, 1.45s total, reduced-motion safe).
 */

type Point2D = [number, number];

const ORIGIN_X = 42;
const ORIGIN_Y = 308;

// Axonometric basis vectors (px per meter)
const UX = 21.5;
const UY = -9.5;
const VX = 16.5;
const VY = 11.8;
const ZY = -24.0;

function project(u: number, v: number, z = 0): Point2D {
  const x = ORIGIN_X + u * UX + v * VX;
  const y = ORIGIN_Y + u * UY + v * VY + z * ZY;
  return [Number(x.toFixed(1)), Number(y.toFixed(1))];
}

function pts(coords: Point2D[]): string {
  return coords.map(([x, y]) => `${x},${y}`).join(" ");
}

function lineProps(a: Point2D, b: Point2D) {
  return { x1: a[0], y1: a[1], x2: b[0], y2: b[1] };
}

export const PadelCourtIllustration: React.FC = () => {
  // Court floor corners (20m x 10m = 2:1)
  const c00 = project(0, 0, 0);
  const c20_0 = project(20, 0, 0);
  const c20_10 = project(20, 10, 0);
  const c0_10 = project(0, 10, 0);

  const perimeterPath = `M ${c00[0]} ${c00[1]} L ${c20_0[0]} ${c20_0[1]} L ${c20_10[0]} ${c20_10[1]} L ${c0_10[0]} ${c0_10[1]} Z`;

  // Service lines (6.95m from center net -> u = 3.05 and u = 16.95)
  const sNearL = project(3.05, 0, 0);
  const sNearR = project(3.05, 10, 0);
  const sFarL = project(16.95, 0, 0);
  const sFarR = project(16.95, 10, 0);

  // Center service line (v = 5, between the two service lines)
  const sMidNear = project(3.05, 5, 0);
  const sMidFar = project(16.95, 5, 0);

  // Center net (u = 10, v = 0..10, height 0.92m at posts, 0.88m center sag)
  const netBaseL = project(10, 0, 0);
  const netBaseR = project(10, 10, 0);
  const netTopL = project(10, 0, 0.96);
  const netTopMid = project(10, 5, 0.88);
  const netTopR = project(10, 10, 0.96);

  const netTopPath = `M ${netTopL[0]} ${netTopL[1]} Q ${netTopMid[0]} ${netTopMid[1]} ${netTopR[0]} ${netTopR[1]}`;
  const netFillPath = `M ${netBaseL[0]} ${netBaseL[1]} L ${netTopL[0]} ${netTopL[1]} Q ${netTopMid[0]} ${netTopMid[1]} ${netTopR[0]} ${netTopR[1]} L ${netBaseR[0]} ${netBaseR[1]} Z`;

  // Net mesh vertical lines (every 1m along v)
  const netVerticals = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => {
    const t = v / 10;
    const zTop = 0.96 - 0.08 * 4 * t * (1 - t);
    return lineProps(project(10, v, 0), project(10, v, zTop));
  });

  // Net mesh horizontal cables
  const netHorizontals = [0.28, 0.58].map((h) => {
    const pL = project(10, 0, h);
    const pM = project(10, 5, h - 0.04);
    const pR = project(10, 10, h);
    return `M ${pL[0]} ${pL[1]} Q ${pM[0]} ${pM[1]} ${pR[0]} ${pR[1]}`;
  });

  // Back glass wall (far-right end: u = 20, v = 0..10, glass 3.0m, upper frame 4.0m)
  const farBackGlass = pts([
    project(20, 0, 0),
    project(20, 10, 0),
    project(20, 10, 3.0),
    project(20, 0, 3.0),
  ]);
  const farBackTopMesh = pts([
    project(20, 0, 3.0),
    project(20, 10, 3.0),
    project(20, 10, 4.0),
    project(20, 0, 4.0),
  ]);

  // Back-left stepped glass return (v = 0, u = 16..20 -> 2m at 3m high + 2m at 2m high)
  const farLeftGlassA = pts([
    project(18, 0, 0),
    project(20, 0, 0),
    project(20, 0, 3.0),
    project(18, 0, 3.0),
  ]);
  const farLeftGlassB = pts([
    project(16, 0, 0),
    project(18, 0, 0),
    project(18, 0, 2.0),
    project(16, 0, 2.0),
  ]);

  // Near-left stepped glass return (v = 0, u = 0..4)
  const nearLeftGlassA = pts([
    project(0, 0, 0),
    project(2, 0, 0),
    project(2, 0, 3.0),
    project(0, 0, 3.0),
  ]);
  const nearLeftGlassB = pts([
    project(2, 0, 0),
    project(4, 0, 0),
    project(4, 0, 2.0),
    project(2, 0, 2.0),
  ]);

  // Near-left back glass wall (u = 0, v = 0..10, glass 3.0m, upper frame 4.0m)
  const nearBackGlass = pts([
    project(0, 0, 0),
    project(0, 10, 0),
    project(0, 10, 3.0),
    project(0, 0, 3.0),
  ]);
  const nearBackTopMesh = pts([
    project(0, 0, 3.0),
    project(0, 10, 3.0),
    project(0, 10, 4.0),
    project(0, 0, 4.0),
  ]);

  // Front-right stepped glass returns (v = 10, u = 0..4 and u = 16..20)
  const nearFrontGlassA = pts([
    project(0, 10, 0),
    project(2, 10, 0),
    project(2, 10, 3.0),
    project(0, 10, 3.0),
  ]);
  const nearFrontGlassB = pts([
    project(2, 10, 0),
    project(4, 10, 0),
    project(4, 10, 2.0),
    project(2, 10, 2.0),
  ]);
  const farFrontGlassA = pts([
    project(18, 10, 0),
    project(20, 10, 0),
    project(20, 10, 3.0),
    project(18, 10, 3.0),
  ]);
  const farFrontGlassB = pts([
    project(16, 10, 0),
    project(18, 10, 0),
    project(18, 10, 2.0),
    project(16, 10, 2.0),
  ]);

  // Thin structural posts on back-side enclosure (v = 0)
  const backSidePosts = [
    { u: 0, z: 4.0 },
    { u: 2, z: 3.0 },
    { u: 4, z: 3.0 },
    { u: 8, z: 3.0 },
    { u: 12, z: 3.0 },
    { u: 16, z: 3.0 },
    { u: 18, z: 3.0 },
    { u: 20, z: 4.0 },
  ];

  // Thin structural posts on front-side enclosure (v = 10, subtle foreground framing)
  const frontSidePosts = [
    { u: 0, z: 4.0 },
    { u: 2, z: 3.0 },
    { u: 4, z: 3.0 },
    { u: 16, z: 3.0 },
    { u: 18, z: 3.0 },
    { u: 20, z: 4.0 },
  ];

  // Glass panel seam divisions on back walls (every 2.5m -> 4 architectural glass panes)
  const backGlassSeams = [2.5, 5.0, 7.5];

  return (
    <div className="rpl-court-wrap" aria-hidden="true">
      <svg
        className="rpl-court-svg"
        viewBox="0 0 680 460"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="presentation"
      >
        <defs>
          <linearGradient id="rpl-glass-far" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.025" />
          </linearGradient>
          <linearGradient id="rpl-glass-near" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.015" />
          </linearGradient>
          <linearGradient id="rpl-floor-tint" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.018" />
          </linearGradient>
        </defs>

        {/* 1. Back-side enclosure & far back glass (behind court surface) */}
        <g className="rpl-court-enclosure">
          {/* Far-right back glass wall + upper fence frame */}
          <polygon points={farBackGlass} fill="url(#rpl-glass-far)" />
          <polygon
            points={farBackTopMesh}
            fill="rgba(255, 255, 255, 0.015)"
            stroke="#3a3a42"
            strokeWidth="1"
          />

          {/* Back-left stepped glass returns (v = 0) */}
          <polygon points={farLeftGlassA} fill="url(#rpl-glass-far)" />
          <polygon points={farLeftGlassB} fill="url(#rpl-glass-far)" />
          <polygon points={nearLeftGlassA} fill="url(#rpl-glass-far)" />
          <polygon points={nearLeftGlassB} fill="url(#rpl-glass-far)" />

          {/* Back-side upper rail (v = 0, u = 0..20 at z = 3.0) */}
          <line
            {...lineProps(project(0, 0, 3.0), project(20, 0, 3.0))}
            stroke="#3f3f48"
            strokeWidth="1.1"
          />
          {/* Step-down glass edge lines (v = 0) */}
          <line
            {...lineProps(project(2, 0, 2.0), project(4, 0, 2.0))}
            stroke="#4c4c56"
            strokeWidth="0.9"
          />
          <line
            {...lineProps(project(16, 0, 2.0), project(18, 0, 2.0))}
            stroke="#4c4c56"
            strokeWidth="0.9"
          />

          {/* Far back wall glass top rail & pane seams */}
          <line
            {...lineProps(project(20, 0, 3.0), project(20, 10, 3.0))}
            stroke="#4e4e58"
            strokeWidth="1.15"
          />
          <line
            {...lineProps(project(20, 0, 4.0), project(20, 10, 4.0))}
            stroke="#34343c"
            strokeWidth="1"
          />
          {backGlassSeams.map((v) => (
            <line
              key={`far-seam-${v}`}
              {...lineProps(project(20, v, 0), project(20, v, 3.0))}
              stroke="#3a3a42"
              strokeWidth="0.85"
            />
          ))}

          {/* Back-side structural posts (v = 0) */}
          {backSidePosts.map((post) => (
            <line
              key={`back-post-${post.u}`}
              {...lineProps(project(post.u, 0, 0), project(post.u, 0, post.z))}
              stroke={post.u === 0 || post.u === 20 ? "#52525c" : "#3a3a42"}
              strokeWidth={post.u === 0 || post.u === 20 ? "1.25" : "1"}
            />
          ))}
        </g>

        {/* 2. Subtle playing surface tint + interior service markings */}
        <g className="rpl-court-interior">
          <path d={perimeterPath} fill="url(#rpl-floor-tint)" />
          {/* Near service line */}
          <line
            {...lineProps(sNearL, sNearR)}
            stroke="#a8a8b3"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          {/* Far service line */}
          <line
            {...lineProps(sFarL, sFarR)}
            stroke="#a8a8b3"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          {/* Center service line dividing the 4 service boxes */}
          <line
            {...lineProps(sMidNear, sMidFar)}
            stroke="#a8a8b3"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
        </g>

        {/* 3. Outer court perimeter — primary continuous stroke-draw */}
        <path
          className="rpl-court-perimeter"
          d={perimeterPath}
          pathLength={1000}
          stroke="#d4d4dc"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* 4. Center transverse net (gives strong central volume) */}
        <g className="rpl-court-net">
          {/* Subtle net shadow/base line on court */}
          <line
            {...lineProps(netBaseL, netBaseR)}
            stroke="#52525b"
            strokeWidth="1.1"
          />
          {/* Translucent net body */}
          <path d={netFillPath} fill="rgba(255, 255, 255, 0.05)" />
          {/* Net mesh verticals */}
          {netVerticals.map((lp, idx) => (
            <line
              key={`nv-${idx}`}
              {...lp}
              stroke="rgba(212, 212, 220, 0.24)"
              strokeWidth="0.75"
            />
          ))}
          {/* Net mesh horizontals */}
          {netHorizontals.map((d, idx) => (
            <path
              key={`nh-${idx}`}
              d={d}
              stroke="rgba(212, 212, 220, 0.22)"
              strokeWidth="0.75"
            />
          ))}
          {/* Net posts */}
          <line
            {...lineProps(netBaseL, project(10, 0, 1.04))}
            stroke="#a1a1aa"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <line
            {...lineProps(netBaseR, project(10, 10, 1.04))}
            stroke="#a1a1aa"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Top white/silver net band */}
          <path
            d={netTopPath}
            stroke="#f4f4f5"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </g>

        {/* 5. Foreground glass walls & subtle enclosure (near-left back + front returns) */}
        <g className="rpl-court-enclosure">
          {/* Near-left back glass wall (u = 0) */}
          <polygon points={nearBackGlass} fill="url(#rpl-glass-near)" />
          <polygon
            points={nearBackTopMesh}
            fill="rgba(255, 255, 255, 0.01)"
            stroke="#32323a"
            strokeWidth="0.95"
          />
          <line
            {...lineProps(project(0, 0, 3.0), project(0, 10, 3.0))}
            stroke="#4c4c56"
            strokeWidth="1.1"
          />
          <line
            {...lineProps(project(0, 0, 4.0), project(0, 10, 4.0))}
            stroke="#32323a"
            strokeWidth="0.95"
          />
          {backGlassSeams.map((v) => (
            <line
              key={`near-seam-${v}`}
              {...lineProps(project(0, v, 0), project(0, v, 3.0))}
              stroke="#34343c"
              strokeWidth="0.8"
            />
          ))}

          {/* Front-side stepped glass returns (v = 10) */}
          <polygon points={nearFrontGlassA} fill="url(#rpl-glass-near)" />
          <polygon points={nearFrontGlassB} fill="url(#rpl-glass-near)" />
          <polygon points={farFrontGlassA} fill="url(#rpl-glass-near)" />
          <polygon points={farFrontGlassB} fill="url(#rpl-glass-near)" />

          {/* Front-side top rails for the glass returns & upper rail */}
          <line
            {...lineProps(project(0, 10, 3.0), project(2, 10, 3.0))}
            stroke="#4a4a54"
            strokeWidth="1.05"
          />
          <line
            {...lineProps(project(2, 10, 2.0), project(4, 10, 2.0))}
            stroke="#44444e"
            strokeWidth="0.9"
          />
          <line
            {...lineProps(project(16, 10, 2.0), project(18, 10, 2.0))}
            stroke="#44444e"
            strokeWidth="0.9"
          />
          <line
            {...lineProps(project(18, 10, 3.0), project(20, 10, 3.0))}
            stroke="#4a4a54"
            strokeWidth="1.05"
          />
          {/* Subtle top connecting rail along front sideline */}
          <line
            {...lineProps(project(2, 10, 3.0), project(18, 10, 3.0))}
            stroke="#2f2f37"
            strokeWidth="0.9"
          />

          {/* Front-side structural posts (v = 10) */}
          {frontSidePosts.map((post) => (
            <line
              key={`front-post-${post.u}`}
              {...lineProps(project(post.u, 10, 0), project(post.u, 10, post.z))}
              stroke={post.u === 0 || post.u === 20 ? "#4e4e58" : "#34343c"}
              strokeWidth={post.u === 0 || post.u === 20 ? "1.2" : "0.95"}
            />
          ))}
        </g>
      </svg>
    </div>
  );
};
