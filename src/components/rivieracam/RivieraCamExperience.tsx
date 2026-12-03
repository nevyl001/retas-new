import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  loadCoverageForCourt,
  loadRivieraCamCatalog,
  resolvePlayableVideoUrl,
} from "../../lib/rivieracam/catalog";
import { formatClubCourtCount } from "../../lib/rivieracam/playerCatalogNormalize";
import type {
  CoverageSegment,
  RivieraCamClub,
  RivieraCamCourt,
} from "../../lib/rivieracam/types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "../../lib/rivieracam/types";
import {
  civilDateInTimeZone,
  clampTimelineMin,
  formatLongCivilDate,
  formatSegmentInterval,
  labelToMinutes,
  minutesToLabel,
  shiftCivilDate,
  statusAtMinute,
} from "../../lib/rivieracam/coverageUtils";

type View = "clubs" | "courts" | "find" | "player";
type CatalogUi =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "empty"; associationGap: string | null }
  | { phase: "ready"; clubs: RivieraCamClub[] };

type Props = {
  playerName: string;
  onLogout: () => void;
  loggingOut?: boolean;
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function runViewTransition(update: () => void): void {
  if (prefersReducedMotion()) {
    update();
    return;
  }
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };
  if (typeof doc.startViewTransition === "function") {
    doc.startViewTransition(update);
    return;
  }
  update();
}

/** Cancha reglamentaria en perspectiva — fondo ligero SVG/CSS. */
function AnimatedPadelCourtBg() {
  return (
    <div className="rcam-padel-bg" aria-hidden="true">
      <svg
        className="rcam-padel-bg__svg"
        viewBox="0 0 900 640"
        preserveAspectRatio="xMaxYMid slice"
      >
        <defs>
          <linearGradient id="rcamFloor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1c1c1f" />
            <stop offset="55%" stopColor="#121214" />
            <stop offset="100%" stopColor="#0a0a0b" />
          </linearGradient>
          <linearGradient id="rcamGlass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="rgba(210,216,224,0.16)" />
            <stop offset="45%" stopColor="rgba(255,255,255,0.04)" />
            <stop offset="100%" stopColor="rgba(160,168,180,0.08)" />
          </linearGradient>
          <linearGradient id="rcamShine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="rgba(255,255,255,0)" />
            <stop offset="45%" stopColor="rgba(232,236,242,0.55)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
          <filter id="rcamSoft" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.2" />
          </filter>
        </defs>
        <ellipse
          className="rcam-padel-bg__glow"
          cx="620"
          cy="300"
          rx="340"
          ry="250"
          fill="rgba(255,255,255,0.035)"
        />
        <g className="rcam-padel-bg__court" transform="translate(210 70)">
          <path
            d="M80 40 L560 70 L540 470 L40 410 Z"
            fill="url(#rcamFloor)"
            stroke="rgba(220,226,234,0.28)"
            strokeWidth="3"
          />
          <path
            d="M80 40 L560 70 L560 95 L80 65 Z"
            fill="url(#rcamGlass)"
            opacity="0.9"
          />
          <path
            d="M560 70 L540 470 L560 470 L580 70 Z"
            fill="url(#rcamGlass)"
            opacity="0.55"
          />
          <path
            d="M80 40 L40 410 L55 412 L95 42 Z"
            fill="url(#rcamGlass)"
            opacity="0.35"
          />
          <line
            x1="300"
            y1="55"
            x2="280"
            y2="440"
            stroke="rgba(232,236,242,0.55)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="145"
            y1="150"
            x2="470"
            y2="175"
            stroke="rgba(220,226,234,0.32)"
            strokeWidth="2"
          />
          <line
            x1="125"
            y1="300"
            x2="455"
            y2="325"
            stroke="rgba(220,226,234,0.32)"
            strokeWidth="2"
          />
          <path
            d="M210 150 L215 300 L390 318 L385 168 Z"
            fill="none"
            stroke="rgba(220,226,234,0.22)"
            strokeWidth="1.8"
          />
          <ellipse
            cx="290"
            cy="430"
            rx="170"
            ry="18"
            fill="rgba(255,255,255,0.035)"
            filter="url(#rcamSoft)"
          />
          <rect
            className="rcam-padel-bg__shine"
            x="90"
            y="42"
            width="120"
            height="8"
            rx="4"
            fill="url(#rcamShine)"
          />
        </g>
      </svg>
    </div>
  );
}

