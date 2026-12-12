import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PATH_SYNC_EVENT } from "../../lib/appRouting";
import {
  buildRivieraCamUrl,
  hasRivieraCamNavParams,
  parseRivieraCamSearch,
  resolveRivieraCamNav,
  type RivieraCamNav,
  type RivieraCamView,
} from "../../lib/rivieracam/navState";
import { loadRivieraCamCatalog } from "../../lib/rivieracam/catalog";
import { formatPublicCategoriaLabel } from "../../lib/retaAbierta/dueloCourtLayout";
import { formatClubCourtCount } from "../../lib/rivieracam/playerCatalogNormalize";
import type {
  RivieraCamClub,
  RivieraCamCommunityAvatar,
  RivieraCamCourt,
  RivieraCamPlayerPass,
} from "../../lib/rivieracam/types";
import { RIVIERACAM_TIMELINE_START_MIN } from "../../lib/rivieracam/types";
import {
  civilDateInTimeZone,
  clampPlayerSelectableDate,
  clampTimelineMin,
} from "../../lib/rivieracam/coverageUtils";
import type { MatchDurationMin } from "../../lib/rivieracam/studioUtils";
import { RivieraCamClubLogoFrame } from "./RivieraCamClubLogoFrame";
import {
  RivieraCamCourtPlayer,
  type StudioChromeState,
} from "./RivieraCamCourtPlayer";
import { RivieraCamPadelBackdrop } from "./RivieraCamPadelBackdrop";
import { TablerIcon } from "../ui/TablerIcon";

type View = RivieraCamView;
type CatalogUi =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "empty"; associationGap: string | null }
  | { phase: "ready"; clubs: RivieraCamClub[] };

type Props = {
  playerName: string;
  playerPass?: RivieraCamPlayerPass | null;
  communityPlayers?: RivieraCamCommunityAvatar[];
  onLogout: () => void;
  onSessionExpired?: () => void;
  loggingOut?: boolean;
};

/** Marca de agua arquitectónica cenital para tarjetas de sedes. */
function VenueCourtWatermark() {
  return (
    <svg
      className="rcam-venue-card__court-bg"
      viewBox="0 0 180 110"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="10"
        y="10"
        width="160"
        height="90"
        rx="3"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <line
        x1="90"
        y1="10"
        x2="90"
        y2="100"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="3 3"
      />
      <line
        x1="44"
        y1="10"
        x2="44"
        y2="100"
        stroke="currentColor"
        strokeWidth="1"
      />
      <line
        x1="136"
        y1="10"
        x2="136"
        y2="100"
        stroke="currentColor"
        strokeWidth="1"
      />
      <line
        x1="44"
        y1="55"
        x2="136"
        y2="55"
        stroke="currentColor"
        strokeWidth="1"
      />
    </svg>
  );
}

function formatMemberShortName(name: string): string {
  const clean = name.trim().replace(/^@+/, "");
  return (clean.split(/\s+/)[0] || "Jugador").replace(/^@+/, "");
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "R";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[parts.length - 1][0] || ""}`.toUpperCase();
}

function HeaderMemberAvatar({
  photoUrl,
  name,
  className,
  onError,
}: {
  photoUrl: string | null;
  name: string;
  className: string;
  onError: () => void;
}) {
  return (
    <span className={className} aria-hidden="true">
      {photoUrl ? (
        <img
          src={photoUrl}
          alt=""
          className="rcam-top__avatar-img"
          onError={onError}
        />
      ) : (
        <span className="rcam-top__avatar-initials">
          {initialsFromName(name)}
        </span>
      )}
    </span>
  );
}

function syncRivieraCamHistory(
  nav: RivieraCamNav,
  mode: "push" | "replace"
): void {
  if (typeof window === "undefined") return;
  const next = buildRivieraCamUrl(nav, window.location.search);
  const current = window.location.pathname + window.location.search;
  if (next === current) return;
  if (mode === "push") {
    window.history.pushState({}, "", next);
  } else {
    window.history.replaceState({}, "", next);
  }
  window.dispatchEvent(new Event(PATH_SYNC_EVENT));
}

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

/** Plano arquitectónico minimalista de cancha cenital. */
function CourtGraphic() {
  const uid = React.useId().replace(/:/g, "");
  const floorId = `rcamCourtFloor-${uid}`;
  const glowId = `rcamCourtGlow-${uid}`;
  const lineId = `rcamCourtLine-${uid}`;
  return (
    <div className="rcam-court-ph" aria-hidden="true">
      <svg className="rcam-court-ph__svg" viewBox="0 0 320 180" fill="none">
        <defs>
          <radialGradient id={glowId} cx="50%" cy="46%" r="54%">
            <stop offset="0%" stopColor="#1b1b1f" stopOpacity="0.92" />
            <stop offset="60%" stopColor="#111114" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#09090b" stopOpacity="1" />
          </radialGradient>
          <linearGradient id={floorId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#141417" />
            <stop offset="100%" stopColor="#0b0b0d" />
          </linearGradient>
          <linearGradient id={lineId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.52" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.28" />
          </linearGradient>
        </defs>
        <rect width="320" height="180" fill={`url(#${glowId})`} />
        <rect
          x="36"
          y="22"
          width="248"
          height="136"
          rx="3"
          fill={`url(#${floorId})`}
          stroke={`url(#${lineId})`}
          strokeWidth="1.2"
        />
        <rect
          x="42"
          y="28"
          width="236"
          height="124"
          rx="1.5"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="0.9"
        />
        <line
          x1="160"
          y1="22"
          x2="160"
          y2="158"
          stroke="rgba(255,255,255,0.52)"
          strokeWidth="1.6"
          strokeDasharray="3 2"
        />
        <line
          x1="160"
          y1="16"
          x2="160"
          y2="24"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.2"
        />
        <line
          x1="160"
          y1="156"
          x2="160"
          y2="164"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.2"
        />
        <rect
          x="74"
          y="42"
          width="172"
          height="42"
          stroke="rgba(255,255,255,0.24)"
          strokeWidth="1.05"
        />
        <rect
          x="74"
          y="96"
          width="172"
          height="42"
          stroke="rgba(255,255,255,0.24)"
          strokeWidth="1.05"
        />
        <line
          x1="160"
          y1="42"
          x2="160"
          y2="84"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="1"
        />
        <line
          x1="160"
          y1="96"
          x2="160"
          y2="138"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="1"
        />
        <circle
          cx="160"
          cy="90"
          r="2.5"
          fill="rgba(255,255,255,0.45)"
        />
      </svg>
    </div>
  );
}

