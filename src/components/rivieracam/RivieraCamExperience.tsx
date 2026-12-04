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
import {
  createPlayerClip,
  fetchClipJob,
  loadCoverageDetail,
  loadLiveSession,
  loadRivieraCamCatalog,
  requestPlaybackAt,
  resolvePlayableVideoUrl,
  type LiveClipWindow,
} from "../../lib/rivieracam/catalog";
import { civilDateAndMinutesToUtcIso } from "../../lib/rivieracam/civilTime";
import { formatClubCourtCount } from "../../lib/rivieracam/playerCatalogNormalize";
import type {
  CoverageSegment,
  PlaybackPrepStatus,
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
import { RivieraCamClubLogoFrame } from "./RivieraCamClubLogoFrame";
import { RivieraCamLivePlayer } from "./RivieraCamLivePlayer";
import { RivieraCamPadelBackdrop } from "./RivieraCamPadelBackdrop";

type View = RivieraCamView;
type LiveUi =
  | { phase: "loading" }
  | {
      phase: "live";
      hlsUrl: string;
      latencyMs: number;
      maxClipSec: number;
      clipWindow: LiveClipWindow | null;
    }
  | { phase: "blocked"; message: string; maxClipSec: number };
type RecordMode = "idle" | "recording" | "preview" | "interval" | "creating";
type CatalogUi =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "empty"; associationGap: string | null }
  | { phase: "ready"; clubs: RivieraCamClub[] };