/** Miniatura grafito para tarjetas de cancha. */
function CourtGraphic() {
  return (
    <div className="rcam-court-ph" aria-hidden="true">
      <svg className="rcam-court-ph__svg" viewBox="0 0 320 180" fill="none">
        <rect width="320" height="180" fill="#161618" />
        <rect
          x="36"
          y="22"
          width="248"
          height="136"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="2.5"
        />
        <line
          x1="160"
          y1="22"
          x2="160"
          y2="158"
          stroke="rgba(255,255,255,0.42)"
          strokeWidth="3"
        />
        <rect
          x="70"
          y="40"
          width="180"
          height="42"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
        />
        <rect
          x="70"
          y="98"
          width="180"
          height="42"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
        />
      </svg>
    </div>
  );
}

export const RivieraCamExperience: React.FC<Props> = ({
  playerName,
  onLogout,
  loggingOut = false,
}) => {
  const [catalogUi, setCatalogUi] = useState<CatalogUi>({ phase: "loading" });
  const [clubId, setClubId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState<View>("clubs");
  const [courtId, setCourtId] = useState<string | null>(null);
  const [cameraAssignmentId, setCameraAssignmentId] = useState<string | null>(
    null
  );
  const [coverage, setCoverage] = useState<CoverageSegment[]>([]);
  const [playUrl, setPlayUrl] = useState<string | null>(null);

  const clubs = useMemo(
    () => (catalogUi.phase === "ready" ? catalogUi.clubs : []),
    [catalogUi]
  );
  const club = useMemo(
    () => clubs.find((c) => c.id === clubId) || null,
    [clubs, clubId]
  );

  const timeZone = club?.timeZone || "America/Mexico_City";
  const today = civilDateInTimeZone(timeZone);
  const yesterday = shiftCivilDate(today, -1);
  const [selectedDate, setSelectedDate] = useState(yesterday);
  const [selectedMin, setSelectedMin] = useState(20 * 60 + 40);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const courtCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const clubCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const loadCatalog = async () => {
    setCatalogUi({ phase: "loading" });
    try {
      const result = await loadRivieraCamCatalog();
      if (result.status === "ok") {
        setCatalogUi({ phase: "ready", clubs: result.clubs });
        setClubId((prev) =>
          result.clubs.some((c) => c.id === prev) ? prev : ""
        );
        if (result.clubs.length === 0) {
          setView("clubs");
        }
        return;
      }
      if (result.status === "empty") {
        setCatalogUi({
          phase: "empty",
          associationGap: result.associationGap,
        });
        setClubId("");
        setView("clubs");
        return;
      }
      setCatalogUi({ phase: "error", message: result.message });
      setView("clubs");
    } catch {
      setCatalogUi({
        phase: "error",
        message: "No se pudo cargar el catálogo de clubes.",
      });
      setView("clubs");
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(t)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!courtId || view === "clubs" || view === "courts") {
      setCoverage([]);
      return;
    }
    (async () => {
      const segs = await loadCoverageForCourt(courtId, cameraAssignmentId);
      if (!cancelled) setCoverage(segs);
    })();
    return () => {
      cancelled = true;
    };
  }, [courtId, cameraAssignmentId, view, selectedDate]);

  const enterClub = (next: RivieraCamClub) => {
    runViewTransition(() => {
      setClubId(next.id);
      setCourtId(null);
      setCameraAssignmentId(null);
      setPlayUrl(null);
      setView("courts");
      setSelectedDate(shiftCivilDate(civilDateInTimeZone(next.timeZone), -1));
      setSelectedMin(20 * 60 + 40);
    });
  };

  const changeClub = () => {
    const restoreClubId = clubId;
    runViewTransition(() => {
      setView("clubs");
      setCourtId(null);
      setCameraAssignmentId(null);
      setPlayUrl(null);
      // Conserva clubId para restaurar foco en la tarjeta del directorio.
    });
    window.setTimeout(() => {
      if (!restoreClubId) return;
      const el = clubCardRefs.current[restoreClubId];
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, prefersReducedMotion() ? 0 : 320);
  };

  const openCourt = (court: RivieraCamCourt) => {
    const cams = court.cameras || [];
    const primary = cams.find((c) => c.isPrimary) || cams[0] || null;
    runViewTransition(() => {
      setCourtId(court.id);
      setCameraAssignmentId(primary?.assignmentId || null);
      setPlayUrl(null);
      setView("find");
    });
  };

  const goBackToCourts = () => {
    const restoreId = courtId;
    runViewTransition(() => {
      setView("courts");
      setPlayUrl(null);
    });
    window.setTimeout(() => {
      if (!restoreId) return;
      const el = courtCardRefs.current[restoreId];
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, prefersReducedMotion() ? 0 : 320);
  };

  const goBackToFind = () => {
    runViewTransition(() => {
      setView("find");
    });
  };

  const court = club?.courts.find((c) => c.id === courtId) || null;
  const courtCameras = court?.cameras || [];
  const selectedCamera =
    courtCameras.find((c) => c.assignmentId === cameraAssignmentId) ||
    courtCameras.find((c) => c.isPrimary) ||
    courtCameras[0] ||
    null;
  const status = statusAtMinute(coverage, selectedMin);
  const playableUrl =
    status.kind === "recorded"
      ? resolvePlayableVideoUrl(status.segment)
      : null;
  const timeValue = minutesToLabel(clampTimelineMin(selectedMin));

  const onTimeInput = (value: string) => {
    const mins = labelToMinutes(value);
    if (mins == null) return;
    setSelectedMin(clampTimelineMin(mins));
  };

  const openRecording = () => {
    if (!playableUrl) return;
    runViewTransition(() => {
      setPlayUrl(playableUrl);
      setView("player");
    });
  };

  const timelineSpan =
    RIVIERACAM_TIMELINE_END_MIN - RIVIERACAM_TIMELINE_START_MIN;

  const seekBy = (deltaSec: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, el.currentTime + deltaSec);
  };

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  };

  const requestFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen();
    }
  };

  const courtCount = club?.courts.length ?? 0;
  const vtCourt = courtId ? `rcam-court-${courtId}` : undefined;
  const vtClubMedia = clubId ? `rcam-club-media-${clubId}` : undefined;
  const vtClubName = clubId ? `rcam-club-name-${clubId}` : undefined;

  const courtHasCameras = (court?.cameras?.length || 0) > 0;

  return (
    <div className="rcam rcam--app">
      {view === "clubs" || catalogUi.phase !== "ready" ? (
        <AnimatedPadelCourtBg />
      ) : null}
      <header className="rcam-top rcam-top--sticky">
        <div className="rcam-top__brand">
          <img
            className="rcam-top__logo"
            src="/logo-riviera.png"
            alt=""
            width={160}
            height={44}
          />
          <span className="rcam-top__product">Riviera Cam</span>
        </div>
        <div className="rcam-top__player" ref={menuRef}>
          <button
            type="button"
            className="rcam-top__player-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {playerName}
          </button>
          {menuOpen ? (
            <div className="rcam-top__menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="rcam-top__menu-item"
                disabled={loggingOut}
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
              >
                {loggingOut ? "Cerrando…" : "Cerrar sesión"}
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <main className="rcam-main">
        {catalogUi.phase === "loading" ? (
          <p className="rcam__status" role="status">
            Cargando clubes…
          </p>
        ) : null}

        {catalogUi.phase === "error" ? (
          <section className="rcam-empty" aria-live="polite">
            <h1 className="rcam-dir__title">Elige tu club</h1>
            <p className="rcam-empty__msg" role="alert">
              {catalogUi.message}
            </p>
            <button
              type="button"
              className="rcam__btn rcam__btn--primary rcam-empty__retry"
              onClick={() => void loadCatalog()}
            >
              Reintentar
            </button>
          </section>
        ) : null}

        {catalogUi.phase === "empty" ? (
          <section className="rcam-empty rcam-empty--on-court" aria-live="polite">
            <h1 className="rcam-dir__title">Elige tu club</h1>
            <p className="rcam-empty__msg">
              Aún no hay clubes disponibles en Riviera Cam
            </p>
          </section>
        ) : null}

        {catalogUi.phase === "ready" && view === "clubs" ? (
          <section className="rcam-dir" aria-label="Directorio de clubes">
            <h1 className="rcam-dir__title">Elige tu club</h1>
            <div
              className="rcam-club-grid"
              data-count={String(Math.min(clubs.length, 3))}
            >
              {clubs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="rcam-club-card"
                  ref={(el) => {
                    clubCardRefs.current[c.id] = el;
                  }}
                  aria-label={`${c.name}. ${formatClubCourtCount(c)}`}
                  onClick={() => enterClub(c)}
                >
                  <div
                    className="rcam-club-card__row"
                    style={
                      {
                        viewTransitionName: `rcam-club-media-${c.id}`,
                      } as React.CSSProperties
                    }
                  >
                    <span className="rcam-club-card__logo-slot">
                      {c.logoUrl ? (
                        <img
                          className="rcam-club-card__logo"
                          src={c.logoUrl}
                          alt=""
                        />
                      ) : (
                        <span className="rcam-club-card__mark" aria-hidden="true">
                          {c.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <div className="rcam-club-card__copy">
                      <span
                        className="rcam-club-card__name"
                        style={
                          {
                            viewTransitionName: `rcam-club-name-${c.id}`,
                          } as React.CSSProperties
                        }
                      >
                        {c.name}
                      </span>
                      <span className="rcam-club-card__meta">
                        {formatClubCourtCount(c)}
                      </span>
                    </div>
                    <span className="rcam-club-card__arrow" aria-hidden="true">
                      →
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {catalogUi.phase === "ready" && view === "courts" && club ? (
          <section className="rcam-courts" aria-label="Canchas del club">
            <div className="rcam-club-head">
              <div
                className="rcam-club-head__media rcam-club-head__media--brand"
                style={
                  {
                    viewTransitionName: vtClubMedia,
                  } as React.CSSProperties
                }
              >
                {club.logoUrl ? (
                  <img
                    className="rcam-club-head__logo"
                    src={club.logoUrl}
                    alt=""
                  />
                ) : (
                  <span className="rcam-club-card__mark" aria-hidden="true">
                    {club.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </div>
              <div className="rcam-club-head__copy">
                <h1
                  className="rcam-club-head__name"
                  style={
                    {
                      viewTransitionName: vtClubName,
                    } as React.CSSProperties
                  }
                >
                  {club.name}
                </h1>
                <button
                  type="button"
                  className="rcam-back rcam-back--inline"
                  onClick={changeClub}
                >
                  Cambiar club
                </button>
                <p className="rcam-club-head__meta">
                  {formatClubCourtCount(club)}
                </p>
              </div>
            </div>

            {club.courts.length === 0 ? (
              <p className="rcam-empty__msg" role="status">
                Este club aún no tiene canchas disponibles en Riviera Cam
              </p>
            ) : (
              <div
                className="rcam-grid"
                data-count={String(Math.min(courtCount, 4))}
              >
                {club.courts.map((c) => {
                  const camCount = c.cameras?.length || 0;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="rcam-court-card"
                      ref={(el) => {
                        courtCardRefs.current[c.id] = el;
                      }}
                      onClick={() => openCourt(c)}
                    >
                      <div
                        className="rcam-court-card__media"
                        style={
                          {
                            viewTransitionName: `rcam-court-${c.id}`,
                          } as React.CSSProperties
                        }
                      >
                        {c.photoUrl ? (
                          <img src={c.photoUrl} alt="" loading="lazy" />
                        ) : (
                          <CourtGraphic />
                        )}
                      </div>
                      <div className="rcam-court-card__foot">
                        <span className="rcam-court-card__name">{c.name}</span>
                        <span className="rcam-court-card__cams">
                          {camCount === 0
                            ? "Próximamente"
                            : camCount === 1
                              ? "1 ángulo"
                              : `${camCount} ángulos`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}

        {view === "find" && club && court ? (
          <section className="rcam-find" aria-label="Encontrar la jugada">
            <button type="button" className="rcam-back" onClick={goBackToCourts}>
              ← Volver a canchas
            </button>

            <div className="rcam-find__hero">
              <div
                className="rcam-find__hero-media"
                style={
                  {
                    viewTransitionName: vtCourt,
                  } as React.CSSProperties
                }
              >
                {court.photoUrl ? (
                  <img src={court.photoUrl} alt="" />
                ) : (
                  <CourtGraphic />
                )}
              </div>
              <div className="rcam-find__hero-copy">
                <p className="rcam-find__club">{club.name}</p>
                <h1 className="rcam-find__court">{court.name}</h1>
              </div>
            </div>

            {!courtHasCameras ? (
              <div className="rcam-pending-court" role="status">
                <p className="rcam-pending-court__title">
                  Las grabaciones de esta cancha estarán disponibles próximamente
                </p>
                <div className="rcam-pending-court__actions">
                  <button
                    type="button"
                    className="rcam__btn rcam__btn--primary"
                    onClick={goBackToCourts}
                  >
                    Volver a canchas
                  </button>
                  <button
                    type="button"
                    className="rcam__btn"
                    onClick={changeClub}
                  >
                    Cambiar club
                  </button>
                </div>
              </div>
            ) : null}

            {courtHasCameras ? (
              <>
            {courtCameras.length > 1 ? (
              <div className="rcam-dates" role="group" aria-label="Ángulo">
                {courtCameras.map((cam) => (
                  <button
                    key={cam.assignmentId}
                    type="button"
                    className={
                      cam.assignmentId === selectedCamera?.assignmentId
                        ? "rcam-chip is-active"
                        : "rcam-chip"
                    }
                    onClick={() => setCameraAssignmentId(cam.assignmentId)}
                  >
                    {cam.angleLabel || cam.name}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="rcam-dates" role="group" aria-label="Fecha">
              <button
                type="button"
                className={
                  selectedDate === today ? "rcam-chip is-active" : "rcam-chip"
                }
                onClick={() => setSelectedDate(today)}
              >
                Hoy
              </button>
              <button
                type="button"
                className={
                  selectedDate === yesterday
                    ? "rcam-chip is-active"
                    : "rcam-chip"
                }
                onClick={() => setSelectedDate(yesterday)}
              >
                Ayer
              </button>
              <button
                type="button"
                className="rcam-chip"
                onClick={() => {
                  const el = dateInputRef.current;
                  if (!el) return;
                  const withPicker = el as HTMLInputElement & {
                    showPicker?: () => void;
                  };
                  if (typeof withPicker.showPicker === "function") {
                    withPicker.showPicker();
                  } else {
                    el.click();
                  }
                }}
              >
                Calendario
              </button>
              <input
                ref={dateInputRef}
                className="rcam-date-hidden"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Elegir fecha"
              />
            </div>
            <p className="rcam-find__fulldate">
              {formatLongCivilDate(selectedDate)}
            </p>

            <div className="rcam-timeblock">
              <div className="rcam-timeblock__head">
                <h2 className="rcam-section-label">Horario</h2>
                <label className="rcam-goto">
                  <span>Ir a la hora</span>
                  <input
                    type="time"
                    value={timeValue}
                    step={60}
                    onChange={(e) => onTimeInput(e.target.value)}
                  />
                </label>
              </div>

              <div
                className="rcam-timeline"
                role="img"
                aria-label="Línea de tiempo de grabación de 07:00 a 23:00"
              >
                <div className="rcam-timeline__track">
                  {coverage.map((seg) => {
                    const left =
                      ((seg.startMin - RIVIERACAM_TIMELINE_START_MIN) /
                        timelineSpan) *
                      100;
                    const width =
                      ((seg.endMin - seg.startMin) / timelineSpan) * 100;
                    return (
                      <div
                        key={`${seg.startMin}-${seg.endMin}-${seg.kind}`}
                        className={`rcam-timeline__seg rcam-timeline__seg--${seg.kind}`}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        title={`${formatSegmentInterval(seg)} · ${seg.kind}`}
                      />
                    );
                  })}
                  <div
                    className="rcam-timeline__needle"
                    style={{
                      left: `${
                        ((clampTimelineMin(selectedMin) -
                          RIVIERACAM_TIMELINE_START_MIN) /
                          timelineSpan) *
                        100
                      }%`,
                    }}
                  />
                </div>
                <div className="rcam-timeline__hours" aria-hidden="true">
                  <span>07:00</span>
                  <span>15:00</span>
                  <span>23:00</span>
                </div>
              </div>

              <ul className="rcam-legend">
                <li>
                  <span className="rcam-legend__swatch rcam-legend__swatch--recorded" />
                  Grabado
                </li>
                <li>
                  <span className="rcam-legend__swatch rcam-legend__swatch--gap" />
                  Sin grabación
                </li>
                <li>
                  <span className="rcam-legend__swatch rcam-legend__swatch--pending" />
                  Grabaciones pendientes de configurar
                </li>
              </ul>

              {status.kind === "recorded" && playableUrl ? (
                <p className="rcam-status-line">
                  Intervalo grabado: {formatSegmentInterval(status.segment)}
                </p>
              ) : null}
              {status.kind === "gap" ? (
                <p className="rcam-status-line">
                  Hueco: {formatSegmentInterval(status.segment)}
                </p>
              ) : null}
            </div>

            <div className="rcam-cta">
              {playableUrl ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--primary"
                  onClick={openRecording}
                >
                  Ver grabación
                </button>
              ) : null}
              {status.kind === "gap" ? (
                <>
                  <p className="rcam-cta__msg" role="status">
                    Sin grabación a esta hora
                  </p>
                  {status.nextRecordedStartMin != null ? (
                    <button
                      type="button"
                      className="rcam__btn rcam__btn--primary"
                      onClick={() =>
                        setSelectedMin(status.nextRecordedStartMin as number)
                      }
                    >
                      Ir a las {minutesToLabel(status.nextRecordedStartMin)}
                    </button>
                  ) : null}
                </>
              ) : null}
              {!playableUrl && status.kind !== "gap" ? (
                <p className="rcam-cta__msg" role="status">
                  {selectedCamera?.offersLive && !selectedCamera?.offersDvr
                    ? "Solo señal en vivo"
                    : "Grabaciones pendientes de configurar"}
                </p>
              ) : null}
            </div>
              </>
            ) : null}
          </section>
        ) : null}

        {view === "player" && club && court ? (
          <section className="rcam-player" aria-label="Reproducción">
            <button type="button" className="rcam-back" onClick={goBackToFind}>
              ← Volver
            </button>
            <p className="rcam-find__meta">
              <span>{club.name}</span>
              <span aria-hidden="true"> · </span>
              <strong>{court.name}</strong>
            </p>
            <p className="rcam-player__when">
              {formatLongCivilDate(selectedDate)} · {timeValue}
            </p>

            <div className="rcam-player__stage">
              {playUrl ? (
                <>
                  <div className="rcam-player__frame rcam-player__frame--video">
                    <video
                      ref={videoRef}
                      className="rcam-player__video"
                      src={playUrl}
                      controls={false}
                      playsInline
                      preload="metadata"
                    />
                  </div>
                  <div className="rcam-player__controls" aria-label="Controles">
                    <button
                      type="button"
                      className="rcam-ctrl"
                      onClick={() => seekBy(-10)}
                    >
                      −10 s
                    </button>
                    <button
                      type="button"
                      className="rcam-ctrl rcam-ctrl--main"
                      onClick={togglePlay}
                    >
                      Reproducir / Pausar
                    </button>
                    <button
                      type="button"
                      className="rcam-ctrl"
                      onClick={() => seekBy(10)}
                    >
                      +10 s
                    </button>
                    <button
                      type="button"
                      className="rcam-ctrl"
                      onClick={requestFullscreen}
                    >
                      Pantalla completa
                    </button>
                  </div>
                </>
              ) : (
                <div className="rcam-player__frame">
                  <p className="rcam-player__pending-title">
                    Horarios de grabación pendientes
                  </p>
                  <p className="rcam-player__pending-copy">
                    Todavía no hay un video reproducible para este horario.
                  </p>
                </div>
              )}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
};

export default RivieraCamExperience;