function scrollToTopSafe() {
  if (typeof window === "undefined") return;
  try {
    window.scrollTo?.({ top: 0, behavior: "auto" });
  } catch {
    /* ignore in jsdom */
  }
}

export const RivieraCamExperience: React.FC<Props> = ({
  playerName,
  playerPass = null,
  communityPlayers = [],
  onLogout,
  onSessionExpired,
  loggingOut = false,
}) => {
  const [catalogUi, setCatalogUi] = useState<CatalogUi>({ phase: "loading" });
  const [passImgFailed, setPassImgFailed] = useState(false);
  const [failedCommunityIds, setFailedCommunityIds] = useState<string[]>([]);
  const [clubId, setClubId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState<View>("clubs");
  const [courtId, setCourtId] = useState<string | null>(null);
  const [cameraAssignmentId, setCameraAssignmentId] = useState<string | null>(
    null
  );
  const catalogReqIdRef = useRef(0);
  const viewRef = useRef<View>("clubs");
  const cameraIdRef = useRef<string | null>(null);
  viewRef.current = view;
  cameraIdRef.current = cameraAssignmentId;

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
  // Default "Hoy" con inicio base en 07:00 hasta elegir o confirmar horario.
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedMin, setSelectedMin] = useState(RIVIERACAM_TIMELINE_START_MIN);
  const [selectedDurationMin, setSelectedDurationMin] =
    useState<MatchDurationMin>(90);
  const [courtEntrySeq, setCourtEntrySeq] = useState(0);
  const [studioHeaderMeta, setStudioHeaderMeta] = useState<{
    mode: "live" | "replay";
    session: "schedule" | "watch";
    slotRange: string | null;
    statusLabel: string;
    statusTone: "ready" | "warn" | "idle";
  } | null>(null);
  const studioBackHandlerRef = useRef<(() => void) | null>(null);
  const handleStudioChromeChange = useCallback(
    (next: StudioChromeState | null) => {
      studioBackHandlerRef.current = next ? next.onBackToSchedule : null;
      if (!next) {
        setStudioHeaderMeta(null);
        return;
      }
      setStudioHeaderMeta((prev) => {
        if (
          prev &&
          prev.mode === next.mode &&
          prev.session === next.session &&
          prev.slotRange === next.slotRange &&
          prev.statusLabel === next.statusLabel &&
          prev.statusTone === next.statusTone
        ) {
          return prev;
        }
        return {
          mode: next.mode,
          session: next.session,
          slotRange: next.slotRange,
          statusLabel: next.statusLabel,
          statusTone: next.statusTone,
        };
      });
    },
    []
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const courtCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const clubCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const applyResolvedNav = useCallback(
    (
      resolved: RivieraCamNav,
      authorizedClubs: readonly RivieraCamClub[],
      opts?: { syncMode?: "replace" | "none" }
    ) => {
      const targetClub =
        authorizedClubs.find((c) => c.id === resolved.clubId) || null;
      const tz = targetClub?.timeZone || "America/Mexico_City";
      const defaultDate = civilDateInTimeZone(tz);
      const effectiveView: View = resolved.view;
      const nextDate = clampPlayerSelectableDate(
        resolved.date || defaultDate,
        defaultDate
      );
      const nextMin = resolved.minutes ?? RIVIERACAM_TIMELINE_START_MIN;
      const nextDuration: MatchDurationMin =
        resolved.duration === 60 ||
        resolved.duration === 90 ||
        resolved.duration === 120
          ? resolved.duration
          : 90;
      const persistTimeline =
        resolved.date != null ||
        resolved.minutes != null ||
        resolved.duration != null ||
        effectiveView === "player";

      setClubId(resolved.clubId || "");
      setCourtId(resolved.courtId);
      setCameraAssignmentId(resolved.cameraId);
      setView(effectiveView);
      setSelectedDate(nextDate);
      setSelectedMin(nextMin);
      setSelectedDurationMin(nextDuration);
      if (effectiveView === "find") {
        scrollToTopSafe();
      }

      if (opts?.syncMode === "replace") {
        const canonical: RivieraCamNav = {
          ...resolved,
          view: effectiveView,
          date: persistTimeline ? nextDate : null,
          minutes: persistTimeline ? nextMin : null,
          duration: persistTimeline ? nextDuration : null,
        };
        syncRivieraCamHistory(canonical, "replace");
      }
    },
    []
  );

  const loadCatalog = useCallback(async () => {
    const reqId = ++catalogReqIdRef.current;
    setCatalogUi({ phase: "loading" });
    try {
      const result = await loadRivieraCamCatalog();
      if (reqId !== catalogReqIdRef.current) return;
      if (result.status === "ok") {
        const search =
          typeof window !== "undefined" ? window.location.search : "";
        const req = parseRivieraCamSearch(search);
        const { nav, degraded } = resolveRivieraCamNav(req, result.clubs);
        applyResolvedNav(nav, result.clubs, {
          syncMode:
            degraded ||
            hasRivieraCamNavParams(search) ||
            nav.view !== "clubs"
              ? "replace"
              : "none",
        });
        setCatalogUi({ phase: "ready", clubs: result.clubs });
        return;
      }
      if (result.status === "empty") {
        setCatalogUi({
          phase: "empty",
          associationGap: result.associationGap,
        });
        setClubId("");
        setCourtId(null);
        setCameraAssignmentId(null);
        setView("clubs");
        if (
          typeof window !== "undefined" &&
          hasRivieraCamNavParams(window.location.search)
        ) {
          syncRivieraCamHistory(
            {
              view: "clubs",
              clubId: null,
              courtId: null,
              cameraId: null,
              date: null,
              minutes: null,
            },
            "replace"
          );
        }
        return;
      }
      if (
        result.message === "Tu sesión expiró. Vuelve a entrar." &&
        onSessionExpired
      ) {
        onSessionExpired();
        return;
      }
      setCatalogUi({ phase: "error", message: result.message });
    } catch {
      if (reqId !== catalogReqIdRef.current) return;
      setCatalogUi({
        phase: "error",
        message: "No se pudo cargar el catálogo de clubes.",
      });
    }
  }, [applyResolvedNav, onSessionExpired]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (catalogUi.phase !== "ready") return;
    const onPopState = () => {
      if (typeof window === "undefined") return;
      const req = parseRivieraCamSearch(window.location.search);
      const { nav, degraded } = resolveRivieraCamNav(req, catalogUi.clubs);
      applyResolvedNav(nav, catalogUi.clubs, {
        syncMode: degraded ? "replace" : "none",
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [catalogUi, applyResolvedNav]);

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

  const court = useMemo(
    () => club?.courts.find((c) => c.id === courtId) || null,
    [club, courtId]
  );
  const selectedCamera = useMemo(() => {
    const cams = court?.cameras || [];
    if (!cams.length) return null;
    if (cameraAssignmentId) {
      return (
        cams.find((c) => c.assignmentId === cameraAssignmentId) || cams[0]
      );
    }
    return cams.find((c) => c.isPrimary) || cams[0] || null;
  }, [court, cameraAssignmentId]);

  const enterClub = (c: RivieraCamClub) => {
    syncRivieraCamHistory(
      {
        view: "courts",
        clubId: c.id,
        courtId: null,
        cameraId: null,
        date: null,
        minutes: null,
      },
      "push"
    );
    runViewTransition(() => {
      setClubId(c.id);
      setCourtId(null);
      setCameraAssignmentId(null);
      setView("courts");
    });
  };

  const changeClub = () => {
    const restoreClubId = clubId;
    syncRivieraCamHistory(
      {
        view: "clubs",
        clubId: null,
        courtId: null,
        cameraId: null,
        date: null,
        minutes: null,
      },
      "push"
    );
    runViewTransition(() => {
      setView("clubs");
      setCourtId(null);
      setCameraAssignmentId(null);
    });
    window.setTimeout(() => {
      if (!restoreClubId) return;
      const el = clubCardRefs.current[restoreClubId];
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, prefersReducedMotion() ? 0 : 320);
  };

  const openCourt = (nextCourt: RivieraCamCourt) => {
    const cams = nextCourt.cameras || [];
    const primary = cams.find((c) => c.isPrimary) || cams[0] || null;
    const freshDate = civilDateInTimeZone(timeZone);
    const freshMin = RIVIERACAM_TIMELINE_START_MIN;
    const freshDuration: MatchDurationMin = 90;
    if (club) {
      syncRivieraCamHistory(
        {
          view: "find",
          clubId: club.id,
          courtId: nextCourt.id,
          cameraId: primary?.assignmentId || null,
          date: null,
          minutes: null,
          duration: null,
        },
        "push"
      );
    }
    scrollToTopSafe();
    runViewTransition(() => {
      setSelectedDate(freshDate);
      setSelectedMin(freshMin);
      setSelectedDurationMin(freshDuration);
      setCourtEntrySeq((n) => n + 1);
      setCourtId(nextCourt.id);
      setCameraAssignmentId(primary?.assignmentId || null);
      setView("find");
    });
  };

  const goBackToCourts = () => {
    const restoreId = courtId;
    if (club) {
      syncRivieraCamHistory(
        {
          view: "courts",
          clubId: club.id,
          courtId: null,
          cameraId: null,
          date: null,
          minutes: null,
        },
        "push"
      );
    }
    runViewTransition(() => {
      setView("courts");
    });
    window.setTimeout(() => {
      if (!restoreId) return;
      const el = courtCardRefs.current[restoreId];
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, prefersReducedMotion() ? 0 : 320);
  };

  const currentCourtView = (): "find" | "player" | "live" =>
    viewRef.current === "player" || viewRef.current === "live"
      ? viewRef.current
      : "find";

  const selectFindDate = (nextDate: string) => {
    const clamped = clampPlayerSelectableDate(
      nextDate,
      civilDateInTimeZone(timeZone)
    );
    setSelectedDate(clamped);
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: currentCourtView(),
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: clamped,
          minutes: clampTimelineMin(selectedMin),
          duration: selectedDurationMin,
        },
        "replace"
      );
    }
  };

  const selectFindMinutes = (nextMinutes: number) => {
    const clamped = clampTimelineMin(nextMinutes);
    setSelectedMin(clamped);
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: currentCourtView(),
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: selectedDate,
          minutes: clamped,
          duration: selectedDurationMin,
        },
        "replace"
      );
    }
  };

  const selectDuration = (nextDuration: MatchDurationMin) => {
    setSelectedDurationMin(nextDuration);
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: currentCourtView(),
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: selectedDate,
          minutes: clampTimelineMin(selectedMin),
          duration: nextDuration,
        },
        "replace"
      );
    }
  };

  const selectAngle = (assignmentId: string) => {
    setCameraAssignmentId(assignmentId);
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: currentCourtView(),
          clubId: club.id,
          courtId: court.id,
          cameraId: assignmentId,
          date: selectedDate,
          minutes: clampTimelineMin(selectedMin),
          duration: selectedDurationMin,
        },
        "replace"
      );
    }
  };

  const confirmReplay = (opts: {
    date: string;
    minutes: number;
    durationMin: MatchDurationMin;
  }) => {
    const clamped = clampTimelineMin(opts.minutes);
    setSelectedDate(opts.date);
    setSelectedMin(clamped);
    setSelectedDurationMin(opts.durationMin);
    setView("player");
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: "player",
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: opts.date,
          minutes: clamped,
          duration: opts.durationMin,
        },
        "push"
      );
    }
  };

  const returnToSchedule = () => {
    setView("find");
    scrollToTopSafe();
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: "find",
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: selectedDate,
          minutes: clampTimelineMin(selectedMin),
          duration: selectedDurationMin,
        },
        "replace"
      );
    }
  };

  const confirmLive = () => {
    setView("live");
    if (club && court) {
      syncRivieraCamHistory(
        {
          view: "live",
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: null,
          minutes: null,
          duration: null,
        },
        "push"
      );
    }
  };

  const courtCount = club?.courts.length ?? 0;
  const vtClubMedia = clubId ? `rcam-club-media-${clubId}` : undefined;
  const vtClubName = clubId ? `rcam-club-name-${clubId}` : undefined;
  const courtHasCameras = (court?.cameras?.length || 0) > 0;
  const inCourtStudio =
    (view === "live" || view === "find" || view === "player") &&
    Boolean(club) &&
    Boolean(court);
  const inReplayWatchHeader =
    inCourtStudio &&
    courtHasCameras &&
    studioHeaderMeta?.mode !== "live" &&
    (studioHeaderMeta?.session === "watch" || view === "player");

  const globalStatus: {
    label: string;
    tone: "ready" | "warn" | "idle";
  } = (() => {
    if (catalogUi.phase === "loading") {
      return { label: "Conectando…", tone: "idle" };
    }
    if (catalogUi.phase === "error") {
      return { label: "Sin conexión", tone: "warn" };
    }
    if (inCourtStudio && studioHeaderMeta) {
      return {
        label: studioHeaderMeta.statusLabel,
        tone: studioHeaderMeta.statusTone,
      };
    }
    if (inCourtStudio && !courtHasCameras) {
      return { label: "Próximamente", tone: "idle" };
    }
    return { label: "Sistema en línea", tone: "ready" };
  })();

  const resolvedName = (
    playerPass?.fullName?.trim() ||
    playerName.trim() ||
    "Jugador"
  ).replace(/^@+/, "");
  const resolvedShortName = formatMemberShortName(resolvedName);
  const resolvedPhoto =
    !passImgFailed && playerPass?.photoUrl ? playerPass.photoUrl : null;
  const formattedCategory =
    formatPublicCategoriaLabel(playerPass?.category) ||
    playerPass?.category?.replace(/_/g, " ") ||
    null;
  const memberMetaText =
    [formattedCategory, playerPass?.clubName]
      .filter(Boolean)
      .join(" · ") || "Miembro Riviera Open";

  const handleHeaderBrandClick = () => {
    if (view !== "clubs") {
      changeClub();
    }
  };

  const renderBreadcrumbNav = () => {
    if (catalogUi.phase !== "ready" || view === "clubs") return null;
    if (view === "courts" && club) {
      return (
        <nav
          className="rcam-top__crumbs rcam-breadcrumb"
          aria-label="Navegación"
        >
          <button
            type="button"
            className="rcam-crumb-btn"
            onClick={changeClub}
          >
            ← Clubes
          </button>
          <span className="rcam-crumb-sep" aria-hidden="true">
            <TablerIcon name="chevron-right" size={13} />
          </span>
          <span className="rcam-crumb-current">{club.name}</span>
        </nav>
      );
    }
    if (inCourtStudio && club && court) {
      return (
        <nav
          className="rcam-top__crumbs rcam-breadcrumb"
          aria-label="Navegación"
        >
          {inReplayWatchHeader ? (
            <>
              <button
                type="button"
                className="rcam-crumb-btn rcam-crumb-btn--back"
                onClick={() => {
                  if (studioBackHandlerRef.current) {
                    studioBackHandlerRef.current();
                  } else {
                    returnToSchedule();
                  }
                }}
              >
                ← Cambiar horario
              </button>
              <span className="rcam-crumb-sep" aria-hidden="true">
                <TablerIcon name="chevron-right" size={13} />
              </span>
            </>
          ) : (
            <>
              <button
                type="button"
                className="rcam-crumb-btn"
                onClick={changeClub}
              >
                Clubes
              </button>
              <span className="rcam-crumb-sep" aria-hidden="true">
                <TablerIcon name="chevron-right" size={13} />
              </span>
            </>
          )}
          <button
            type="button"
            className="rcam-crumb-btn"
            onClick={goBackToCourts}
          >
            {club.name}
          </button>
          <span className="rcam-crumb-sep" aria-hidden="true">
            <TablerIcon name="chevron-right" size={13} />
          </span>
          <strong className="rcam-crumb-current">{court.name}</strong>
          {studioHeaderMeta?.mode !== "live" && studioHeaderMeta?.slotRange ? (
            <span className="rcam-breadcrumb__slot rcam-tabular">
              {studioHeaderMeta.slotRange}
            </span>
          ) : null}
        </nav>
      );
    }
    return null;
  };

  const renderMobileSubbar = () => {
    if (catalogUi.phase !== "ready" || view === "clubs") return null;
    if (view === "courts" && club) {
      return (
        <nav className="rcam-mobile-subbar" aria-label="Navegación móvil">
          <button
            type="button"
            className="rcam-mobile-subbar__back"
            aria-label="Regresar a clubes"
            onClick={changeClub}
          >
            ← Clubes
          </button>
          <p className="rcam-mobile-subbar__context rcam-tabular">{club.name}</p>
        </nav>
      );
    }
    if (inCourtStudio && club && court) {
      const slotSuffix =
        studioHeaderMeta?.mode !== "live" && studioHeaderMeta?.slotRange
          ? ` · ${studioHeaderMeta.slotRange}`
          : "";
      return (
        <nav className="rcam-mobile-subbar" aria-label="Navegación móvil">
          {inReplayWatchHeader ? (
            <button
              type="button"
              className="rcam-mobile-subbar__back"
              aria-label="Regresar a horarios"
              onClick={() => {
                if (studioBackHandlerRef.current) {
                  studioBackHandlerRef.current();
                } else {
                  returnToSchedule();
                }
              }}
            >
              ← Horarios
            </button>
          ) : (
            <button
              type="button"
              className="rcam-mobile-subbar__back"
              aria-label="Regresar a canchas"
              onClick={goBackToCourts}
            >
              ← Canchas
            </button>
          )}
          <p className="rcam-mobile-subbar__context rcam-tabular">
            {inReplayWatchHeader
              ? `${court.name}${slotSuffix}`
              : `${club.name} · ${court.name}${slotSuffix}`}
          </p>
        </nav>
      );
    }
    return null;
  };

  return (
    <div className="rcam rcam--app">
      {view === "clubs" || view === "courts" || catalogUi.phase !== "ready" ? (
        <RivieraCamPadelBackdrop />
      ) : null}
      <header className="rcam-top rcam-top--sticky">
        <div className="rcam-top__bar">
          <button
            type="button"
            className={`rcam-top__brand${view === "clubs" ? " is-home" : ""}`}
            onClick={handleHeaderBrandClick}
            disabled={view === "clubs"}
            aria-label={view === "clubs" ? "Riviera Cam" : "Ir a clubes"}
          >
            <span className="rcam-top__crest" aria-hidden="true">
              <img
                className="rcam-top__logo"
                src="/logo-riviera.png"
                alt=""
                width={28}
                height={28}
              />
            </span>
            <span className="rcam-top__brand-text">
              <span className="rcam-top__product">Riviera Cam</span>
              <span className="rcam-top__badge">
                <span className="rcam-top__badge-brand">Riviera Open</span>
                <span className="rcam-top__badge-sep" aria-hidden="true">
                  ·
                </span>
                <span>Replay Studio</span>
              </span>
            </span>
          </button>

          {renderBreadcrumbNav()}

          <div className="rcam-top__right">
            <span
              className={`rcam-top__status rcam-top__status--${globalStatus.tone}`}
              role="status"
              aria-label={globalStatus.label}
              title={globalStatus.label}
            >
              <span className="rcam-top__status-dot" aria-hidden="true" />
              <span className="rcam-top__status-text">{globalStatus.label}</span>
            </span>

            <span className="rcam-top__divider" aria-hidden="true" />

            <div className="rcam-top__player" ref={menuRef}>
              <button
                type="button"
                className={`rcam-top__player-btn${menuOpen ? " is-open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <HeaderMemberAvatar
                  photoUrl={resolvedPhoto}
                  name={resolvedName}
                  className="rcam-top__avatar"
                  onError={() => setPassImgFailed(true)}
                />
                <span className="rcam-top__player-handle">
                  {resolvedShortName}
                </span>
                <TablerIcon
                  name="chevron-down"
                  size={13}
                  className="rcam-top__player-chevron"
                />
              </button>
              {menuOpen ? (
                <div className="rcam-top__menu" role="menu">
                  <div className="rcam-top__menu-head">
                    <HeaderMemberAvatar
                      photoUrl={resolvedPhoto}
                      name={resolvedName}
                      className="rcam-top__menu-avatar"
                      onError={() => setPassImgFailed(true)}
                    />
                    <div className="rcam-top__menu-meta">
                      {resolvedName.toLowerCase() !==
                      resolvedShortName.toLowerCase() ? (
                        <strong className="rcam-top__menu-name">
                          {resolvedName}
                        </strong>
                      ) : null}
                      {playerPass?.rivieraId ? (
                        <span
                          className={`rcam-tabular ${
                            resolvedName.toLowerCase() ===
                            resolvedShortName.toLowerCase()
                              ? "rcam-top__menu-name rcam-top__menu-name--id"
                              : "rcam-top__menu-id"
                          }`}
                        >
                          {playerPass.rivieraId}
                        </span>
                      ) : resolvedName.toLowerCase() ===
                        resolvedShortName.toLowerCase() ? (
                        <strong className="rcam-top__menu-name">
                          {resolvedName}
                        </strong>
                      ) : null}
                      <span className="rcam-top__menu-club">
                        {memberMetaText}
                      </span>
                    </div>
                  </div>
                  <div className="rcam-top__menu-sep" aria-hidden="true" />
                  {view !== "clubs" ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="rcam-top__menu-item"
                      onClick={() => {
                        setMenuOpen(false);
                        changeClub();
                      }}
                    >
                      <TablerIcon name="layout-grid" size={15} />
                      <span>Todas las sedes</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="rcam-top__menu-item rcam-top__menu-item--danger"
                    disabled={loggingOut}
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout();
                    }}
                  >
                    <TablerIcon name="logout" size={15} />
                    <span>{loggingOut ? "Cerrando…" : "Cerrar sesión"}</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {renderMobileSubbar()}

      <main className="rcam-main">
        {catalogUi.phase === "loading" ? (
          <p className="rcam__status" role="status">
            Cargando…
          </p>
        ) : null}

        {catalogUi.phase === "error" ? (
          <section className="rcam-empty" aria-live="polite">
            <h1 className="rcam-dir__title">
              {typeof window !== "undefined" &&
              hasRivieraCamNavParams(window.location.search)
                ? "Riviera Cam"
                : "Revive tus mejores jugadas."}
            </h1>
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
            <h1 className="rcam-dir__title">Revive tus mejores jugadas.</h1>
            <p className="rcam-empty__msg">
              Aún no hay clubes disponibles en Riviera Cam
            </p>
          </section>
        ) : null}

        {catalogUi.phase === "ready" && view === "clubs" ? (
          (() => {
            const metaText = memberMetaText;
            const clipsCount = playerPass?.clipsCount ?? 0;
            const matchesCount = playerPass?.matchesCount ?? 0;
            const activitySummary =
              matchesCount > 0
                ? `${matchesCount} partidos · ${clipsCount} clips`
                : `${clipsCount} clips HD`;
            const visibleCommunity = communityPlayers.slice(0, 5);
            const fallbackInitials = [
              initialsFromName(resolvedName),
              "RO",
              "CM",
              "OV",
            ];

            return (
              <section className="rcam-home-hero" aria-label="Directorio de clubes">
                <div className="rcam-home-hero__copy">
                  <span className="rcam-home-eyebrow">
                    <span className="rcam-home-eyebrow__dot" aria-hidden="true" />
                    <span>SISTEMA EXCLUSIVO · JUGADORES RIVIERA OPEN</span>
                  </span>
                  <h1 className="rcam-home-title">
                    Revive tus mejores jugadas.
                  </h1>
                  <p className="rcam-home-sub">
                    Acceso privado vinculado a tu Riviera ID. Entra a tu sede,
                    mira la cancha en vivo o descarga tus mejores puntos en HD en
                    segundos.
                  </p>
                  <div className="rcam-community-strip">
                    <div
                      className="rcam-community-strip__avatars"
                      aria-hidden="true"
                    >
                      {visibleCommunity.length > 0
                        ? visibleCommunity.map((member) => {
                            const broken = failedCommunityIds.includes(member.id);
                            return !broken ? (
                              <img
                                key={member.id}
                                src={member.photoUrl}
                                alt=""
                                loading="lazy"
                                className="rcam-community-strip__img"
                                onError={() =>
                                  setFailedCommunityIds((prev) =>
                                    prev.includes(member.id)
                                      ? prev
                                      : [...prev, member.id]
                                  )
                                }
                              />
                            ) : (
                              <span
                                key={member.id}
                                className="rcam-community-strip__fallback"
                              >
                                {initialsFromName(member.name)}
                              </span>
                            );
                          })
                        : fallbackInitials.map((ini, idx) => (
                            <span
                              key={`${ini}-${idx}`}
                              className="rcam-community-strip__fallback"
                            >
                              {ini}
                            </span>
                          ))}
                    </div>
                    <p className="rcam-community-strip__label">
                      Exclusivo para jugadores activos en Riviera Open
                    </p>
                  </div>
                </div>

                <aside
                  className="rcam-home-hero__pass"
                  aria-label="Riviera ID Pass"
                >
                  <div className="rcam-id-pass">
                    <div className="rcam-id-pass__portrait">
                      {resolvedPhoto ? (
                        <img
                          src={resolvedPhoto}
                          alt={resolvedName}
                          className="rcam-id-pass__img"
                          onError={() => setPassImgFailed(true)}
                        />
                      ) : (
                        <div className="rcam-id-pass__fallback" aria-hidden="true">
                          <div className="rcam-id-pass__silhouette" />
                          <span className="rcam-id-pass__initials">
                            {initialsFromName(resolvedName)}
                          </span>
                        </div>
                      )}
                      <div className="rcam-id-pass__scrim" aria-hidden="true" />
                      <div className="rcam-id-pass__top-pills">
                        <span className="rcam-id-pass__verified">
                          <span className="rcam-id-pass__dot" aria-hidden="true" />
                          <span>RIVIERA ID VERIFICADO</span>
                        </span>
                        {playerPass?.rivieraId ? (
                          <span className="rcam-id-pass__code rcam-tabular">
                            {playerPass.rivieraId}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="rcam-id-pass__body">
                      <div className="rcam-id-pass__verified--inline">
                        <span className="rcam-id-pass__verified">
                          <span className="rcam-id-pass__dot" aria-hidden="true" />
                          <span>RIVIERA ID VERIFICADO</span>
                        </span>
                        {playerPass?.rivieraId ? (
                          <span className="rcam-id-pass__mobile-code rcam-tabular">
                            {playerPass.rivieraId}
                          </span>
                        ) : null}
                      </div>
                      <div className="rcam-id-pass__identity">
                        <strong className="rcam-id-pass__name">
                          {resolvedName}
                        </strong>
                      </div>
                      <div className="rcam-id-pass__footer">
                        <span className="rcam-id-pass__meta">{metaText}</span>
                        <span className="rcam-id-pass__stat rcam-tabular">
                          {activitySummary}
                        </span>
                      </div>
                    </div>
                  </div>
                </aside>

                <div className="rcam-home-hero__venues">
                  <h2 className="rcam-venues-kicker">Elige tu sede</h2>
                  <div
                    className="rcam-club-grid"
                    data-count={String(Math.min(clubs.length, 3))}
                  >
                    {clubs.map((c) => {
                      const clubReady =
                        (c.cameraCount ?? 0) > 0 ||
                        (c.courts || []).some((ct) => (ct.cameras?.length || 0) > 0);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`rcam-venue-card${
                            clubReady ? " is-live" : " is-soon"
                          }`}
                          ref={(el) => {
                            clubCardRefs.current[c.id] = el;
                          }}
                          aria-label={`${c.name}. ${formatClubCourtCount(c)}`}
                          onClick={() => enterClub(c)}
                        >
                          <VenueCourtWatermark />
                          <div
                            className="rcam-venue-card__row"
                            style={
                              {
                                viewTransitionName: `rcam-club-media-${c.id}`,
                              } as React.CSSProperties
                            }
                          >
                            <RivieraCamClubLogoFrame
                              logoUrl={c.logoUrl}
                              clubName={c.name}
                              size="card"
                            />
                            <div className="rcam-venue-card__copy">
                              <span
                                className="rcam-venue-card__name"
                                style={
                                  {
                                    viewTransitionName: `rcam-club-name-${c.id}`,
                                  } as React.CSSProperties
                                }
                              >
                                {c.name}
                              </span>
                              <span
                                className={`rcam-venue-card__meta${
                                  clubReady ? " is-online" : " is-soon"
                                }`}
                              >
                                {clubReady ? (
                                  <>
                                    <span
                                      className="rcam-venue-card__dot"
                                      aria-hidden="true"
                                    />
                                    <span className="rcam-tabular">
                                      En línea · {formatClubCourtCount(c)} HD
                                    </span>
                                  </>
                                ) : (
                                  <span className="rcam-tabular">
                                    Próximamente · {formatClubCourtCount(c)}
                                  </span>
                                )}
                              </span>
                            </div>
                            {clubReady ? (
                              <span
                                className="rcam-venue-card__cta"
                                aria-hidden="true"
                              >
                                <span>Entrar</span>
                                <span className="rcam-venue-card__arrow">→</span>
                              </span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })()
        ) : null}

        {catalogUi.phase === "ready" && view === "courts" && club ? (
          <section className="rcam-courts" aria-label="Canchas del club">
            <div className="rcam-club-head">
              <div
                className="rcam-club-head__brand-slot"
                style={
                  {
                    viewTransitionName: vtClubMedia,
                  } as React.CSSProperties
                }
              >
                <RivieraCamClubLogoFrame
                  logoUrl={club.logoUrl}
                  clubName={club.name}
                  size="header"
                />
              </div>
                <div className="rcam-club-head__copy">
                  <div className="rcam-club-head__title-row">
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
                  </div>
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
                  const cameras = c.cameras || [];
                  const camCount = cameras.length;
                  const ready = camCount > 0;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`rcam-court-card${
                        ready ? "" : " rcam-court-card--soon"
                      }`}
                      ref={(el) => {
                        courtCardRefs.current[c.id] = el;
                      }}
                      aria-label={
                        ready
                          ? `${c.name}. Replay disponible`
                          : `${c.name}. Próximamente`
                      }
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
                        <span
                          className={`rcam-court-card__status ${
                            ready
                              ? "rcam-court-card__status--ready"
                              : "rcam-court-card__status--soon"
                          }`}
                        >
                          <span className="rcam-court-card__dot" aria-hidden="true" />
                          {ready ? "Disponible" : "Próximamente"}
                        </span>
                        <div className="rcam-court-card__veil" aria-hidden="true" />
                      </div>
                      <div className="rcam-court-card__foot">
                        <div className="rcam-court-card__copy">
                          <span className="rcam-court-card__name">{c.name}</span>
                          <span className="rcam-court-card__meta">
                            {ready ? "Replay disponible" : "Grabación en camino"}
                          </span>
                        </div>
                        {ready ? (
                          <span className="rcam-court-card__cta" aria-hidden="true">
                            Ver grabaciones
                            <span className="rcam-court-card__cta-arrow">→</span>
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}

        {(view === "live" || view === "find" || view === "player") &&
        club &&
        court &&
        !courtHasCameras ? (
          <section className="rcam-find" aria-label="Cancha">
            <button type="button" className="rcam-back" onClick={goBackToCourts}>
              ← Volver a canchas
            </button>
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
              </div>
            </div>
          </section>
        ) : null}

        {(view === "live" || view === "find" || view === "player") &&
        club &&
        court &&
        courtHasCameras ? (
          <RivieraCamCourtPlayer
            club={club}
            court={court}
            camera={selectedCamera}
            assignmentId={
              cameraAssignmentId || selectedCamera?.assignmentId || null
            }
            timeZone={timeZone}
            selectedDate={selectedDate}
            selectedMin={selectedMin}
            selectedDurationMin={selectedDurationMin}
            sessionView={
              view === "player" || view === "live" || view === "find"
                ? view
                : "find"
            }
            entryKey={courtEntrySeq}
            initialLive={view === "live"}
            hasGlobalHeader
            onStudioChromeChange={handleStudioChromeChange}
            onBack={goBackToCourts}
            onDateChange={selectFindDate}
            onMinutesChange={selectFindMinutes}
            onDurationChange={selectDuration}
            onAngleChange={selectAngle}
            onConfirmReplay={confirmReplay}
            onReturnToSchedule={returnToSchedule}
            onConfirmLive={confirmLive}
          />
        ) : null}
      </main>
    </div>
  );
};

export default RivieraCamExperience;