type Props = {
  playerName: string;
  onLogout: () => void;
  onSessionExpired?: () => void;
  loggingOut?: boolean;
};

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
  onSessionExpired,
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
  const [coverageStatus, setCoverageStatus] =
    useState<PlaybackPrepStatus>("pending");
  const [prepMessage, setPrepMessage] = useState<string | null>(null);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [liveUi, setLiveUi] = useState<LiveUi>({ phase: "loading" });
  const [liveReceiving, setLiveReceiving] = useState(false);
  const [signalCutDuringMark, setSignalCutDuringMark] = useState(false);
  const [recordMode, setRecordMode] = useState<RecordMode>("idle");
  const [markStartMediaSec, setMarkStartMediaSec] = useState<number | null>(
    null
  );
  /** currentTime del borde vivo (seekable.end) al anclar la marca */
  const [markEdgeMediaSec, setMarkEdgeMediaSec] = useState<number | null>(null);
  /** UTC del borde vivo del archivo HLS al anclar */
  const [markEdgeUtcMs, setMarkEdgeUtcMs] = useState<number | null>(null);
  const [markStartUtcMs, setMarkStartUtcMs] = useState<number | null>(null);
  const [markEndUtcMs, setMarkEndUtcMs] = useState<number | null>(null);
  const [markWallStart, setMarkWallStart] = useState<number | null>(null);
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [intervalStartSec, setIntervalStartSec] = useState(0);
  const [intervalEndSec, setIntervalEndSec] = useState(30);
  const [clipJobId, setClipJobId] = useState<string | null>(null);
  const [clipDownloadUrl, setClipDownloadUrl] = useState<string | null>(null);
  const [clipMsg, setClipMsg] = useState<string | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const mediaEpochUtcRef = useRef<number | null>(null);
  const catalogReqIdRef = useRef(0);
  const recordModeRef = useRef<RecordMode>("idle");
  const playUrlRef = useRef<string | null>(null);
  const viewRef = useRef<View>("clubs");
  const cameraIdRef = useRef<string | null>(null);

  recordModeRef.current = recordMode;
  playUrlRef.current = playUrl;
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
  const yesterday = shiftCivilDate(today, -1);
  const [selectedDate, setSelectedDate] = useState(yesterday);
  const [selectedMin, setSelectedMin] = useState(20 * 60 + 40);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const courtCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const clubCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const prepPollRef = useRef<number | null>(null);
  const prepAttemptsRef = useRef(0);

  const applyResolvedNav = useCallback(
    (
      resolved: RivieraCamNav,
      authorizedClubs: readonly RivieraCamClub[],
      opts?: { syncMode?: "replace" | "none" }
    ) => {
      const targetClub =
        authorizedClubs.find((c) => c.id === resolved.clubId) || null;
      const tz = targetClub?.timeZone || "America/Mexico_City";
      const defaultDate = shiftCivilDate(civilDateInTimeZone(tz), -1);
      const effectiveView: View =
        resolved.view === "player" && !playUrlRef.current
          ? "find"
          : resolved.view;
      const nextDate =
        effectiveView === "find" || effectiveView === "player"
          ? resolved.date || defaultDate
          : defaultDate;
      const nextMin =
        effectiveView === "find" || effectiveView === "player"
          ? resolved.minutes ?? 20 * 60 + 40
          : 20 * 60 + 40;

      const cameraChanged =
        cameraIdRef.current !== resolved.cameraId ||
        (viewRef.current !== "live" && effectiveView === "live");

      setClubId(resolved.clubId || "");
      setCourtId(resolved.courtId);
      setCameraAssignmentId(resolved.cameraId);
      setView(effectiveView);
      setSelectedDate(nextDate);
      setSelectedMin(nextMin);
      if (effectiveView !== "player") {
        setPlayUrl(null);
      }
      if (cameraChanged) {
        setLiveUi({ phase: "loading" });
        setLiveReceiving(false);
        setRecordMode("idle");
        setClipJobId(null);
        setClipDownloadUrl(null);
        setClipMsg(null);
      }

      if (opts?.syncMode === "replace") {
        const canonical: RivieraCamNav = {
          ...resolved,
          view: effectiveView,
          date:
            effectiveView === "find" || effectiveView === "player"
              ? nextDate
              : null,
          minutes:
            effectiveView === "find" || effectiveView === "player"
              ? nextMin
              : null,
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
    return () => {
      if (prepPollRef.current != null) {
        window.clearTimeout(prepPollRef.current);
        prepPollRef.current = null;
      }
    };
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
    if (!courtId || view === "clubs" || view === "courts" || view === "live") {
      if (view !== "live") {
        setCoverage([]);
        setCoverageStatus("pending");
      }
      return;
    }
    (async () => {
      const detail = await loadCoverageDetail(
        courtId,
        cameraAssignmentId,
        selectedDate
      );
      if (!cancelled) {
        setCoverage(detail.segments);
        setCoverageStatus(detail.status);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [courtId, cameraAssignmentId, view, selectedDate]);

  useEffect(() => {
    let cancelled = false;
    if (view !== "live" || !cameraAssignmentId) return;
    setLiveUi({ phase: "loading" });
    const applyLive = async (opts?: { soft?: boolean }) => {
      const live = await loadLiveSession(cameraAssignmentId);
      if (cancelled) return;
      if (live.status === "live") {
        if (!opts?.soft || mediaEpochUtcRef.current == null) {
          mediaEpochUtcRef.current = Date.now() - live.latencyMs;
        }
        setLiveUi((prev) => {
          const nextClip = live.clipWindow || null;
          if (
            opts?.soft &&
            prev.phase === "live" &&
            prev.hlsUrl === live.hlsUrl &&
            prev.maxClipSec === live.maxClipSec &&
            prev.clipWindow?.earliestUtc === nextClip?.earliestUtc &&
            prev.clipWindow?.latestUtc === nextClip?.latestUtc &&
            prev.clipWindow?.windowSec === nextClip?.windowSec &&
            prev.clipWindow?.gapCount === nextClip?.gapCount
          ) {
            return prev;
          }
          return {
            phase: "live",
            hlsUrl: live.hlsUrl,
            latencyMs: live.latencyMs,
            maxClipSec: live.maxClipSec,
            clipWindow: nextClip,
          };
        });
        return;
      }
      if (opts?.soft && recordModeRef.current !== "idle") {
        setSignalCutDuringMark(true);
        return;
      }
      setLiveReceiving(false);
      setLiveUi({
        phase: "blocked",
        message:
          live.message ||
          (opts?.soft
            ? "Reconectando…"
            : "Cámara temporalmente fuera de línea"),
        maxClipSec: live.maxClipSec,
      });
    };
    void applyLive();
    const pollId = window.setInterval(() => {
      void applyLive({ soft: true });
    }, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [view, cameraAssignmentId]);

  useEffect(() => {
    if (recordMode !== "recording" || markWallStart == null) return;
    const id = window.setInterval(() => {
      setRecordElapsed(Math.floor((Date.now() - markWallStart) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [recordMode, markWallStart]);

  useEffect(() => {
    if (!cameraAssignmentId) return;
    const key = `rcam-clip-job:${cameraAssignmentId}`;
    try {
      const saved = window.sessionStorage.getItem(key);
      if (saved) {
        setClipJobId(saved);
        setRecordMode("creating");
        setClipMsg("Reanudando preparación del clip…");
      }
    } catch {
      /* ignore */
    }
  }, [cameraAssignmentId]);

  useEffect(() => {
    if (!cameraAssignmentId) return;
    const key = `rcam-clip-job:${cameraAssignmentId}`;
    try {
      if (clipJobId) window.sessionStorage.setItem(key, clipJobId);
      else window.sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }, [clipJobId, cameraAssignmentId]);

  useEffect(() => {
    if (!clipJobId || recordMode !== "creating") return;
    let cancelled = false;
    const poll = async () => {
      const st = await fetchClipJob(clipJobId);
      if (cancelled) return;
      if (st.status === "ready" && st.downloadUrl) {
        setClipDownloadUrl(st.downloadUrl);
        setRecordMode("preview");
        setClipMsg("Clip listo");
        try {
          if (cameraAssignmentId) {
            window.sessionStorage.removeItem(`rcam-clip-job:${cameraAssignmentId}`);
          }
        } catch {
          /* ignore */
        }
        return;
      }
      if (st.status === "failed" || st.status === "error") {
        setClipMsg(st.message || "No se pudo preparar el clip");
        setRecordMode("preview");
        return;
      }
      window.setTimeout(() => {
        void poll();
      }, 3000);
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [clipJobId, recordMode, cameraAssignmentId]);

  const enterClub = (next: RivieraCamClub) => {
    const nextDate = shiftCivilDate(civilDateInTimeZone(next.timeZone), -1);
    syncRivieraCamHistory(
      {
        view: "courts",
        clubId: next.id,
        courtId: null,
        cameraId: null,
        date: null,
        minutes: null,
      },
      "push"
    );
    runViewTransition(() => {
      setClubId(next.id);
      setCourtId(null);
      setCameraAssignmentId(null);
      setPlayUrl(null);
      setView("courts");
      setSelectedDate(nextDate);
      setSelectedMin(20 * 60 + 40);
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
    const goLive = Boolean(primary?.offersLive && primary.assignmentId);
    const nextView: View = goLive ? "live" : "find";
    if (club) {
      syncRivieraCamHistory(
        {
          view: nextView,
          clubId: club.id,
          courtId: court.id,
          cameraId: primary?.assignmentId || null,
          date: nextView === "find" ? selectedDate : null,
          minutes: nextView === "find" ? clampTimelineMin(selectedMin) : null,
        },
        "push"
      );
    }
    runViewTransition(() => {
      setCourtId(court.id);
      setCameraAssignmentId(primary?.assignmentId || null);
      setPlayUrl(null);
      setLiveUi({ phase: "loading" });
      setLiveReceiving(false);
      setRecordMode("idle");
      setClipJobId(null);
      setClipDownloadUrl(null);
      setClipMsg(null);
      setView(nextView);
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

  const openRecordingsView = () => {
    const activeCamId =
      cameraAssignmentId ||
      club?.courts
        .find((c) => c.id === courtId)
        ?.cameras?.find((x) => x.isPrimary)?.assignmentId ||
      null;
    if (club && courtId) {
      syncRivieraCamHistory(
        {
          view: "find",
          clubId: club.id,
          courtId,
          cameraId: activeCamId,
          date: selectedDate,
          minutes: clampTimelineMin(selectedMin),
        },
        "push"
      );
    }
    runViewTransition(() => {
      setView("find");
    });
  };

  const goBackToFind = () => {
    openRecordingsView();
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

  const selectFindDate = (nextDate: string) => {
    setSelectedDate(nextDate);
    if (club && court && (view === "find" || view === "player")) {
      syncRivieraCamHistory(
        {
          view,
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: nextDate,
          minutes: clampTimelineMin(selectedMin),
        },
        "replace"
      );
    }
  };

  const selectFindMinutes = (nextMinutes: number) => {
    const clamped = clampTimelineMin(nextMinutes);
    setSelectedMin(clamped);
    if (club && court && (view === "find" || view === "player")) {
      syncRivieraCamHistory(
        {
          view,
          clubId: club.id,
          courtId: court.id,
          cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
          date: selectedDate,
          minutes: clamped,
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
          view,
          clubId: club.id,
          courtId: court.id,
          cameraId: assignmentId,
          date: view === "find" || view === "player" ? selectedDate : null,
          minutes:
            view === "find" || view === "player"
              ? clampTimelineMin(selectedMin)
              : null,
        },
        "replace"
      );
    }
  };

  const onTimeInput = (value: string) => {
    const mins = labelToMinutes(value);
    if (mins == null) return;
    selectFindMinutes(mins);
  };

  const mediaNowSec = () => liveVideoRef.current?.currentTime ?? 0;

  const liveEdgeMediaSec = () => {
    const v = liveVideoRef.current;
    if (!v || !v.seekable || v.seekable.length === 0) {
      return mediaNowSec();
    }
    try {
      return v.seekable.end(v.seekable.length - 1);
    } catch {
      return mediaNowSec();
    }
  };

  const segmentUtcAtMedia = (
    mediaSec: number,
    edgeMedia: number,
    edgeUtc: number
  ) => edgeUtc - (edgeMedia - mediaSec) * 1000;

  const formatClipClock = (iso: string | null | undefined) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleTimeString("es-MX", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return "—";
    }
  };

  const resolveMarkUtcRange = (startMedia: number, endMedia: number) => {
    // Prefer UTC capturados al marcar; si el usuario movió sliders, desplaza proporcional.
    if (
      markStartUtcMs != null &&
      markEndUtcMs != null &&
      markStartMediaSec != null
    ) {
      const baseStart = markStartMediaSec;
      const baseEnd =
        markStartMediaSec + (markEndUtcMs - markStartUtcMs) / 1000;
      const startUtc =
        markStartUtcMs + (startMedia - baseStart) * 1000;
      const endUtc = markEndUtcMs + (endMedia - baseEnd) * 1000;
      return {
        startUtcMs: startUtc,
        endUtcMs: Math.max(startUtc + 2000, endUtc),
      };
    }
    const edgeMedia = markEdgeMediaSec ?? liveEdgeMediaSec();
    const edgeUtc =
      markEdgeUtcMs ??
      (liveUi.phase === "live" && liveUi.clipWindow?.latestUtc
        ? Date.parse(liveUi.clipWindow.latestUtc)
        : Date.now() - 7000);
    return {
      startUtcMs: segmentUtcAtMedia(startMedia, edgeMedia, edgeUtc),
      endUtcMs: segmentUtcAtMedia(endMedia, edgeMedia, edgeUtc),
    };
  };

  const startRecordingPlay = () => {
    if (liveUi.phase !== "live") return;
    const t = mediaNowSec();
    const edgeMedia = liveEdgeMediaSec();
    const edgeUtc = liveUi.clipWindow?.latestUtc
      ? Date.parse(liveUi.clipWindow.latestUtc)
      : Date.now() - liveUi.latencyMs;
    setMarkEdgeMediaSec(edgeMedia);
    setMarkEdgeUtcMs(edgeUtc);
    setMarkStartMediaSec(t);
    setMarkStartUtcMs(segmentUtcAtMedia(t, edgeMedia, edgeUtc));
    setMarkEndUtcMs(null);
    setMarkWallStart(Date.now());
    setSignalCutDuringMark(false);
    setRecordElapsed(0);
    setRecordMode("recording");
    setClipDownloadUrl(null);
    setClipMsg(null);
  };

  const stopRecordingPlay = () => {
    if (liveUi.phase !== "live" || markStartMediaSec == null) return;
    const end = mediaNowSec();
    const maxSec = liveUi.maxClipSec;
    const start = Math.max(0, Math.min(markStartMediaSec, end));
    let endClamped = Math.max(start + 2, end);
    if (endClamped - start > maxSec) endClamped = start + maxSec;
    const edgeMedia = liveEdgeMediaSec();
    const edgeUtc = liveUi.clipWindow?.latestUtc
      ? Date.parse(liveUi.clipWindow.latestUtc)
      : Date.now() - liveUi.latencyMs;
    setMarkEdgeMediaSec(edgeMedia);
    setMarkEdgeUtcMs(edgeUtc);
    const endUtc = segmentUtcAtMedia(endClamped, edgeMedia, edgeUtc);
    const startUtc =
      markStartUtcMs != null
        ? markStartUtcMs
        : endUtc - (endClamped - start) * 1000;
    setMarkStartUtcMs(startUtc);
    setMarkEndUtcMs(endUtc);
    setMarkStartMediaSec(start);
    setIntervalStartSec(start);
    setIntervalEndSec(endClamped);
    setRecordMode("preview");
  };

  const openIntervalPicker = () => {
    if (liveUi.phase !== "live") return;
    const now = mediaNowSec();
    const maxSec = liveUi.maxClipSec;
    const start = Math.max(0, now - Math.min(35, maxSec));
    const edgeMedia = liveEdgeMediaSec();
    const edgeUtc = liveUi.clipWindow?.latestUtc
      ? Date.parse(liveUi.clipWindow.latestUtc)
      : Date.now() - liveUi.latencyMs;
    setMarkEdgeMediaSec(edgeMedia);
    setMarkEdgeUtcMs(edgeUtc);
    setMarkStartMediaSec(start);
    setMarkStartUtcMs(segmentUtcAtMedia(start, edgeMedia, edgeUtc));
    setMarkEndUtcMs(segmentUtcAtMedia(now, edgeMedia, edgeUtc));
    setMarkWallStart(Date.now());
    setSignalCutDuringMark(false);
    setIntervalStartSec(start);
    setIntervalEndSec(now);
    setRecordMode("interval");
  };

  const createClipFromMarks = async () => {
    if (!cameraAssignmentId || liveUi.phase !== "live") return;
    const start = intervalStartSec;
    const end = intervalEndSec;
    if (end <= start) {
      setClipMsg("El fin debe ser después del inicio");
      return;
    }
    if (end - start > liveUi.maxClipSec) {
      setClipMsg(`Máximo ${liveUi.maxClipSec} s por clip`);
      return;
    }
    const { startUtcMs, endUtcMs } = resolveMarkUtcRange(start, end);
    const earliest = liveUi.clipWindow?.earliestUtc
      ? Date.parse(liveUi.clipWindow.earliestUtc)
      : null;
    if (earliest != null && startUtcMs < earliest - 1000) {
      setClipMsg(
        `Solo puedes recortar desde ${formatClipClock(
          liveUi.clipWindow?.earliestUtc
        )} (ventana del directo)`
      );
      return;
    }
    if (signalCutDuringMark) {
      const ok = window.confirm(
        "Hubo un corte de señal en el intervalo. El clip puede verse incompleto. ¿Continuar?"
      );
      if (!ok) return;
    } else if ((liveUi.clipWindow?.gapCount || 0) > 0) {
      const ok = window.confirm(
        "El directo reporta cortes recientes en la señal. ¿Continuar con la descarga?"
      );
      if (!ok) return;
    }
    setRecordMode("creating");
    setClipMsg("Preparando video");
    const res = await createPlayerClip({
      assignmentId: cameraAssignmentId,
      startAt: new Date(startUtcMs).toISOString(),
      endAt: new Date(Math.max(startUtcMs + 2000, endUtcMs)).toISOString(),
      origin: "live_mark",
    });
    if (res.jobId) setClipJobId(res.jobId);
    if (res.status === "ready" && res.downloadUrl) {
      setClipDownloadUrl(res.downloadUrl);
      setRecordMode("preview");
      setClipMsg("Clip listo");
      return;
    }
    if (res.status === "failed" || res.status === "error") {
      setClipMsg(res.message || "No se pudo crear el clip");
      setRecordMode("preview");
    }
  };

  const backToLiveEdge = () => {
    const v = liveVideoRef.current;
    if (v && Number.isFinite(v.duration) && v.duration > 0) {
      try {
        v.currentTime = Math.max(0, v.duration - 0.3);
      } catch {
        /* ignore */
      }
    }
    void v?.play();
    setRecordMode("idle");
    setClipMsg(null);
  };

  const openRecording = async () => {
    if (!cameraAssignmentId) return;
    setPrepMessage("Buscando grabación");
    const atIso = civilDateAndMinutesToUtcIso(
      selectedDate,
      clampTimelineMin(selectedMin),
      timeZone
    );
    const result = await requestPlaybackAt(cameraAssignmentId, atIso);
    if (result.status === "ready") {
      prepAttemptsRef.current = 0;
      setPrepMessage(null);
      if (club && court) {
        syncRivieraCamHistory(
          {
            view: "player",
            clubId: club.id,
            courtId: court.id,
            cameraId: selectedCamera?.assignmentId || cameraAssignmentId,
            date: selectedDate,
            minutes: clampTimelineMin(selectedMin),
          },
          "push"
        );
      }
      runViewTransition(() => {
        setPlayUrl(result.playbackUrl);
        setView("player");
      });
      return;
    }
    setPrepMessage(result.message);
    setCoverageStatus(
      result.status === "error" ? "gap" : (result.status as PlaybackPrepStatus)
    );
    if (
      (result.status === "searching" || result.status === "preparing") &&
      prepAttemptsRef.current < 30
    ) {
      prepAttemptsRef.current += 1;
      if (prepPollRef.current != null) {
        window.clearTimeout(prepPollRef.current);
      }
      prepPollRef.current = window.setTimeout(() => {
        void openRecording();
      }, 4000);
    } else if (
      result.status === "searching" ||
      result.status === "preparing"
    ) {
      setPrepMessage("Preparación en curso — vuelve a intentar en un momento");
    }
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
      {view === "clubs" || view === "courts" || catalogUi.phase !== "ready" ? (
        <RivieraCamPadelBackdrop />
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
            Cargando…
          </p>
        ) : null}

        {catalogUi.phase === "error" ? (
          <section className="rcam-empty" aria-live="polite">
            <h1 className="rcam-dir__title">
              {typeof window !== "undefined" &&
              hasRivieraCamNavParams(window.location.search)
                ? "Riviera Cam"
                : "Elige tu club"}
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
                    <RivieraCamClubLogoFrame
                      logoUrl={c.logoUrl}
                      clubName={c.name}
                      size="card"
                    />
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
                  <button
                    type="button"
                    className="rcam-back rcam-back--inline"
                    onClick={changeClub}
                  >
                    Cambiar club
                  </button>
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
                    onClick={() => selectAngle(cam.assignmentId)}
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
                onClick={() => selectFindDate(today)}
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
                onClick={() => selectFindDate(yesterday)}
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
                onChange={(e) => selectFindDate(e.target.value)}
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
              {prepMessage ? (
                <p className="rcam-cta__msg" role="status">
                  {prepMessage}
                </p>
              ) : null}
              {coverageStatus === "connector_offline" ? (
                <p className="rcam-cta__msg" role="status">
                  Equipo del club desconectado
                </p>
              ) : null}
              {coverageStatus === "searching" ||
              coverageStatus === "preparing" ? (
                <p className="rcam-cta__msg" role="status">
                  {coverageStatus === "searching"
                    ? "Buscando grabación"
                    : "Preparando video"}
                </p>
              ) : null}
              {(playableUrl ||
                (cameraAssignmentId &&
                  selectedCamera?.offersDvr &&
                  coverageStatus !== "gap" &&
                  coverageStatus !== "connector_offline")) &&
              status.kind !== "gap" ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--primary"
                  onClick={() => void openRecording()}
                  disabled={
                    coverageStatus === "searching" ||
                    coverageStatus === "preparing"
                  }
                >
                  Ver grabación
                </button>
              ) : null}
              {status.kind === "gap" || coverageStatus === "gap" ? (
                <>
                  <p className="rcam-cta__msg" role="status">
                    Sin grabación en este horario
                  </p>
                  {status.kind === "gap" &&
                  status.nextRecordedStartMin != null ? (
                    <button
                      type="button"
                      className="rcam__btn rcam__btn--primary"
                      onClick={() =>
                        selectFindMinutes(status.nextRecordedStartMin as number)
                      }
                    >
                      Ir a las {minutesToLabel(status.nextRecordedStartMin)}
                    </button>
                  ) : null}
                </>
              ) : null}
              {!playableUrl &&
              !cameraAssignmentId &&
              status.kind !== "gap" &&
              coverageStatus !== "gap" ? (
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

        {view === "live" && club && court ? (
          <section className="rcam-player rcam-player--live" aria-label="Directo">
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
              {selectedCamera ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{selectedCamera.angleLabel || selectedCamera.name}</span>
                </>
              ) : null}
            </p>

            {liveUi.phase === "loading" ? (
              <p className="rcam-cta__msg" role="status">
                Conectando directo…
              </p>
            ) : null}

            {liveUi.phase === "blocked" ? (
              <div className="rcam-player__pending" role="status">
                <p className="rcam-player__pending-title">Directo no disponible</p>
                <p className="rcam-player__pending-copy">{liveUi.message}</p>
                <button
                  type="button"
                  className="rcam__btn rcam__btn--ghost"
                  onClick={openRecordingsView}
                >
                  Ver grabaciones
                </button>
              </div>
            ) : null}

            {liveUi.phase === "live" ? (
              <>
                <div className="rcam-player__stage rcam-player__stage--live">
                  <RivieraCamLivePlayer
                    ref={liveVideoRef}
                    hlsUrl={liveUi.hlsUrl}
                    onReceivingChange={setLiveReceiving}
                    onSignalCut={() => {
                      if (
                        recordMode === "recording" ||
                        recordMode === "interval" ||
                        recordMode === "preview"
                      ) {
                        setSignalCutDuringMark(true);
                      }
                    }}
                  />
                </div>

                <p className="rcam-status-line" role="status">
                  Puedes recortar desde{" "}
                  {formatClipClock(liveUi.clipWindow?.earliestUtc)} · ventana ~
                  {liveUi.clipWindow?.windowSec ?? "—"}s
                  {signalCutDuringMark
                    ? " · Corte de señal en este intervalo"
                    : ""}
                </p>

                <div className="rcam-live-actions">
                  {recordMode === "idle" ? (
                    <>
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--primary"
                        onClick={startRecordingPlay}
                        disabled={!liveReceiving}
                      >
                        Grabar jugada
                      </button>
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--ghost"
                        onClick={openIntervalPicker}
                      >
                        Elegir intervalo
                      </button>
                    </>
                  ) : null}

                  {recordMode === "recording" ? (
                    <>
                      <p className="rcam-cta__msg" role="status">
                        Grabando {String(Math.floor(recordElapsed / 60)).padStart(2, "0")}
                        :{String(recordElapsed % 60).padStart(2, "0")}
                        {" · "}máx. {liveUi.maxClipSec}s
                      </p>
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--primary"
                        onClick={stopRecordingPlay}
                      >
                        Terminar
                      </button>
                    </>
                  ) : null}

                  {(recordMode === "preview" ||
                    recordMode === "interval" ||
                    recordMode === "creating") &&
                  markStartMediaSec != null ? (
                    <div className="rcam-clip-panel">
                      <p className="rcam-status-line">
                        Intervalo: {intervalStartSec.toFixed(1)}s →{" "}
                        {intervalEndSec.toFixed(1)}s (
                        {(intervalEndSec - intervalStartSec).toFixed(0)} s)
                      </p>
                      {recordMode === "interval" || recordMode === "preview" ? (
                        <div className="rcam-clip-sliders">
                          <label>
                            Inicio
                            <input
                              type="range"
                              min={0}
                              max={Math.max(intervalEndSec - 2, 1)}
                              step={0.1}
                              value={intervalStartSec}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                setIntervalStartSec(v);
                                setMarkStartMediaSec(v);
                              }}
                            />
                          </label>
                          <label>
                            Fin
                            <input
                              type="range"
                              min={intervalStartSec + 2}
                              max={intervalStartSec + liveUi.maxClipSec}
                              step={0.1}
                              value={intervalEndSec}
                              onChange={(e) => {
                                setIntervalEndSec(Number(e.target.value));
                              }}
                            />
                          </label>
                        </div>
                      ) : null}
                      {clipMsg ? (
                        <p className="rcam-cta__msg" role="status">
                          {clipMsg}
                        </p>
                      ) : null}
                      <div className="rcam-live-actions">
                        {recordMode !== "creating" ? (
                          <button
                            type="button"
                            className="rcam__btn rcam__btn--primary"
                            onClick={() => void createClipFromMarks()}
                          >
                            Crear clip
                          </button>
                        ) : (
                          <p className="rcam-cta__msg">Preparando video…</p>
                        )}
                        {clipDownloadUrl ? (
                          <a
                            className="rcam__btn rcam__btn--primary"
                            href={clipDownloadUrl}
                            download="rivieracam-clip.mp4"
                          >
                            Descargar MP4
                          </a>
                        ) : null}
                        <button
                          type="button"
                          className="rcam__btn rcam__btn--ghost"
                          onClick={backToLiveEdge}
                        >
                          Volver al vivo
                        </button>
                      </div>
                    </div>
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
