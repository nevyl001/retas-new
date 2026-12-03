import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  loadCoverageForCourt,
  loadRivieraCamCatalog,
  resolvePlayableVideoUrl,
} from "../../lib/rivieracam/catalog";
import { RIVIERACAM_COVER_PHOTO } from "../../lib/rivieracam/coverAssets";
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

type View = "courts" | "find" | "player";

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

/** Pieza gráfica grafito — líneas de pista a gran escala, sin rótulo superpuesto. */
function CourtGraphic() {
  return (
    <div className="rcam-court-ph" aria-hidden="true">
      {/* Recorte grande: viewBox centrado en la red y las cajas de saque */}
      <svg className="rcam-court-ph__svg" viewBox="70 28 260 150" fill="none">
        <defs>
          <pattern
            id="rcamGrain"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="1" cy="1" r="0.55" fill="rgba(255,255,255,0.045)" />
          </pattern>
        </defs>
        <rect x="70" y="28" width="260" height="150" fill="#161618" />
        <rect x="70" y="28" width="260" height="150" fill="url(#rcamGrain)" />
        <rect
          x="18"
          y="14"
          width="364"
          height="197"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="2.5"
        />
        <line
          x1="18"
          y1="112.5"
          x2="382"
          y2="112.5"
          stroke="rgba(255,255,255,0.42)"
          strokeWidth="3"
        />
        <line
          x1="200"
          y1="14"
          x2="200"
          y2="52"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
        />
        <line
          x1="200"
          y1="173"
          x2="200"
          y2="211"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
        />
        <rect
          x="110"
          y="40"
          width="180"
          height="48"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
        />
        <rect
          x="110"
          y="137"
          width="180"
          height="48"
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
  const [clubs, setClubs] = useState<RivieraCamClub[]>([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [clubId, setClubId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [clubPickerOpen, setClubPickerOpen] = useState(false);
  const [view, setView] = useState<View>("courts");
  const [courtId, setCourtId] = useState<string | null>(null);
  const [cameraAssignmentId, setCameraAssignmentId] = useState<string | null>(
    null
  );
  const [coverage, setCoverage] = useState<CoverageSegment[]>([]);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [heroReady, setHeroReady] = useState(false);

  const club = useMemo(
    () => clubs.find((c) => c.id === clubId) || clubs[0] || null,
    [clubs, clubId]
  );

  const timeZone = club?.timeZone || "America/Mexico_City";
  const today = civilDateInTimeZone(timeZone);
  const yesterday = shiftCivilDate(today, -1);
  const [selectedDate, setSelectedDate] = useState(yesterday);
  const [selectedMin, setSelectedMin] = useState(20 * 60 + 40);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const clubPickerRef = useRef<HTMLDivElement>(null);
  const clubTriggerRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const courtCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await loadRivieraCamCatalog();
        if (cancelled) return;
        setClubs(next);
        if (next.length === 1) {
          setClubId(next[0].id);
        } else if (next.length > 0) {
          setClubId((prev) =>
            next.some((c) => c.id === prev) ? prev : next[0].id
          );
        } else {
          setClubId("");
        }
      } finally {
        if (!cancelled) setCatalogReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(t)) {
        setMenuOpen(false);
      }
      if (
        clubPickerOpen &&
        clubPickerRef.current &&
        !clubPickerRef.current.contains(t) &&
        clubTriggerRef.current &&
        !clubTriggerRef.current.contains(t)
      ) {
        // En móvil el sheet se cierra con backdrop / botón; en desktop anclado.
        if (window.matchMedia("(min-width: 768px)").matches) {
          setClubPickerOpen(false);
        }
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [clubPickerOpen]);

  useEffect(() => {
    let cancelled = false;
    if (!courtId || view === "courts") {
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

  const selectClub = (next: RivieraCamClub) => {
    setClubId(next.id);
    setClubPickerOpen(false);
    setCourtId(null);
    setCameraAssignmentId(null);
    setView("courts");
    setPlayUrl(null);
    setSelectedDate(shiftCivilDate(civilDateInTimeZone(next.timeZone), -1));
    setSelectedMin(20 * 60 + 40);
  };

  const openCourt = (court: RivieraCamCourt) => {
    const cams = court.cameras || [];
    const primary =
      cams.find((c) => c.isPrimary) || cams[0] || null;
    runViewTransition(() => {
      setCourtId(court.id);
      setCameraAssignmentId(primary?.assignmentId || null);
      setPlayUrl(null);
      setView("find");
      setClubPickerOpen(false);
    });
  };

  const goBackToCourts = () => {
    const restoreId = courtId;
    runViewTransition(() => {
      setView("courts");
      setPlayUrl(null);
    });
    // Restaurar foco/scroll a la cancha tras la transición.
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
  const vtName = courtId ? `rcam-court-${courtId}` : undefined;

  return (
    <div className={`rcam rcam--app${view === "courts" ? " rcam--cover" : ""}`}>
      <header className="rcam-top">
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

      {view === "courts" ? (
        <section
          className={`rcam-hero${heroReady ? " is-ready" : ""}`}
          aria-label="Portada Riviera Cam"
        >
          <div className="rcam-hero__media">
            <img
              className="rcam-hero__img"
              src={RIVIERACAM_COVER_PHOTO}
              alt=""
              width={1600}
              height={900}
              fetchPriority="high"
              ref={(el) => {
                if (el && el.complete) setHeroReady(true);
              }}
              onLoad={() => setHeroReady(true)}
            />
          </div>
          <div className="rcam-hero__shade" aria-hidden="true" />
          <div className="rcam-hero__copy">
            {catalogReady && club ? (
              <>
                <div className="rcam-hero__club-row">
                  <h1 className="rcam-hero__club">{club.name}</h1>
                  {clubs.length > 1 ? (
                    <div className="rcam-club-switch" ref={clubPickerRef}>
                      <button
                        ref={clubTriggerRef}
                        type="button"
                        className="rcam-club-switch__btn"
                        aria-expanded={clubPickerOpen}
                        aria-haspopup="listbox"
                        onClick={() => setClubPickerOpen((v) => !v)}
                      >
                        Cambiar club
                        <span aria-hidden="true"> ▾</span>
                      </button>
                      {clubPickerOpen ? (
                        <>
                          <button
                            type="button"
                            className="rcam-club-sheet__backdrop"
                            aria-label="Cerrar selector de club"
                            onClick={() => setClubPickerOpen(false)}
                          />
                          <div
                            className="rcam-club-sheet"
                            role="listbox"
                            aria-label="Clubes"
                          >
                            <p className="rcam-club-sheet__label">Clubes</p>
                            <ul className="rcam-club-sheet__list">
                              {clubs.map((c) => (
                                <li key={c.id}>
                                  <button
                                    type="button"
                                    role="option"
                                    aria-selected={c.id === club.id}
                                    className={
                                      c.id === club.id
                                        ? "rcam-club-sheet__item is-active"
                                        : "rcam-club-sheet__item"
                                    }
                                    onClick={() => selectClub(c)}
                                  >
                                    <span className="rcam-club-sheet__name">
                                      {c.name}
                                    </span>
                                    <span className="rcam-club-sheet__meta">
                                      {c.courts.length} canchas
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <p className="rcam-hero__cue">Elige la cancha donde jugaste.</p>
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      <main className="rcam-main">
        {!catalogReady ? (
          <p className="rcam__status">Cargando canchas…</p>
        ) : null}

        {catalogReady && clubs.length === 0 ? (
          <section className="rcam-empty" aria-live="polite">
            <h1 className="rcam-courts__title">Riviera Cam</h1>
            <p className="rcam-empty__msg">
              Este club aún no tiene canchas disponibles en Riviera Cam
            </p>
          </section>
        ) : null}

        {catalogReady && view === "courts" && club ? (
          <section className="rcam-courts" aria-label="Canchas del club">
            {club.courts.length === 0 ? (
              <p className="rcam-empty__msg" role="status">
                Este club aún no tiene canchas disponibles en Riviera Cam
              </p>
            ) : (
              <div
                className="rcam-grid"
                data-count={String(Math.min(courtCount, 4))}
              >
                {club.courts.map((c) => (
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
                      <span className="rcam-court-card__arrow" aria-hidden="true">
                        →
                      </span>
                    </div>
                  </button>
                ))}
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
                    viewTransitionName: vtName,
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
