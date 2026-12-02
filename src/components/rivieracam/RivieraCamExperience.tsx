import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  loadCoverageForCourt,
  loadRivieraCamCatalog,
  resolvePlayableVideoUrl,
} from "../../lib/rivieracam/catalog";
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

function CourtPlaceholder({ name }: { name: string }) {
  return (
    <div className="rcam-court-ph" aria-hidden="true">
      <svg className="rcam-court-ph__svg" viewBox="0 0 320 180" fill="none">
        <rect width="320" height="180" fill="#141416" />
        <rect
          x="36"
          y="22"
          width="248"
          height="136"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.5"
        />
        <line
          x1="36"
          y1="90"
          x2="284"
          y2="90"
          stroke="rgba(255,255,255,0.35)"
          strokeWidth="1.5"
        />
        <line
          x1="160"
          y1="22"
          x2="160"
          y2="52"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1"
        />
        <line
          x1="160"
          y1="128"
          x2="160"
          y2="158"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1"
        />
        <rect
          x="96"
          y="42"
          width="128"
          height="36"
          stroke="rgba(255,255,255,0.2)"
          strokeWidth="1"
        />
        <rect
          x="96"
          y="102"
          width="128"
          height="36"
          stroke="rgba(255,255,255,0.2)"
          strokeWidth="1"
        />
      </svg>
      <span className="rcam-court-ph__name">{name}</span>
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
  const [coverage, setCoverage] = useState<CoverageSegment[]>([]);
  const [playUrl, setPlayUrl] = useState<string | null>(null);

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
  const videoRef = useRef<HTMLVideoElement>(null);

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
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!courtId || view === "courts") {
      setCoverage([]);
      return;
    }
    (async () => {
      const segs = await loadCoverageForCourt(courtId);
      if (!cancelled) setCoverage(segs);
    })();
    return () => {
      cancelled = true;
    };
  }, [courtId, view, selectedDate]);

  const selectClub = (next: RivieraCamClub) => {
    setClubId(next.id);
    setClubPickerOpen(false);
    setCourtId(null);
    setView("courts");
    setPlayUrl(null);
    setSelectedDate(shiftCivilDate(civilDateInTimeZone(next.timeZone), -1));
    setSelectedMin(20 * 60 + 40);
  };

  const openCourt = (court: RivieraCamCourt) => {
    setCourtId(court.id);
    setPlayUrl(null);
    setView("find");
  };

  const court = club?.courts.find((c) => c.id === courtId) || null;
  const status = statusAtMinute(coverage, selectedMin);
  const playableUrl =
    status.kind === "recorded"
      ? resolvePlayableVideoUrl(status.segment)
      : null;
  const timeValue = minutesToLabel(clampTimelineMin(selectedMin));

  const goBackToCourts = () => {
    setView("courts");
    setPlayUrl(null);
  };

  const goBackToFind = () => {
    setView("find");
  };

  const onTimeInput = (value: string) => {
    const mins = labelToMinutes(value);
    if (mins == null) return;
    setSelectedMin(clampTimelineMin(mins));
  };

  const openRecording = () => {
    if (!playableUrl) return;
    setPlayUrl(playableUrl);
    setView("player");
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
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  };

  const requestFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen();
    }
  };

  return (
    <div className="rcam rcam--app">
      <header className="rcam-top">
        <div className="rcam-top__brand">
          <img
            className="rcam-top__logo"
            src="/logo-riviera.png"
            alt="Riviera Cam"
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
            <div className="rcam-courts__heading">
              <h1 className="rcam-courts__title">{club.name}</h1>
              {clubs.length > 1 ? (
                <button
                  type="button"
                  className="rcam-link-btn"
                  onClick={() => setClubPickerOpen((v) => !v)}
                  aria-expanded={clubPickerOpen}
                >
                  Cambiar club
                </button>
              ) : null}
            </div>

            {clubPickerOpen && clubs.length > 1 ? (
              <ul className="rcam-club-list" role="listbox" aria-label="Clubes">
                {clubs.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={c.id === club.id}
                      className={
                        c.id === club.id
                          ? "rcam-club-list__item is-active"
                          : "rcam-club-list__item"
                      }
                      onClick={() => selectClub(c)}
                    >
                      {c.name}
                      <span className="rcam-club-list__meta">
                        {c.courts.length} canchas
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <h2 className="rcam-section-label">Canchas</h2>
            {club.courts.length === 0 ? (
              <p className="rcam-empty__msg" role="status">
                Este club aún no tiene canchas disponibles en Riviera Cam
              </p>
            ) : (
              <div className="rcam-grid">
                {club.courts.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="rcam-court-card"
                    onClick={() => openCourt(c)}
                  >
                    <div className="rcam-court-card__media">
                      {c.photoUrl ? (
                        <img src={c.photoUrl} alt="" loading="lazy" />
                      ) : (
                        <CourtPlaceholder name={c.name} />
                      )}
                    </div>
                    <div className="rcam-court-card__foot">
                      <span className="rcam-court-card__name">{c.name}</span>
                      <span
                        className="rcam-court-card__arrow"
                        aria-hidden="true"
                      >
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
            <button
              type="button"
              className="rcam-back"
              onClick={goBackToCourts}
            >
              ← Volver a canchas
            </button>
            <p className="rcam-find__meta">
              <span>{club.name}</span>
              <span aria-hidden="true"> · </span>
              <strong>{court.name}</strong>
            </p>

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
                  Horarios de grabación pendientes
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
                  Horarios de grabación pendientes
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
