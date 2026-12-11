import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createPlayerClip,
  fetchClipDownloadUrl,
  fetchClipJob,
  loadCoverageDetail,
  loadLiveSession,
  requestPlaybackAt,
  type LiveClipWindow,
} from "../../lib/rivieracam/catalog";
import {
  CLIP_POLL_MAX_TRANSIENT_ERRORS,
  CLIP_POLL_TIMEOUT_MS,
  HISTORICAL_PLAYBACK_RATES,
  MAX_CLIP_SEC,
  clampUiClipRange,
  clampUiMaxClipSec,
  clipProgressPercent,
  formatClipElapsedLabel,
  formatClipProgressMessage,
  isPermanentClipJobError,
  nextClipPollIntervalMs,
  validateUiClipMarks,
  type HistoricalPlaybackRate,
} from "../../lib/rivieracam/clipPolicy";
import { civilDateAndMinutesToUtcIso } from "../../lib/rivieracam/civilTime";
import type {
  CloudSlot,
  CoverageSegment,
  PlaybackPrepStatus,
  RivieraCamCamera,
  RivieraCamClub,
  RivieraCamCourt,
} from "../../lib/rivieracam/types";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "../../lib/rivieracam/types";
import {
  civilDateInTimeZone,
  clampPlayerSelectableDate,
  clampTimelineMin,
  formatLongCivilDate,
  isPlayerSelectableDate,
  minutesToLabel,
  shiftCivilDate,
  statusAtMinute,
} from "../../lib/rivieracam/coverageUtils";
import {
  MATCH_DAYPARTS,
  MATCH_DURATIONS,
  MATCH_QUARTER_MINUTES,
  buildMatchTimelineData,
  clampAuthorizedSlotStart,
  clampMediaSeekSeconds,
  daypartForMinute,
  findMostRecentRecordedDate,
  formatBroadcastClock,
  formatClipDurationLabel,
  formatClockHms,
  formatDecimalMinuteToHms,
  isForwardSeekBlockedAtEdge,
  buildCloudTurnSlots,
  longestFullCloudMatchDuration,
  pickFirstCloudStartInRange,
  pickLatestCloudStart,
  pickPreferredCloudOrRecordedStart,
  readMediaSeekableBounds,
  shareOrCopyClipUrl,
  summarizeMatchWindow,
  type MatchDaypartId,
  type MatchDurationMin,
} from "../../lib/rivieracam/studioUtils";
import { RivieraCamLivePlayer } from "./RivieraCamLivePlayer";
import { TablerIcon } from "../ui/TablerIcon";

type PlayMode = "live" | "history";

type SessionClipEntry = {
  id: string;
  rangeLabel: string;
  durationSec: number;
  fileName: string | null;
  status: "saved" | "preparing" | "ready" | "downloaded" | "error";
  startMs?: number;
  endMs?: number;
  startedAtMs?: number;
  readyInSec?: number;
  jobStatus?: string | null;
};

export type StudioChromeState = {
  session: "schedule" | "watch";
  slotRange: string;
  statusLabel: string;
  statusTone: "ready" | "warn" | "idle";
  onBackToSchedule: () => void;
};

type Props = {
  club: RivieraCamClub;
  court: RivieraCamCourt;
  camera: RivieraCamCamera | null;
  assignmentId: string | null;
  timeZone: string;
  selectedDate: string;
  selectedMin: number;
  selectedDurationMin?: MatchDurationMin;
  sessionView?: "find" | "player" | "live";
  entryKey?: number;
  initialLive?: boolean;
  hasGlobalHeader?: boolean;
  onStudioChromeChange?: (chrome: StudioChromeState | null) => void;
  onBack: () => void;
  onDateChange: (date: string) => void;
  onMinutesChange: (minutes: number) => void;
  onDurationChange?: (durationMin: MatchDurationMin) => void;
  onAngleChange?: (assignmentId: string) => void;
  onConfirmReplay?: (opts: {
    date: string;
    minutes: number;
    durationMin: MatchDurationMin;
  }) => void;
  onReturnToSchedule?: () => void;
  onConfirmLive?: () => void;
};

function utcMsToDecimalMinute(utcMs: number, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || "America/Mexico_City",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(new Date(utcMs));
    const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    const ss = Number(parts.find((p) => p.type === "second")?.value ?? 0);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      return clampTimelineMin((hh % 24) * 60 + mm + (Number.isFinite(ss) ? ss / 60 : 0));
    }
  } catch {
    /* fall through */
  }
  return RIVIERACAM_TIMELINE_START_MIN;
}

function utcMsToCivilMinute(utcMs: number, timeZone: string): number {
  return Math.floor(utcMsToDecimalMinute(utcMs, timeZone));
}

export function RivieraCamCourtPlayer({
  club,
  court,
  camera,
  assignmentId,
  timeZone,
  selectedDate,
  selectedMin,
  selectedDurationMin,
  sessionView,
  entryKey = 0,
  initialLive = false,
  hasGlobalHeader = false,
  onStudioChromeChange,
  onBack,
  onDateChange,
  onMinutesChange,
  onDurationChange,
  onAngleChange,
  onConfirmReplay,
  onReturnToSchedule,
  onConfirmLive,
}: Props) {
  const effectiveSessionView: "find" | "player" | "live" =
    sessionView || (initialLive ? "live" : "find");
  const stageRef = useRef<HTMLDivElement>(null);
  const histVideoRef = useRef<HTMLVideoElement>(null);
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const scrubGenRef = useRef(0);
  const prefetchGenRef = useRef(0);
  const prepPollRef = useRef<number | null>(null);
  const playbackAbortRef = useRef<AbortController | null>(null);
  /** Prefija el reloj al último bloque cloud del día sin cargar video. */
  const suggestedCloudDateRef = useRef<string | null>(null);
  /** Clave del replay ya iniciado en sesión para evitar recarga duplicada al sincronizar URL. */
  const confirmedWatchKeyRef = useRef<string | null>(null);

  /** schedule = selector de horario; watch = reproductor + clips. */
  const [replaySession, setReplaySession] = useState<"schedule" | "watch">(() =>
    effectiveSessionView === "player" || effectiveSessionView === "live"
      ? "watch"
      : "schedule"
  );
  const [mode, setMode] = useState<PlayMode>(() =>
    effectiveSessionView === "player" ? "history" : "live"
  );
  const [liveUi, setLiveUi] = useState<
    | { phase: "loading" }
    | {
        phase: "live";
        hlsUrl: string;
        webrtcUrl?: string | null;
        latencyMs: number;
        maxClipSec: number;
        clipWindow: LiveClipWindow | null;
      }
    | { phase: "blocked"; message: string; maxClipSec: number }
  >({ phase: "loading" });
  const [liveReceiving, setLiveReceiving] = useState(false);
  /** Live API/túnel caído → replay R2 (Hoy/Ayer) o schedule sin grabaciones. */
  const [liveOfflineFallback, setLiveOfflineFallback] = useState(false);
  const [liveOfflineBadgeKind, setLiveOfflineBadgeKind] = useState<
    "today" | "yesterday" | "none" | null
  >(null);
  const liveOfflineFallbackRef = useRef(false);
  const [coverage, setCoverage] = useState<CoverageSegment[]>([]);
  const [cloudSlots, setCloudSlots] = useState<CloudSlot[]>([]);
  const coverageRef = useRef<CoverageSegment[]>([]);
  coverageRef.current = coverage;
  const cloudSlotsRef = useRef<CloudSlot[]>([]);
  cloudSlotsRef.current = cloudSlots;
  const [coverageStatus, setCoverageStatus] =
    useState<PlaybackPrepStatus>("pending");
  const [coverageMessage, setCoverageMessage] = useState<string | null>(null);
  const [recordedDates, setRecordedDates] = useState<string[] | null>(null);
  const [coverageRetryKey, setCoverageRetryKey] = useState(0);
  const [gapNotice, setGapNotice] = useState<string | null>(null);
  const [histUrl, setHistUrl] = useState<string | null>(null);
  const [histVideoReady, setHistVideoReady] = useState(false);
  const [histVideoError, setHistVideoError] = useState<string | null>(null);
  const [histWindowStartMs, setHistWindowStartMs] = useState<number | null>(
    null
  );
  const [histWindowEndMs, setHistWindowEndMs] = useState<number | null>(null);
  const histWindowStartRef = useRef<number | null>(null);
  const histUrlRef = useRef<string | null>(null);
  const histWindowEndRef = useRef<number | null>(null);
  histWindowStartRef.current = histWindowStartMs;
  histUrlRef.current = histUrl;
  histWindowEndRef.current = histWindowEndMs;
  const pendingAutoPlayRateRef = useRef<HistoricalPlaybackRate | null>(null);
  const userSelectedTimeRef = useRef(false);
  const hasExplicitUrlHoraRef = useRef(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("hora")
  );
  const [internalDurationMin, setInternalDurationMin] =
    useState<MatchDurationMin>(selectedDurationMin ?? 90);
  const matchDurationMin = selectedDurationMin ?? internalDurationMin;
  const updateMatchDurationMin = useCallback(
    (next: MatchDurationMin) => {
      setInternalDurationMin(next);
      onDurationChange?.(next);
    },
    [onDurationChange]
  );
  const [activeMatchStartMin, setActiveMatchStartMin] = useState<number>(() =>
    clampAuthorizedSlotStart(selectedMin)
  );
  const [livePlayheadMin, setLivePlayheadMin] = useState<number>(() =>
    clampTimelineMin(selectedMin)
  );
  const [activeDaypart, setActiveDaypart] = useState<MatchDaypartId>(() =>
    daypartForMinute(selectedMin)
  );
  const [clipPresetSec, setClipPresetSec] = useState<15 | 25 | 45>(25);
  const [liveNowUtcMs, setLiveNowUtcMs] = useState<number>(() => Date.now());
  const [prepMessage, setPrepMessage] = useState<string | null>(null);
  const [prepCanRetry, setPrepCanRetry] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<HistoricalPlaybackRate>(1);
  const playbackRateRef = useRef<HistoricalPlaybackRate>(1);
  playbackRateRef.current = playbackRate;
  const [frameClock, setFrameClock] = useState("—");
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const mutedPrefRef = useRef(false);
  const [needsUnmuteGesture, setNeedsUnmuteGesture] = useState(false);
  const [audioTrackMissing, setAudioTrackMissing] = useState(false);
  const [expandedPlayback, setExpandedPlayback] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [loadedMediaMaxSec, setLoadedMediaMaxSec] = useState<number | null>(
    null
  );
  const [liveMediaBoundsSec, setLiveMediaBoundsSec] = useState<{
    minSec: number;
    maxSec: number;
  } | null>(null);
  const [videoCurrentTimeSec, setVideoCurrentTimeSec] = useState(0);
  const [doubleTapFeedback, setDoubleTapFeedback] = useState<{
    side: "left" | "right";
    label: string;
    key: number;
  } | null>(null);
  const lastStageTapRef = useRef<{ time: number; side: "left" | "right" } | null>(null);
  const pendingSwitchUtcRef = useRef<number | null>(null);
  const fallbackDateAppliedRef = useRef<string | null>(null);
  const userPickedDateRef = useRef(false);

  const timelineTrackRef = useRef<HTMLDivElement | null>(null);
  const draggingTimelineRef = useRef(false);
  const lastPointerCommitMsRef = useRef(0);
  const [hoverScrub, setHoverScrub] = useState<{
    ratio: number;
    decimalMin: number;
    locked?: boolean;
  } | null>(null);

  const [markStartUtcMs, setMarkStartUtcMs] = useState<number | null>(null);
  const [markEndUtcMs, setMarkEndUtcMs] = useState<number | null>(null);
  const [clipJobId, setClipJobId] = useState<string | null>(null);
  const [clipPhase, setClipPhase] = useState<
    "idle" | "preparing" | "ready" | "error"
  >("idle");
  const [clipStageMsg, setClipStageMsg] = useState<string | null>(null);
  const [clipJobStatus, setClipJobStatus] = useState<string | null>(null);
  const [clipStartedAtMs, setClipStartedAtMs] = useState<number | null>(null);
  const [clipElapsedSec, setClipElapsedSec] = useState(0);
  const [clipFileName, setClipFileName] = useState<string | null>(null);
  const [clipDownloading, setClipDownloading] = useState(false);
  const [clipSharing, setClipSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const pendingShareOnReadyRef = useRef(false);
  const clipFileNameRef = useRef<string | null>(null);
  const executeShareForJobRef = useRef<
    ((jobId: string) => Promise<void>) | null
  >(null);
  const downloadSignedClipJobRef = useRef<
    ((jobId: string, fileName?: string | null) => Promise<void>) | null
  >(null);
  const sessionClipsRef = useRef<SessionClipEntry[]>([]);
  const [clipValidationMsg, setClipValidationMsg] = useState<string | null>(
    null
  );
  const [sessionClips, setSessionClips] = useState<SessionClipEntry[]>([]);
  sessionClipsRef.current = sessionClips;
  /** Progreso 0–100 mientras carga el tramo warm desde R2. */
  const [prepProgress, setPrepProgress] = useState(0);

  const prevContextRef = useRef({
    selectedDate,
    mode,
    assignmentId,
  });

  const maxClipSec =
    liveUi.phase === "live" || liveUi.phase === "blocked"
      ? clampUiMaxClipSec(liveUi.maxClipSec)
      : MAX_CLIP_SEC;

  const clampedMin = clampTimelineMin(selectedMin);
  const selectedSlotStart = clampAuthorizedSlotStart(selectedMin);
  const today = civilDateInTimeZone(timeZone);
  const yesterday = shiftCivilDate(today, -1);
  const status = statusAtMinute(coverage, clampedMin);

  // Enlaces/estado guardado fuera de Hoy/Ayer → volver al selector en Hoy.
  useEffect(() => {
    if (isPlayerSelectableDate(selectedDate, today)) return;
    onDateChange(clampPlayerSelectableDate(selectedDate, today));
  }, [selectedDate, today, onDateChange]);

  const cloudSlotSet = useMemo(() => {
    const s = new Set<number>();
    for (const cs of cloudSlots) {
      s.add(clampAuthorizedSlotStart(cs.startMin));
    }
    return s;
  }, [cloudSlots]);

  const cloudHourSet = useMemo(() => {
    const s = new Set<number>();
    for (const cs of cloudSlots) {
      s.add(Math.floor(clampAuthorizedSlotStart(cs.startMin) / 60));
    }
    return s;
  }, [cloudSlots]);

  const matchSummary = useMemo(
    () =>
      summarizeMatchWindow({
        startMin: selectedSlotStart,
        durationMin: matchDurationMin,
        cloudSlots,
        coverage,
      }),
    [selectedSlotStart, matchDurationMin, cloudSlots, coverage]
  );

  const activeMatchEndMin = Math.min(
    RIVIERACAM_TIMELINE_END_MIN,
    Math.max(activeMatchStartMin + 15, activeMatchStartMin + matchDurationMin)
  );
  const histSlotStartMin =
    histWindowStartMs != null
      ? clampAuthorizedSlotStart(utcMsToCivilMinute(histWindowStartMs, timeZone))
      : null;
  const loadedSlotEnd = useMemo(() => {
    if (
      mode !== "history" ||
      histSlotStartMin == null ||
      loadedMediaMaxSec == null
    ) {
      return null;
    }
    return {
      slotStartMin: histSlotStartMin,
      actualEndMin: histSlotStartMin + loadedMediaMaxSec / 60,
    };
  }, [mode, histSlotStartMin, loadedMediaMaxSec]);
  const matchTimeline = useMemo(
    () =>
      buildMatchTimelineData({
        matchStartMin: activeMatchStartMin,
        matchEndMin: activeMatchEndMin,
        coverage,
        cloudSlots,
        loadedSlotEnd,
      }),
    [activeMatchStartMin, activeMatchEndMin, coverage, cloudSlots, loadedSlotEnd]
  );
  const matchTimelineSpan = Math.max(15, activeMatchEndMin - activeMatchStartMin);
  // Límite real en la nube / HLS confirmado dentro del partido (nunca reloj local ni fin nominal).
  const maxCloudMin = useMemo(() => {
    if (mode === "live" && liveUi.phase === "live" && liveUi.clipWindow?.latestUtc) {
      const latestMs = Date.parse(liveUi.clipWindow.latestUtc);
      if (Number.isFinite(latestMs)) {
        const latestMin = Math.min(
          activeMatchEndMin,
          Math.max(activeMatchStartMin, utcMsToDecimalMinute(latestMs, timeZone))
        );
        return Math.max(matchTimeline.maxCloudMin, latestMin);
      }
    }
    return matchTimeline.maxCloudMin;
  }, [
    mode,
    liveUi,
    activeMatchStartMin,
    activeMatchEndMin,
    timeZone,
    matchTimeline.maxCloudMin,
  ]);
  const maxCloudRatio = Math.min(
    1,
    Math.max(0, (maxCloudMin - activeMatchStartMin) / matchTimelineSpan)
  );
  const isSlotPlayableInInventory = useCallback(
    (
      slotStartMin: number,
      slotsList: CloudSlot[] = cloudSlotsRef.current,
      segsList: CoverageSegment[] = coverageRef.current
    ): boolean => {
      const snapped = Math.floor(slotStartMin / 15) * 15;
      if (
        slotsList.some(
          (cs) =>
            Boolean(cs.r2Key) && Math.floor(cs.startMin / 15) * 15 === snapped
        )
      ) {
        return true;
      }
      return segsList.some(
        (s) =>
          s.kind === "cloud" &&
          snapped >= s.startMin &&
          snapped < s.endMin
      );
    },
    []
  );
  const isInstantPlayableInMatch = useCallback(
    (decimalMin: number): boolean => {
      if (decimalMin > maxCloudMin) return false;
      return matchTimeline.segments.some(
        (s) =>
          s.kind === "cloud" &&
          decimalMin >= s.startMin &&
          decimalMin <= s.endMin
      );
    },
    [maxCloudMin, matchTimeline.segments]
  );

  const r2KeyForMinute = useCallback(
    (minute: number): string | null => {
      const snap = Math.floor(minute / 15) * 15;
      const hit = cloudSlots.find((s) => s.startMin === snap);
      return hit?.r2Key || null;
    },
    [cloudSlots]
  );

  const statusLineText = (() => {
    const slotCloud = cloudSlotSet.has(selectedSlotStart);
    if (coverageStatus === "searching" || status.kind === "pending") {
      return "Buscando grabaciones…";
    }
    if (coverageStatus === "error") {
      return coverageMessage || "Error al cargar el inventario";
    }
    if (coverageStatus === "connector_offline" && cloudSlots.length === 0) {
      return "Puente del club desconectado";
    }
    if (slotCloud || (status.kind === "recorded" && status.segment?.kind === "cloud")) {
      return "Disponible";
    }
    if (coverageStatus === "gap" || status.kind === "gap" || status.kind === "recorded") {
      if (recordedDates != null && !recordedDates.includes(selectedDate) && cloudSlots.length === 0) {
        return (
          coverageMessage || "Sin grabaciones disponibles para este día"
        );
      }
      return coverageMessage || "No disponible";
    }
    return "Buscando grabaciones…";
  })();

  const pendingSeekSecRef = useRef<number | null>(null);

  const currentUtcMs = useCallback((): number => {
    if (mode === "history" && histWindowStartMs != null) {
      const t = histVideoRef.current?.currentTime ?? 0;
      return histWindowStartMs + t * 1000;
    }
    // Mientras prepara el histórico, el HUD sigue la hora elegida (no Date.now).
    if (mode === "history" && replaySession === "watch") {
      const iso = civilDateAndMinutesToUtcIso(
        selectedDate,
        clampedMin,
        timeZone
      );
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return ms;
    }
    if (mode === "live" && liveUi.phase === "live") {
      const v = liveVideoRef.current;
      const edgeUtc = liveUi.clipWindow?.latestUtc
        ? Date.parse(liveUi.clipWindow.latestUtc)
        : Date.now() - liveUi.latencyMs;
      if (v && v.seekable && v.seekable.length > 0) {
        try {
          const edgeMedia = v.seekable.end(v.seekable.length - 1);
          return edgeUtc - (edgeMedia - v.currentTime) * 1000;
        } catch {
          /* fall through */
        }
      }
      return Date.now() - liveUi.latencyMs;
    }
    return Date.now();
  }, [
    mode,
    histWindowStartMs,
    liveUi,
    replaySession,
    selectedDate,
    clampedMin,
    timeZone,
  ]);

  // Live session: al entrar a la cancha (schedule) y en watch en vivo.
  const wantsLiveSession =
    Boolean(assignmentId) &&
    Boolean(camera?.offersLive) &&
    (mode === "live" ||
      replaySession === "watch" ||
      replaySession === "schedule");

  useEffect(() => {
    if (!wantsLiveSession || !assignmentId) {
      if (!camera?.offersLive) {
        setLiveUi({
          phase: "blocked",
          message: "Esta cámara no ofrece directo",
          maxClipSec: MAX_CLIP_SEC,
        });
      }
      return;
    }
    let cancelled = false;
    let retryTimer: number | null = null;
    let attempt = 0;

    const applyLive = (live: Awaited<ReturnType<typeof loadLiveSession>>) => {
      if (cancelled) return;
      if (live.status === "live") {
        attempt = 0;
        liveOfflineFallbackRef.current = false;
        setLiveOfflineFallback(false);
        setLiveOfflineBadgeKind(null);
        setLiveUi({
          phase: "live",
          hlsUrl: live.hlsUrl,
          webrtcUrl: live.webrtcUrl || null,
          latencyMs: live.latencyMs,
          maxClipSec: live.maxClipSec,
          clipWindow: live.clipWindow || null,
        });
        return;
      }
      // Conserva el frame si ya había señal; no apaga el video por un poll fallido.
      setLiveUi((prev) =>
        prev.phase === "live"
          ? prev
          : {
              phase: "blocked",
              message:
                live.message ||
                "Transmisión en vivo no disponible en este momento",
              maxClipSec: live.maxClipSec,
            }
      );
      if (attempt < 5) {
        attempt += 1;
        if (retryTimer != null) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          if (!cancelled) void refreshLive({ soft: true });
        }, Math.min(8000, 1200 * attempt));
      }
    };

    const refreshLive = async (opts?: { soft?: boolean }) => {
      if (!opts?.soft) {
        // Soft = reintento/poll: no desmonta el player si ya hay URL.
        setLiveUi((prev) => (prev.phase === "live" ? prev : { phase: "loading" }));
      }
      const live = await loadLiveSession(assignmentId);
      applyLive(live);
    };

    void refreshLive();
    const iv = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshLive({ soft: true });
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void refreshLive({ soft: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(iv);
      if (retryTimer != null) window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [wantsLiveSession, assignmentId, camera?.offersLive]);

  // Coverage for selected date — poll mientras searching; timeout terminal.
  useEffect(() => {
    if (!assignmentId || !camera?.offersDvr) {
      setCoverage([]);
      setCoverageStatus("pending");
      setCoverageMessage(null);
      return;
    }
    const ac = new AbortController();
    let cancelled = false;
    let pollTimer: number | null = null;
    const startedAt = Date.now();
    const TERMINAL_MS = 90_000;
    const POLL_MS = 2500;

    suggestedCloudDateRef.current = null;
    setCoverageStatus("searching");
    setCoverageMessage(null);
    setGapNotice(null);
    setCloudSlots([]);
    setCoverage([
      {
        startMin: RIVIERACAM_TIMELINE_START_MIN,
        endMin: RIVIERACAM_TIMELINE_END_MIN,
        kind: "pending",
      },
    ]);

    const tick = async () => {
      const detail = await loadCoverageDetail(
        court.id,
        assignmentId,
        selectedDate,
        { signal: ac.signal }
      );
      if (cancelled || ac.signal.aborted) return;

      setCoverage(detail.segments || []);
      setCloudSlots(Array.isArray(detail.cloudSlots) ? detail.cloudSlots : []);
      if (detail.recordedDates !== undefined) {
        setRecordedDates(detail.recordedDates);
      }

      if (detail.status === "searching" || detail.status === "pending") {
        if (Date.now() - startedAt >= TERMINAL_MS) {
          setCoverageStatus("error");
          setCoverageMessage(
            "No se pudo completar el inventario. Revisa la conexión e inténtalo de nuevo."
          );
          return;
        }
        setCoverageStatus("searching");
        setCoverageMessage(null);
        pollTimer = window.setTimeout(() => {
          void tick();
        }, POLL_MS);
        return;
      }

      if (detail.status === "error") {
        setCoverageStatus("error");
        setCoverageMessage(
          detail.message || "No se pudo cargar el inventario"
        );
        return;
      }

      setCoverageStatus(detail.status || "ready");
      setCoverageMessage(detail.message || null);
    };

    void tick();
    return () => {
      cancelled = true;
      ac.abort();
      if (pollTimer != null) window.clearTimeout(pollTimer);
    };
  }, [
    assignmentId,
    selectedDate,
    camera?.offersDvr,
    court.id,
    coverageRetryKey,
  ]);

  // Actualización reactiva en segundo plano mientras sigue en GRABACIÓN:
  // detecta nuevos chunks subidos a R2 sin reiniciar ni pausar la reproducción.
  useEffect(() => {
    if (
      replaySession !== "watch" ||
      mode !== "history" ||
      !assignmentId ||
      !camera?.offersDvr ||
      selectedDate !== today
    ) {
      return;
    }
    const LIVE_CLOUD_POLL_MS = 15_000;
    const ac = new AbortController();
    let cancelled = false;
    const buildSig = (
      segs: CoverageSegment[],
      slots: CloudSlot[]
    ): string => {
      const segKey = segs
        .map((s) => `${s.startMin}-${s.endMin}-${s.kind}`)
        .join("|");
      const slotKey = slots
        .map((s) => `${s.startMin}:${s.r2Key}:${s.size ?? 0}`)
        .join("|");
      return `${segKey}#${slotKey}`;
    };
    let lastSig = buildSig(coverageRef.current, cloudSlotsRef.current);

    const refresh = async () => {
      try {
        const detail = await loadCoverageDetail(
          court.id,
          assignmentId,
          selectedDate,
          { signal: ac.signal }
        );
        if (cancelled || ac.signal.aborted) return;
        const nextSegs = detail.segments || [];
        const nextSlots = Array.isArray(detail.cloudSlots)
          ? detail.cloudSlots
          : [];
        const sig = buildSig(nextSegs, nextSlots);
        if (sig !== lastSig) {
          lastSig = sig;
          setCoverage(nextSegs);
          setCloudSlots(nextSlots);
          if (detail.recordedDates !== undefined) {
            setRecordedDates(detail.recordedDates);
          }
          if (detail.status === "ready" || detail.status === "gap") {
            setCoverageStatus(detail.status);
          }
        }
      } catch {
        /* polling silencioso sin interrumpir reproducción */
      }
    };

    const iv = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh();
    }, LIVE_CLOUD_POLL_MS);

    return () => {
      cancelled = true;
      ac.abort();
      window.clearInterval(iv);
    };
  }, [replaySession, mode, assignmentId, camera?.offersDvr, selectedDate, today, court.id]);

  // Frame clock + match playhead ticker (estilo broadcast tabular)
  useEffect(() => {
    const tick = () => {
      const now = currentUtcMs();
      setLiveNowUtcMs(now);
      setFrameClock(formatBroadcastClock(now, timeZone));
      if (
        !draggingTimelineRef.current &&
        (histWindowStartRef.current != null || mode === "live")
      ) {
        setLivePlayheadMin(utcMsToDecimalMinute(now, timeZone));
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [currentUtcMs, timeZone, mode]);

  const prevCourtIdRef = useRef(court.id);
  const prevSelectedDateRef = useRef(selectedDate);
  const prevEntryKeyRef = useRef(entryKey);
  const prevSessionViewRef = useRef(effectiveSessionView);

  // Entrar de nuevo desde el listado o volver por Atrás / Cambiar horario descarta cargas pendientes.
  useEffect(() => {
    const entryChanged = prevEntryKeyRef.current !== entryKey;
    const viewChanged = prevSessionViewRef.current !== effectiveSessionView;
    prevEntryKeyRef.current = entryKey;
    prevSessionViewRef.current = effectiveSessionView;
    if (!entryChanged && !viewChanged) return;

    if (entryChanged || effectiveSessionView === "find") {
      scrubGenRef.current += 1;
      if (prepPollRef.current != null) {
        window.clearTimeout(prepPollRef.current);
        prepPollRef.current = null;
      }
      playbackAbortRef.current?.abort();
      playbackAbortRef.current = null;
      pendingSwitchUtcRef.current = null;
      angleResumeKeyRef.current = null;
      confirmedWatchKeyRef.current = null;
      if (entryChanged) {
        liveOfflineFallbackRef.current = false;
        setLiveOfflineFallback(false);
        setLiveOfflineBadgeKind(null);
        userPickedDateRef.current = false;
        userSelectedTimeRef.current = false;
        fallbackDateAppliedRef.current = null;
        suggestedCloudDateRef.current = null;
        hasExplicitUrlHoraRef.current =
          typeof window !== "undefined" &&
          new URLSearchParams(window.location.search).has("hora");
      }
      setReplaySession("schedule");
      setMode(
        effectiveSessionView === "player" ||
          (!entryChanged && liveOfflineFallbackRef.current)
          ? "history"
          : "live"
      );
      setHistUrl(null);
      setHistWindowStartMs(null);
      setHistWindowEndMs(null);
      setHistVideoReady(false);
      setHistVideoError(null);
      setPrepMessage(null);
      setPrepProgress(0);
      setPrepCanRetry(false);
      setPaused(false);
      try {
        window.scrollTo?.({ top: 0, behavior: "auto" });
      } catch {
        /* ignore */
      }
      return;
    }

    if (effectiveSessionView === "live") {
      setReplaySession("watch");
      setMode("live");
      setHistUrl(null);
      setPrepMessage(null);
    } else if (effectiveSessionView === "player") {
      setReplaySession("watch");
      setMode("history");
    } else if (effectiveSessionView === "find") {
      setReplaySession("schedule");
      setMode("live");
    }
  }, [entryKey, effectiveSessionView]);

  // Limpiar estado transitorio al cambiar de cancha (no en el montaje inicial ni al cambiar ángulo).
  useEffect(() => {
    if (prevCourtIdRef.current === court.id) return;
    prevCourtIdRef.current = court.id;
    userPickedDateRef.current = false;
    userSelectedTimeRef.current = false;
    fallbackDateAppliedRef.current = null;
    suggestedCloudDateRef.current = null;
    pendingSwitchUtcRef.current = null;
    confirmedWatchKeyRef.current = null;
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    setReplaySession("schedule");
    setMode("live");
    setHistUrl(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    setPrepCanRetry(false);
  }, [court.id]);

  // Cambio de fecha (picker o navegación) → volver al selector, sin video.
  useEffect(() => {
    if (prevSelectedDateRef.current === selectedDate) return;
    prevSelectedDateRef.current = selectedDate;
    suggestedCloudDateRef.current = null;
    confirmedWatchKeyRef.current = null;
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    setReplaySession("schedule");
    setMode("history");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    setPrepCanRetry(false);
  }, [selectedDate]);

  // Limpiar marcas y estado del clip al cambiar de fecha, modo (live/histórico) o cámara.
  useEffect(() => {
    const prev = prevContextRef.current;
    const changed =
      prev.selectedDate !== selectedDate ||
      prev.mode !== mode ||
      prev.assignmentId !== assignmentId;
    prevContextRef.current = { selectedDate, mode, assignmentId };
    if (!changed) return;
    setMarkStartUtcMs(null);
    setMarkEndUtcMs(null);
    setClipJobId(null);
    setClipPhase("idle");
    setClipStageMsg(null);
    clipFileNameRef.current = null;
    setClipFileName(null);
    setClipDownloading(false);
    setClipSharing(false);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
    setSessionClips([]);
    // Histórico arranca siempre en 1x al cambiar de fecha, modo o cámara.
    setPlaybackRate(1);
  }, [selectedDate, mode, assignmentId]);

  const executeShareForJob = useCallback(
    async (jobId: string) => {
      setClipSharing(true);
      try {
        const signed = await fetchClipDownloadUrl(jobId);
        if (signed.status === "ready" && signed.downloadUrl) {
          const outcome = await shareOrCopyClipUrl({
            url: signed.downloadUrl,
            title: `${club.name} · ${court.name}`,
            text: `Mira esta jugada en ${club.name} (${court.name})`,
          });
          if (outcome === "shared") {
            setShareFeedback("Jugada compartida");
          } else if (outcome === "copied") {
            setShareFeedback("Enlace del clip copiado");
          } else if (outcome === "unavailable") {
            setShareFeedback("Descarga el MP4 para compartirlo");
          }
          window.setTimeout(() => setShareFeedback(null), 3500);
          return;
        }
        setShareFeedback(signed.message || "No se pudo generar enlace para compartir");
      } finally {
        setClipSharing(false);
      }
    },
    [club.name, court.name]
  );

  executeShareForJobRef.current = executeShareForJob;

  // Cronómetro en vivo 1 Hz mientras prepara (feedback constante, sin Supabase).
  useEffect(() => {
    if (clipPhase !== "preparing" || clipStartedAtMs == null) {
      return;
    }
    const tick = () => {
      setClipElapsedSec(
        Math.max(0, Math.floor((Date.now() - clipStartedAtMs) / 1000))
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [clipPhase, clipStartedAtMs]);

  // Mensaje + barra progresivos según elapsed y etapa real del job.
  useEffect(() => {
    if (clipPhase !== "preparing") return;
    setClipStageMsg(
      formatClipProgressMessage(clipElapsedSec, clipJobStatus)
    );
  }, [clipPhase, clipElapsedSec, clipJobStatus]);

  // Clip job poll estable: un solo timer por sesión (job activo + otros preparing).
  useEffect(() => {
    if (!clipJobId || clipPhase !== "preparing") return;
    let cancelled = false;
    let timer: number | null = null;
    let transientErrors = 0;
    const startedAt = Date.now();
    const primaryJobId = clipJobId;

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const elapsed = Date.now() - startedAt;
      timer = window.setTimeout(
        () => void poll(),
        nextClipPollIntervalMs(elapsed)
      );
    };

    const applyReady = (jobId: string, name: string | null | undefined) => {
      const tookSec = Math.max(
        1,
        Math.round((Date.now() - startedAt) / 1000)
      );
      setSessionClips((prev) =>
        prev.map((c) =>
          c.id === jobId
            ? {
                ...c,
                status: c.status === "downloaded" ? "downloaded" : "ready",
                fileName: name || c.fileName,
                readyInSec: tookSec,
                jobStatus: "ready",
              }
            : c
        )
      );
      if (jobId !== primaryJobId) return;
      if (name) {
        clipFileNameRef.current = name;
        setClipFileName(name);
      }
      setClipPhase("ready");
      setClipStageMsg("Listo para descargar");
      if (pendingShareOnReadyRef.current) {
        pendingShareOnReadyRef.current = false;
        void executeShareForJobRef.current?.(jobId);
      } else {
        void downloadSignedClipJobRef.current?.(jobId, name || undefined);
      }
    };

    const poll = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (Date.now() - startedAt >= CLIP_POLL_TIMEOUT_MS) {
        pendingShareOnReadyRef.current = false;
        setClipPhase("error");
        setClipStageMsg(
          "La exportación tardó demasiado. Conserva las marcas y reintenta."
        );
        return;
      }

      const extraIds = sessionClipsRef.current
        .filter((c) => c.status === "preparing" && c.id !== primaryJobId)
        .map((c) => c.id);
      const ids = [primaryJobId, ...extraIds];

      let primarySt: Awaited<ReturnType<typeof fetchClipJob>> | null = null;
      for (const id of ids) {
        const st = await fetchClipJob(id);
        if (cancelled) return;
        if (id === primaryJobId) primarySt = st;
        if (st.status === "ready") {
          applyReady(id, st.fileName);
          if (id === primaryJobId) return;
          continue;
        }
        if (
          (st.status === "failed" || st.status === "expired") &&
          id !== primaryJobId
        ) {
          setSessionClips((prev) =>
            prev.map((c) => (c.id === id ? { ...c, status: "error" } : c))
          );
        }
      }

      const st = primarySt;
      if (!st) {
        scheduleNext();
        return;
      }
      if (st.status === "failed" || st.status === "expired") {
        pendingShareOnReadyRef.current = false;
        setClipPhase("error");
        const permanent = isPermanentClipJobError(st.errorCode);
        setClipStageMsg(
          st.message ||
            (permanent
              ? "Ese tramo no se puede exportar. Recorta a máximo 5 min e inténtalo de nuevo."
              : "No se pudo exportar la jugada")
        );
        setSessionClips((prev) =>
          prev.map((c) =>
            c.id === primaryJobId ? { ...c, status: "error" } : c
          )
        );
        // Permanent failed: no más poll (return sin scheduleNext).
        return;
      }
      if (st.status === "error") {
        transientErrors += 1;
        if (transientErrors >= CLIP_POLL_MAX_TRANSIENT_ERRORS) {
          pendingShareOnReadyRef.current = false;
          setClipPhase("error");
          setClipStageMsg(
            st.message ||
              "Se perdió contacto con el conector. Conserva las marcas y reintenta."
          );
          return;
        }
        setClipStageMsg("Reintentando contacto…");
        scheduleNext();
        return;
      }
      transientErrors = 0;
      if (st.jobStatus) setClipJobStatus(st.jobStatus);
      setSessionClips((prev) =>
        prev.map((c) =>
          c.id === primaryJobId
            ? { ...c, jobStatus: st.jobStatus || c.jobStatus }
            : c
        )
      );
      scheduleNext();
    };

    const onVis = () => {
      if (typeof document !== "undefined" && !document.hidden && !cancelled) {
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    void poll();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [clipJobId, clipPhase]);

  const studioPreviewRef = useRef<HTMLElement | null>(null);

  const goLive = useCallback((opts?: { watchLayout?: boolean; scroll?: boolean }) => {
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    confirmedWatchKeyRef.current = null;
    liveOfflineFallbackRef.current = false;
    setLiveOfflineFallback(false);
    setLiveOfflineBadgeKind(null);
    setLiveReceiving(false);
    setLiveUi({ phase: "loading" });
    setReplaySession(opts?.watchLayout ? "watch" : "schedule");
    setMode("live");
    onConfirmLive?.();
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setPrepMessage(null);
    setPrepCanRetry(false);
    setPlaybackRate(1);
    setGapNotice(null);
    setPaused(false);
    window.requestAnimationFrame(() => {
      if (opts?.scroll) {
        studioPreviewRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
      const v = liveVideoRef.current;
      if (v) {
        v.muted = true;
        void v.play().catch(() => undefined);
      }
    });
  }, [onConfirmLive]);

  const liveUnavailable = liveUi.phase === "blocked";
  const showingLiveVideo =
    mode === "live" &&
    liveUi.phase === "live" &&
    (replaySession === "watch" || replaySession === "schedule");
  const showingHistVideo =
    replaySession === "watch" && mode === "history" && Boolean(histUrl);
  const preparingHist =
    replaySession === "watch" &&
    mode === "history" &&
    Boolean(prepMessage) &&
    (!histUrl || !histVideoReady);

  const pickDate = (next: string, fromUser = true) => {
    if (!next) return;
    const clamped = clampPlayerSelectableDate(next, today);
    if (fromUser) {
      userPickedDateRef.current = true;
    }
    suggestedCloudDateRef.current = null;
    setReplaySession("schedule");
    setMode("history");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    onDateChange(clamped);
  };

  const loadHistoryAt = useCallback(
    async (
      date: string,
      minutes: number,
      segs?: CoverageSegment[],
      opts?: {
        cloudOnly?: boolean;
        latestCloud?: boolean;
        allowNvr?: boolean;
        r2Key?: string | null;
      }
    ) => {
      if (!assignmentId || !camera?.offersDvr) {
        setPrepMessage("Grabaciones no disponibles en esta cámara");
        return;
      }

      const OUTSIDE_HOURS_MSG =
        "Las grabaciones de esta cancha están disponibles de 7:00 a. m. a 11:00 p. m.";
      if (
        minutes < RIVIERACAM_TIMELINE_START_MIN ||
        minutes >= RIVIERACAM_TIMELINE_END_MIN
      ) {
        setReplaySession("watch");
        setMode("history");
        setHistUrl(null);
        setPrepMessage(OUTSIDE_HOURS_MSG);
        setPrepProgress(0);
        setPrepCanRetry(false);
        setGapNotice(null);
        return;
      }

      const activeSegs = segs || coverage;
      let targetMin = clampTimelineMin(minutes);
      // Slot R2 = inicio de bloque 15 min (14:01 → 14:00). Seek = segundo dentro del MP4.
      const slotMin = Math.floor(targetMin / 15) * 15;
      const seekSecIntoSlot = Math.max(0, (targetMin - slotMin) * 60);
      const resolvedKey =
        opts?.r2Key ||
        r2KeyForMinute(slotMin) ||
        statusAtMinute(activeSegs, targetMin).segment?.r2Key ||
        null;
      const isCloudSeg =
        Boolean(resolvedKey) ||
        statusAtMinute(activeSegs, targetMin).segment?.kind === "cloud";
      // Cloud-only: nunca encolar extracción NVR / scrub on-demand.
      if (!isCloudSeg && !resolvedKey && !opts?.latestCloud) {
        setReplaySession("watch");
        setMode("history");
        setHistUrl(null);
        setPrepMessage("No disponible");
        setPrepProgress(0);
        setPrepCanRetry(false);
        setGapNotice("No disponible");
        return;
      }

      const gen = ++scrubGenRef.current;
      if (prepPollRef.current != null) {
        window.clearTimeout(prepPollRef.current);
        prepPollRef.current = null;
      }
      playbackAbortRef.current?.abort();
      const ac = new AbortController();
      playbackAbortRef.current = ac;

      const atIso = civilDateAndMinutesToUtcIso(date, targetMin, timeZone);
      const atMs = Date.parse(atIso);
      const slotIso = civilDateAndMinutesToUtcIso(date, slotMin, timeZone);
      pendingSeekSecRef.current = seekSecIntoSlot;

      // Replay Studio: solo R2 / historial. Nunca caer al stream en vivo ni al NVR.

      // Ya tenemos ese slot de 15 min en el teléfono: seek local (instantáneo).
      const winStart = histWindowStartRef.current;
      const winEnd = histWindowEndRef.current;
      if (
        histUrlRef.current &&
        winStart != null &&
        winEnd != null &&
        Number.isFinite(atMs) &&
        atMs >= winStart &&
        atMs < winEnd - 1500
      ) {
        setMode("history");
        setPrepMessage(null);
        setPrepProgress(0);
        const v = histVideoRef.current;
        if (v) {
          const offsetSec = Math.max(0, (atMs - winStart) / 1000);
          try {
            v.currentTime = Math.min(
              offsetSec,
              Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.25) : offsetSec
            );
            void v.play();
          } catch {
            /* seek best-effort */
          }
        }
        setPaused(false);
        return;
      }

      setMode("history");
      setPrepMessage("Preparando el tramo seleccionado…");
      setPrepProgress(8);
      setPrepCanRetry(false);
      setHistUrl(null);
      setHistVideoReady(false);
      setHistVideoError(null);
      setHistWindowEndMs(null);

      const applyReady = (result: {
        playbackUrl: string;
        windowStartAt?: string | null;
        windowEndAt?: string | null;
        cloudDate?: string | null;
        cloudStartMin?: number | null;
      }) => {
        setPrepProgress(100);
        // No pisar 14:01 con 14:00: el HUD usa windowStart + currentTime.
        if (result.cloudDate && result.cloudDate !== date) {
          onDateChange(result.cloudDate);
        }
        const startMs = result.windowStartAt
          ? Date.parse(result.windowStartAt)
          : Date.parse(slotIso);
        const endMs = result.windowEndAt
          ? Date.parse(result.windowEndAt)
          : startMs + 15 * 60 * 1000;
        const offsetSec = Number.isFinite(atMs)
          ? Math.max(0, (atMs - startMs) / 1000)
          : seekSecIntoSlot;
        pendingSeekSecRef.current = offsetSec;
        setHistUrl(result.playbackUrl);
        setHistWindowStartMs(startMs);
        setHistWindowEndMs(endMs);
        setPrepMessage(null);
        setPrepCanRetry(false);
        setPaused(false);
      };

      const attempt = async (tries: number) => {
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        setPrepProgress(Math.min(92, 8 + tries * 4));
        const result = await requestPlaybackAt(assignmentId, atIso, {
          signal: ac.signal,
          cloudOnly: true,
          latest: opts?.latestCloud === true,
          r2Key: resolvedKey,
          date,
          startMin: slotMin,
        });
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        if (!result) {
          setPrepMessage("No disponible");
          setPrepCanRetry(false);
          return;
        }
        if (result.status === "ready" && result.playbackUrl) {
          applyReady(result);
          return;
        }
        if (result.status === "failed") {
          setPrepMessage(
            result.message ||
              "No se pudo preparar el tramo. Prueba otro horario o recarga."
          );
          setPrepProgress(0);
          setPrepCanRetry(!result.permanent);
          return;
        }
        if (result.status === "gap" || result.status === "error") {
          setPrepMessage("No disponible");
          setPrepProgress(0);
          setPrepCanRetry(false);
          setGapNotice("No disponible");
          return;
        }
        // Firma R2 / warm en curso: seguir preguntando (sin caer a NVR).
        if (
          (result.status === "searching" || result.status === "preparing") &&
          tries < 40
        ) {
          setPrepMessage(
            ("message" in result && result.message) ||
              "Preparando el tramo seleccionado…"
          );
          setPrepCanRetry(false);
          prepPollRef.current = window.setTimeout(() => {
            void attempt(tries + 1);
          }, 2500);
          return;
        }
        setPrepMessage(
          ("message" in result && result.message) ||
            "No se pudo cargar el tramo. Prueba Reintentar o otro horario."
        );
        setPrepProgress(0);
        setPrepCanRetry(true);
      };
      // Solo Head/sign R2 del slot warm (sin extracción NVR).
      void attempt(0);
    },
    [
      assignmentId,
      camera?.offersDvr,
      timeZone,
      coverage,
      onDateChange,
      r2KeyForMinute,
    ]
  );

  // Preselecciona el primer bloque R2 real; nunca cae en 07:00 vacío.
  useEffect(() => {
    if (!assignmentId || !camera?.offersDvr) return;
    if (replaySession !== "schedule") return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    if (suggestedCloudDateRef.current === selectedDate) return;
    if (userSelectedTimeRef.current) {
      suggestedCloudDateRef.current = selectedDate;
      return;
    }

    const best = pickPreferredCloudOrRecordedStart(cloudSlots, coverage);
    if (best == null) return;
    suggestedCloudDateRef.current = selectedDate;

    const snap = clampAuthorizedSlotStart(selectedMin);
    const keepDeepLinked =
      hasExplicitUrlHoraRef.current && cloudSlotSet.has(snap);
    if (keepDeepLinked) {
      setActiveDaypart(daypartForMinute(snap));
      return;
    }

    if (best !== selectedMin) {
      onMinutesChange(best);
    }
    setActiveDaypart(daypartForMinute(best));
  }, [
    assignmentId,
    camera?.offersDvr,
    replaySession,
    coverageStatus,
    cloudSlots,
    cloudSlotSet,
    coverage,
    selectedDate,
    selectedMin,
    onMinutesChange,
  ]);

  const angleResumeKeyRef = useRef<string | null>(null);

  // Cambio de ángulo a mitad de replay: reanudar en el mismo instante civil.
  useEffect(() => {
    if (replaySession !== "watch") return;
    if (!assignmentId || !camera?.offersDvr) return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    const pendingSwitchUtc = pendingSwitchUtcRef.current;
    if (pendingSwitchUtc == null) return;
    const resumeKey = `${assignmentId}|${selectedDate}|${coverageStatus}`;
    if (angleResumeKeyRef.current === resumeKey) return;
    angleResumeKeyRef.current = resumeKey;
    const switchMin = utcMsToCivilMinute(pendingSwitchUtc, timeZone);
    const snapped = Math.floor(switchMin / 15) * 15;
    if (snapped !== selectedMin) onMinutesChange(snapped);
    const key = r2KeyForMinute(snapped);
    if (!key) {
      setGapNotice("No disponible");
      setPrepMessage("No disponible");
      return;
    }
    void loadHistoryAt(selectedDate, snapped, coverage, {
      cloudOnly: true,
      allowNvr: false,
      r2Key: key,
    });
  }, [
    replaySession,
    assignmentId,
    camera?.offersDvr,
    coverageStatus,
    coverage,
    selectedDate,
    selectedMin,
    loadHistoryAt,
    timeZone,
    onMinutesChange,
    r2KeyForMinute,
  ]);

  const startReplayAt = useCallback(
    (
      minutes: number,
      r2Key?: string | null,
      opts?: {
        preserveMatchWindow?: boolean;
        date?: string;
        coverageOverride?: CoverageSegment[];
        cloudSlotsOverride?: CloudSlot[];
      }
    ) => {
      const clampedTarget = clampTimelineMin(minutes);
      const safeTarget = Math.min(RIVIERACAM_TIMELINE_END_MIN - 1, clampedTarget);
      const playDate = opts?.date || selectedDate;
      if (playDate !== selectedDate) onDateChange(playDate);
      if (safeTarget !== selectedMin) onMinutesChange(safeTarget);
      if (!opts?.preserveMatchWindow) {
        setActiveMatchStartMin(clampAuthorizedSlotStart(safeTarget));
      }
      setLivePlayheadMin(safeTarget);
      setReplaySession("watch");
      setHistVideoError(null);
      const slot = clampAuthorizedSlotStart(safeTarget);
      const slotsForKey = opts?.cloudSlotsOverride || cloudSlots;
      const key =
        r2Key ||
        slotsForKey.find((s) => s.startMin === slot)?.r2Key ||
        null;
      if (!key) {
        setHistUrl(null);
        setPrepMessage("No disponible");
        setGapNotice("No disponible");
        return;
      }
      void loadHistoryAt(
        playDate,
        safeTarget,
        opts?.coverageOverride || coverage,
        {
          cloudOnly: true,
          allowNvr: false,
          r2Key: key,
        }
      );
    },
    [
      selectedMin,
      onMinutesChange,
      onDateChange,
      coverage,
      cloudSlots,
      loadHistoryAt,
      selectedDate,
    ]
  );

  const markLiveStreamFatal = useCallback(() => {
    setLiveReceiving(false);
    setLiveUi((prev) =>
      prev.phase === "live"
        ? {
            phase: "blocked",
            message:
              "No se pudo contactar el servicio de directo. Reintenta en unos segundos.",
            maxClipSec: prev.maxClipSec,
          }
        : prev.phase === "loading"
          ? {
              phase: "blocked",
              message:
                "No se pudo contactar el servicio de directo. Reintenta en unos segundos.",
              maxClipSec: MAX_CLIP_SEC,
            }
          : prev
    );
  }, []);

  const returnToScheduleLiveOffline = useCallback(() => {
    liveOfflineFallbackRef.current = true;
    setLiveOfflineFallback(true);
    setLiveOfflineBadgeKind("none");
    setReplaySession("schedule");
    setMode("history");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    setPrepCanRetry(false);
    confirmedWatchKeyRef.current = null;
    if (selectedDate !== today) onDateChange(today);
    onReturnToSchedule?.();
  }, [selectedDate, today, onDateChange, onReturnToSchedule]);

  /** Live caído → último R2 de Hoy; si Hoy vacío → Ayer; si ambos vacíos → schedule. Nunca NVR. */
  const fallBackFromLiveOffline = useCallback(async () => {
    if (liveOfflineFallbackRef.current) return;
    if (!assignmentId || !camera?.offersDvr) {
      returnToScheduleLiveOffline();
      return;
    }

    liveOfflineFallbackRef.current = true;

    const playLatestOnDate = (
      date: string,
      slots: CloudSlot[],
      segs: CoverageSegment[],
      badge: "today" | "yesterday"
    ): boolean => {
      const latestMin = pickLatestCloudStart(slots);
      if (latestMin == null) return false;
      const latest = buildCloudTurnSlots(slots)[0];
      const key = latest?.r2Key || null;
      if (!key) return false;
      const bestDur =
        longestFullCloudMatchDuration({
          startMin: latestMin,
          cloudSlots: slots,
          coverage: segs,
        }) ?? matchDurationMin;

      setLiveOfflineFallback(true);
      setLiveOfflineBadgeKind(badge);
      setMode("history");
      updateMatchDurationMin(bestDur);
      setActiveMatchStartMin(latestMin);
      confirmedWatchKeyRef.current = `${assignmentId}|${date}|${latestMin}|${bestDur}`;
      onConfirmReplay?.({
        date,
        minutes: latestMin,
        durationMin: bestDur,
      });
      startReplayAt(latestMin, key, {
        preserveMatchWindow: true,
        date,
        coverageOverride: segs,
        cloudSlotsOverride: slots,
      });
      return true;
    };

    try {
      let todaySlots = cloudSlots;
      let todaySegs = coverage;
      if (
        selectedDate !== today ||
        (coverageStatus !== "ready" && coverageStatus !== "gap")
      ) {
        const todayDetail = await loadCoverageDetail(
          court.id,
          assignmentId,
          today
        );
        todaySlots = Array.isArray(todayDetail.cloudSlots)
          ? todayDetail.cloudSlots
          : [];
        todaySegs = todayDetail.segments || [];
      }

      if (playLatestOnDate(today, todaySlots, todaySegs, "today")) return;

      const yDetail = await loadCoverageDetail(
        court.id,
        assignmentId,
        yesterday
      );
      const ySlots = Array.isArray(yDetail.cloudSlots) ? yDetail.cloudSlots : [];
      const ySegs = yDetail.segments || [];
      if (playLatestOnDate(yesterday, ySlots, ySegs, "yesterday")) return;

      returnToScheduleLiveOffline();
    } catch {
      liveOfflineFallbackRef.current = false;
      returnToScheduleLiveOffline();
    }
  }, [
    assignmentId,
    camera?.offersDvr,
    returnToScheduleLiveOffline,
    cloudSlots,
    coverage,
    selectedDate,
    today,
    yesterday,
    coverageStatus,
    court.id,
    matchDurationMin,
    updateMatchDurationMin,
    onConfirmReplay,
    startReplayAt,
  ]);

  // Si el directo no responde: watch → Hoy/Ayer R2 o schedule; schedule → badge sin forzar player vacío.
  useEffect(() => {
    if (mode !== "live") return;
    if (liveUi.phase !== "blocked") return;
    if (replaySession === "watch") {
      void fallBackFromLiveOffline();
      return;
    }
    if (replaySession === "schedule") {
      void (async () => {
        if (liveOfflineFallbackRef.current) return;
        liveOfflineFallbackRef.current = true;
        try {
          const todayDetail =
            selectedDate === today &&
            (coverageStatus === "ready" || coverageStatus === "gap")
              ? {
                  cloudSlots,
                }
              : await loadCoverageDetail(court.id, assignmentId, today);
          const todaySlots = Array.isArray(todayDetail.cloudSlots)
            ? todayDetail.cloudSlots
            : [];
          if (pickLatestCloudStart(todaySlots) != null) {
            setLiveOfflineFallback(true);
            setLiveOfflineBadgeKind("today");
            setMode("history");
            if (selectedDate !== today) onDateChange(today);
            return;
          }
          const yDetail = await loadCoverageDetail(
            court.id,
            assignmentId,
            yesterday
          );
          const ySlots = Array.isArray(yDetail.cloudSlots)
            ? yDetail.cloudSlots
            : [];
          if (pickLatestCloudStart(ySlots) != null) {
            setLiveOfflineFallback(true);
            setLiveOfflineBadgeKind("yesterday");
            setMode("history");
            onDateChange(yesterday);
            return;
          }
          setLiveOfflineFallback(true);
          setLiveOfflineBadgeKind("none");
          setMode("history");
          if (selectedDate !== today) onDateChange(today);
        } catch {
          setLiveOfflineFallback(true);
          setLiveOfflineBadgeKind("none");
          setMode("history");
        }
      })();
    }
  }, [
    mode,
    liveUi.phase,
    replaySession,
    fallBackFromLiveOffline,
    cloudSlots,
    coverageStatus,
    selectedDate,
    today,
    yesterday,
    court.id,
    assignmentId,
    onDateChange,
  ]);

  // Duración inteligente: si 90/120 no está completo en R2 pero un tramo más corto sí, baja sola.
  useEffect(() => {
    if (replaySession !== "schedule") return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    if (!cloudSlots.length) return;
    const current = summarizeMatchWindow({
      startMin: selectedSlotStart,
      durationMin: matchDurationMin,
      cloudSlots,
      coverage,
    });
    if (current.allCloudReady) return;
    const best = longestFullCloudMatchDuration({
      startMin: selectedSlotStart,
      cloudSlots,
      coverage,
    });
    if (best != null && best !== matchDurationMin) {
      updateMatchDurationMin(best);
    }
  }, [
    replaySession,
    coverageStatus,
    cloudSlots,
    coverage,
    selectedSlotStart,
    matchDurationMin,
    updateMatchDurationMin,
  ]);

  const backToSchedule = useCallback(() => {
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    pendingSwitchUtcRef.current = null;
    angleResumeKeyRef.current = null;
    confirmedWatchKeyRef.current = null;
    setReplaySession("schedule");
    setMode("live");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    setPrepCanRetry(false);
    setPaused(false);
    onReturnToSchedule?.();
    try {
      window.scrollTo?.({ top: 0, behavior: "auto" });
    } catch {
      /* ignore */
    }
  }, [onReturnToSchedule]);

  // Al recargar o navegar por historial directamente a un replay confirmado (`vista=reproductor`),
  // restaura la reproducción en ese horario vigente sin volver a pedir confirmación.
  // Espera inventario R2: si arranca antes, no hay r2Key y el slot queda marcado «No disponible».
  useEffect(() => {
    if (effectiveSessionView !== "player") return;
    if (replaySession !== "watch" || mode !== "history") return;
    if (!assignmentId || !camera?.offersDvr) return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    const watchKey = `${assignmentId}|${selectedDate}|${selectedMin}|${matchDurationMin}`;
    if (confirmedWatchKeyRef.current === watchKey) return;
    const slot = clampAuthorizedSlotStart(selectedMin);
    const key = r2KeyForMinute(slot);
    if (!key) {
      confirmedWatchKeyRef.current = watchKey;
      setHistUrl(null);
      setPrepMessage("No disponible");
      setGapNotice("No disponible");
      return;
    }
    confirmedWatchKeyRef.current = watchKey;
    startReplayAt(selectedMin, key, { preserveMatchWindow: true });
  }, [
    effectiveSessionView,
    replaySession,
    mode,
    assignmentId,
    camera?.offersDvr,
    coverageStatus,
    selectedDate,
    selectedMin,
    matchDurationMin,
    startReplayAt,
    r2KeyForMinute,
  ]);

  const watchRecording = () => {
    startReplayAt(selectedMin);
  };

  // Reproducción continua entre bloques de 15 min (19-00.mp4 → 19-15.mp4…) dentro de 07:00–23:00
  useEffect(() => {
    if (mode !== "history" || !histUrl || !assignmentId) return;
    const v = histVideoRef.current;
    if (!v) return;
    let prefetchedForThisUrl = false;

    const currentSlotMin =
      histWindowStartMs != null
        ? clampAuthorizedSlotStart(utcMsToCivilMinute(histWindowStartMs, timeZone))
        : clampAuthorizedSlotStart(selectedMin);
    const nextSlotMin = currentSlotMin + 15;

    const onTime = () => {
      if (prefetchedForThisUrl) return;
      if (nextSlotMin >= RIVIERACAM_TIMELINE_END_MIN) return;
      if (!isSlotPlayableInInventory(nextSlotMin)) return;
      if (!Number.isFinite(v.duration) || v.duration < 10) return;
      const prefetchLeadSec = Math.max(12, 12 * playbackRate);
      if (v.currentTime < v.duration - prefetchLeadSec) return;
      prefetchedForThisUrl = true;

      const gen = ++prefetchGenRef.current;
      const nextIso = civilDateAndMinutesToUtcIso(selectedDate, nextSlotMin, timeZone);
      const nextKey = r2KeyForMinute(nextSlotMin);
      void Promise.resolve(
        requestPlaybackAt(assignmentId, nextIso, {
          cloudOnly: true,
          r2Key: nextKey || undefined,
        })
      ).then(
        (r) => {
          if (gen !== prefetchGenRef.current || !r) return;
          if (r.status === "ready" && r.playbackUrl) {
            const vid = v as HTMLVideoElement & {
              __nextUrl?: string;
              __nextStart?: number;
              __nextEnd?: number;
              __nextSlotMin?: number;
            };
            vid.__nextUrl = r.playbackUrl;
            vid.__nextStart = r.windowStartAt
              ? Date.parse(r.windowStartAt)
              : Date.parse(nextIso);
            vid.__nextEnd = r.windowEndAt
              ? Date.parse(r.windowEndAt)
              : (vid.__nextStart ?? Date.parse(nextIso)) + 15 * 60 * 1000;
            vid.__nextSlotMin = nextSlotMin;
          }
        },
        () => {
          /* prefetch best-effort */
        }
      );
    };

    const onEnded = () => {
      const vid = v as HTMLVideoElement & {
        __nextUrl?: string;
        __nextStart?: number;
        __nextEnd?: number;
        __nextSlotMin?: number;
      };
      const next = vid.__nextUrl;
      const nextStart = vid.__nextStart;
      const nextEnd = vid.__nextEnd;
      const nextMin = vid.__nextSlotMin ?? nextSlotMin;
      if (nextMin >= RIVIERACAM_TIMELINE_END_MIN) {
        setPaused(true);
        return;
      }
      if (!next && !isSlotPlayableInInventory(nextMin)) {
        // Sin siguiente chunk aún en la nube: pausar en el borde sin colgar "Cargando replay…".
        setPaused(true);
        return;
      }
      pendingAutoPlayRateRef.current = playbackRateRef.current;
      pendingSeekSecRef.current = 0;
      if (next) {
        vid.__nextUrl = undefined;
        setHistUrl(next);
        setHistWindowStartMs(nextStart ?? null);
        setHistWindowEndMs(nextEnd ?? null);
        onMinutesChange(nextMin);
        setPaused(false);
        return;
      }
      // Fallback solo si el siguiente tramo ya está en R2.
      const nextKey = r2KeyForMinute(nextMin);
      if (!nextKey) {
        setPaused(true);
        setGapNotice("No disponible");
        return;
      }
      onMinutesChange(nextMin);
      void loadHistoryAt(selectedDate, nextMin, coverageRef.current, {
        r2Key: nextKey,
        cloudOnly: true,
        allowNvr: false,
      });
    };

    v.addEventListener("timeupdate", onTime);
    v.addEventListener("ended", onEnded);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("ended", onEnded);
    };
  }, [
    mode,
    histUrl,
    assignmentId,
    histWindowStartMs,
    playbackRate,
    selectedDate,
    selectedMin,
    timeZone,
    r2KeyForMinute,
    onMinutesChange,
    loadHistoryAt,
    isSlotPlayableInInventory,
  ]);

  useEffect(() => {
    mutedPrefRef.current = muted;
    if (histVideoRef.current) histVideoRef.current.muted = muted;
    if (liveVideoRef.current) liveVideoRef.current.muted = muted;
  }, [muted, histUrl, mode]);

  useEffect(() => {
    setLoadedMediaMaxSec(null);
    setLiveMediaBoundsSec(null);
    setVideoCurrentTimeSec(0);
    if (mode !== "history" || !histUrl) return;
    const v = histVideoRef.current;
    if (!v) return;
    setHistVideoReady(false);
    setHistVideoError(null);
    setAudioTrackMissing(false);
    // Sin crossOrigin: Safari usa Range nativo en URLs firmadas R2 sin preflight CORS.
    v.removeAttribute("crossorigin");
    v.src = histUrl;
    // Intentar con sonido; si el navegador bloquea autoplay, pedir un toque.
    const wantMuted = mutedPrefRef.current;
    v.muted = wantMuted;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.preload = "auto";
    v.playbackRate = playbackRateRef.current;
    void Promise.resolve(v.play())
      .then(() => {
        setPaused(false);
        if (!wantMuted) setNeedsUnmuteGesture(false);
      })
      .catch(async () => {
        if (!wantMuted) {
          try {
            v.muted = true;
            setMuted(true);
            mutedPrefRef.current = true;
            await v.play();
            setPaused(false);
            setNeedsUnmuteGesture(true);
            return;
          } catch {
            /* fall through */
          }
        }
        setPaused(true);
      });
  }, [mode, histUrl]);

  useEffect(() => {
    if (mode !== "history") return;
    const v = histVideoRef.current;
    if (!v) return;
    v.playbackRate = playbackRate;
  }, [mode, playbackRate, histUrl]);

  useEffect(() => {
    const readFsEl = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      setIsNativeFullscreen(Boolean(fsEl));
    };
    document.addEventListener("fullscreenchange", readFsEl);
    document.addEventListener("webkitfullscreenchange", readFsEl);
    return () => {
      document.removeEventListener("fullscreenchange", readFsEl);
      document.removeEventListener("webkitfullscreenchange", readFsEl);
    };
  }, []);

  useEffect(() => {
    if (!expandedPlayback) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("rcam-fs-open");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandedPlayback(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.classList.remove("rcam-fs-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [expandedPlayback]);

  const activeVideoEl = (): HTMLVideoElement | null =>
    mode === "history" ? histVideoRef.current : liveVideoRef.current;

  const detectMissingAudioTrack = (v: HTMLVideoElement | null) => {
    if (!v) return;
    const anyV = v as HTMLVideoElement & {
      audioTracks?: { length: number };
      mozHasAudio?: boolean;
      webkitAudioDecodedByteCount?: number;
    };
    if (anyV.audioTracks && typeof anyV.audioTracks.length === "number") {
      setAudioTrackMissing(anyV.audioTracks.length === 0);
      return;
    }
    if (typeof anyV.mozHasAudio === "boolean") {
      setAudioTrackMissing(!anyV.mozHasAudio);
    }
  };

  const syncVideoMediaMetrics = useCallback(
    (v: HTMLVideoElement | null, targetMode: PlayMode) => {
      if (!v) return;
      const bounds = readMediaSeekableBounds(v);
      const t = Number.isFinite(v.currentTime) ? Math.max(0, v.currentTime) : 0;
      setVideoCurrentTimeSec(t);
      if (targetMode === "history") {
        setLoadedMediaMaxSec(bounds ? bounds.maxSec : null);
      } else {
        setLiveMediaBoundsSec(bounds);
      }
    },
    []
  );

  const histEffectiveSlotMin = histSlotStartMin ?? clampAuthorizedSlotStart(selectedMin);
  const histNextSlotEndMin = Math.min(activeMatchEndMin, histEffectiveSlotMin + 15);
  const hasContiguousNextCloudBlock =
    histNextSlotEndMin < maxCloudMin &&
    isSlotPlayableInInventory(histNextSlotEndMin) &&
    (loadedMediaMaxSec == null ||
      loadedMediaMaxSec >= (histNextSlotEndMin - histEffectiveSlotMin) * 60 - 6);

  // Límite máximo real en segundos dentro del <video> actual (nunca más allá de maxCloudTime ni seekable).
  const resolveActiveVideoMaxCloudSec = useCallback(
    (targetMode: PlayMode, v: HTMLVideoElement | null): number | null => {
      const bounds = readMediaSeekableBounds(v);
      if (targetMode === "live") {
        return bounds ? bounds.maxSec : liveMediaBoundsSec?.maxSec ?? null;
      }
      const mediaCeiling = bounds ? bounds.maxSec : loadedMediaMaxSec;
      const slotCeilingSec = Math.max(
        0,
        Math.round((maxCloudMin - histEffectiveSlotMin) * 60 * 1000) / 1000
      );
      if (!hasContiguousNextCloudBlock) {
        return mediaCeiling != null
          ? Math.min(mediaCeiling, slotCeilingSec)
          : slotCeilingSec;
      }
      return mediaCeiling;
    },
    [
      liveMediaBoundsSec,
      loadedMediaMaxSec,
      maxCloudMin,
      histEffectiveSlotMin,
      hasContiguousNextCloudBlock,
    ]
  );

  // Margen de 1s respecto al borde confirmado en la nube (habilita/deshabilita "+10s").
  const isForwardDisabled = (() => {
    if (mode === "live") {
      if (!liveReceiving) return true;
      const liveMax = liveMediaBoundsSec?.maxSec ?? null;
      return isForwardSeekBlockedAtEdge(videoCurrentTimeSec, liveMax, 1);
    }
    if (!histUrl) return true;
    if (hasContiguousNextCloudBlock) {
      const globalRemainingCeiling = Math.max(
        0,
        Math.round((maxCloudMin - histEffectiveSlotMin) * 60 * 1000) / 1000
      );
      return isForwardSeekBlockedAtEdge(videoCurrentTimeSec, globalRemainingCeiling, 1);
    }
    const maxSec = resolveActiveVideoMaxCloudSec("history", histVideoRef.current);
    return isForwardSeekBlockedAtEdge(videoCurrentTimeSec, maxSec, 1);
  })();

  const seekTo = useCallback(
    (seconds: number): number | null => {
      const v = mode === "history" ? histVideoRef.current : liveVideoRef.current;
      if (!v) return null;
      const bounds = readMediaSeekableBounds(v);
      const minSec = bounds?.minSec ?? 0;
      const maxCloudSec = resolveActiveVideoMaxCloudSec(mode, v);
      const clamped = clampMediaSeekSeconds({
        targetSec: seconds,
        minSec,
        maxCloudSec,
        seekableMaxSec: bounds?.maxSec ?? null,
      });
      try {
        v.currentTime = clamped;
      } catch {
        /* ignore read-only test mock */
      }
      setVideoCurrentTimeSec(clamped);
      if (mode === "history") {
        const baseStartMin = histSlotStartMin ?? clampAuthorizedSlotStart(selectedMin);
        setLivePlayheadMin(Math.min(maxCloudMin, baseStartMin + clamped / 60));
      }
      return clamped;
    },
    [mode, resolveActiveVideoMaxCloudSec, histSlotStartMin, selectedMin, maxCloudMin]
  );

  const handleVideoSeekingGuard = (
    e: React.SyntheticEvent<HTMLVideoElement>,
    targetMode: PlayMode
  ) => {
    const v = e.currentTarget;
    const bounds = readMediaSeekableBounds(v);
    const maxCloudSec = resolveActiveVideoMaxCloudSec(targetMode, v);
    const clamped = clampMediaSeekSeconds({
      targetSec: v.currentTime,
      minSec: bounds?.minSec ?? 0,
      maxCloudSec,
      seekableMaxSec: bounds?.maxSec ?? null,
    });
    if (v.currentTime > clamped + 0.05) {
      try {
        v.currentTime = clamped;
      } catch {
        /* ignore read-only test mock */
      }
    }
    setVideoCurrentTimeSec(clamped);
  };

  const seekBy = (delta: number) => {
    if (delta > 0 && isForwardDisabled) return;
    const v = activeVideoEl();
    if (!v) return;
    const currentT = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    const targetSec = currentT + delta;
    if (mode === "history") {
      const bounds = readMediaSeekableBounds(v);
      const mediaMax = bounds?.maxSec ?? loadedMediaMaxSec;
      if (
        delta > 0 &&
        hasContiguousNextCloudBlock &&
        mediaMax != null &&
        targetSec > mediaMax
      ) {
        const nextMinute = histEffectiveSlotMin + targetSec / 60;
        commitTimelineMinutes(Math.min(maxCloudMin, nextMinute));
        return;
      }
      seekTo(targetSec);
      return;
    }
    seekTo(targetSec);
  };

  const togglePlay = () => {
    const v = activeVideoEl();
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const toggleMute = () => {
    setMuted((m) => {
      const next = !m;
      mutedPrefRef.current = next;
      if (!next) setNeedsUnmuteGesture(false);
      return next;
    });
  };

  const activateSound = () => {
    const v = activeVideoEl();
    mutedPrefRef.current = false;
    setMuted(false);
    setNeedsUnmuteGesture(false);
    if (v) {
      v.muted = false;
      void v.play().catch(() => setPaused(true));
    }
  };

  const isAnyFullscreen = expandedPlayback || isNativeFullscreen;

  const exitExpandedPlayback = () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => void;
    };
    if (doc.fullscreenElement && typeof doc.exitFullscreen === "function") {
      void doc.exitFullscreen().catch(() => undefined);
    } else if (
      doc.webkitFullscreenElement &&
      typeof doc.webkitExitFullscreen === "function"
    ) {
      try {
        doc.webkitExitFullscreen();
      } catch {
        /* ignore */
      }
    }
    setExpandedPlayback(false);
    setIsNativeFullscreen(false);
  };

  const requestFullscreen = () => {
    if (isAnyFullscreen) {
      exitExpandedPlayback();
      return;
    }
    const stage = stageRef.current;
    const video = activeVideoEl();
    if (!stage && !video) return;

    // Priorizar el contenedor (.rcam-player__stage) para mantener SIEMPRE el logo
    // Riviera Open superpuesto al video en escritorio, Android y Safari/iPadOS; en iPhone
    // sin Fullscreen API en div, activar .rcam-player__stage--expanded en lugar de
    // webkitEnterFullscreen nativo (que oculta los overlays HTML).
    const fsTarget = stage as
      | (HTMLDivElement & {
          requestFullscreen?: () => Promise<void>;
          webkitRequestFullscreen?: () => void;
        })
      | null;

    if (fsTarget && typeof fsTarget.requestFullscreen === "function") {
      void fsTarget.requestFullscreen().catch(() => {
        setExpandedPlayback(true);
      });
      return;
    }
    if (fsTarget && typeof fsTarget.webkitRequestFullscreen === "function") {
      try {
        fsTarget.webkitRequestFullscreen();
        return;
      } catch {
        /* fallback al modo expandido con sello visible */
      }
    }
    setExpandedPlayback(true);
  };

  const triggerDoubleTap = (side: "left" | "right") => {
    if (side === "right" && isForwardDisabled) return;
    const delta = side === "left" ? -10 : 10;
    seekBy(delta);
    const key = Date.now();
    setDoubleTapFeedback({
      side,
      label: delta < 0 ? "−10s" : "+10s",
      key,
    });
    window.setTimeout(() => {
      setDoubleTapFeedback((curr) => (curr && curr.key === key ? null : curr));
    }, 650);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (!showingHistVideo && !showingLiveVideo) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const xRatio = (e.clientX - rect.left) / rect.width;
    const zone: "left" | "right" | "center" =
      xRatio < 0.35 ? "left" : xRatio > 0.65 ? "right" : "center";
    if (zone === "center") return;
    const now = Date.now();
    const prev = lastStageTapRef.current;
    if (prev && prev.side === zone && now - prev.time < 300) {
      lastStageTapRef.current = null;
      triggerDoubleTap(zone);
    } else {
      lastStageTapRef.current = { time: now, side: zone };
    }
  };

  const handleSwitchAngle = (nextAssignmentId: string) => {
    if (!onAngleChange || !nextAssignmentId || nextAssignmentId === assignmentId) {
      return;
    }
    const utc = currentUtcMs();
    if (
      replaySession === "watch" &&
      mode === "history" &&
      histWindowStartMs != null
    ) {
      pendingSwitchUtcRef.current = utc;
      angleResumeKeyRef.current = null;
      const targetMin = utcMsToCivilMinute(utc, timeZone);
      if (targetMin !== selectedMin) {
        onMinutesChange(targetMin);
      }
    } else {
      pendingSwitchUtcRef.current = null;
      angleResumeKeyRef.current = null;
    }
    onAngleChange(nextAssignmentId);
  };

  const computeTimelinePosition = (clientX: number) => {
    if (!Number.isFinite(clientX)) return null;
    const el = timelineTrackRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return { ratio: 0, decimalMin: activeMatchStartMin, locked: false };
    }
    const rawRatio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const rawDecimalMin = activeMatchStartMin + rawRatio * matchTimelineSpan;
    const locked =
      rawDecimalMin > maxCloudMin || !isInstantPlayableInMatch(rawDecimalMin);
    // Clamp estricto a maxCloudTime: nunca permitir preseleccionar ni buscar en zona no subida.
    const decimalMin = Math.min(rawDecimalMin, maxCloudMin);
    const ratio = Math.min(rawRatio, maxCloudRatio);
    return { ratio, decimalMin, locked };
  };

  const commitTimelineMinutes = (minsDecimal: number) => {
    const minBound = activeMatchStartMin;
    const maxBound = Math.max(
      minBound,
      Math.min(RIVIERACAM_TIMELINE_END_MIN, maxCloudMin)
    );
    const safeDecimal = Math.max(minBound, Math.min(maxBound, minsDecimal));
    const safeWholeMinFor = (decMin: number) => {
      const m = clampTimelineMin(Math.floor(decMin));
      if (decMin > minBound && !isSlotPlayableInInventory(Math.floor(m / 15) * 15)) {
        return clampTimelineMin(Math.max(minBound, Math.floor(decMin - 1 / 60)));
      }
      return m;
    };
    const wholeMin = safeWholeMinFor(safeDecimal);
    const extraSec = Math.max(0, (safeDecimal - wholeMin) * 60);

    // Respetar techo del bloque en reproducción antes de navegar fuera del video actual.
    if (
      replaySession === "watch" &&
      mode === "history" &&
      histUrl &&
      histVideoRef.current &&
      histWindowStartMs != null
    ) {
      const targetSlotMin = Math.floor(safeDecimal / 15) * 15;
      const sameLoadedSlot =
        targetSlotMin === histEffectiveSlotMin ||
        (!hasContiguousNextCloudBlock && safeDecimal <= histEffectiveSlotMin + 15);
      if (sameLoadedSlot) {
        const offsetSec = Math.max(0, (safeDecimal - histEffectiveSlotMin) * 60);
        const clampedSec = seekTo(offsetSec);
        const alignedMin =
          clampedSec != null
            ? Math.min(maxBound, histEffectiveSlotMin + clampedSec / 60)
            : safeDecimal;
        onMinutesChange(safeWholeMinFor(alignedMin));
        setLivePlayheadMin(alignedMin);
        return;
      }
    }

    onMinutesChange(wholeMin);
    setLivePlayheadMin(safeDecimal);

    if (replaySession !== "watch") return;

    if (
      mode === "history" &&
      histUrl &&
      histVideoRef.current &&
      histWindowStartMs != null &&
      histWindowEndMs != null
    ) {
      const targetIso = civilDateAndMinutesToUtcIso(selectedDate, wholeMin, timeZone);
      const targetUtcMs = Date.parse(targetIso) + extraSec * 1000;
      if (targetUtcMs >= histWindowStartMs && targetUtcMs <= histWindowEndMs) {
        const offsetSec = Math.max(0, (targetUtcMs - histWindowStartMs) / 1000);
        seekTo(offsetSec);
        return;
      }
    }

    if (coverageStatus === "ready" || coverageStatus === "gap") {
      const slotMin = clampAuthorizedSlotStart(wholeMin);
      if (!isSlotPlayableInInventory(slotMin)) {
        setGapNotice("No disponible");
        return;
      }
      const r2Key = r2KeyForMinute(slotMin);
      if (!r2Key) {
        setGapNotice("No disponible");
        return;
      }
      void loadHistoryAt(selectedDate, safeDecimal, coverage, {
        cloudOnly: true,
        allowNvr: false,
        r2Key,
      });
    }
  };

  const onTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingTimelineRef.current = true;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* JSDOM / unsupported */
    }
    const pos = computeTimelinePosition(e.clientX);
    if (pos) {
      setHoverScrub(pos);
      setLivePlayheadMin(pos.decimalMin);
    }
  };

  const onTimelinePointerMove = (
    e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>
  ) => {
    const pos = computeTimelinePosition(e.clientX);
    if (pos) {
      setHoverScrub(pos);
      if (draggingTimelineRef.current) {
        setLivePlayheadMin(pos.decimalMin);
      }
    }
  };

  const onTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasDragging = draggingTimelineRef.current;
    draggingTimelineRef.current = false;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!wasDragging) return;
    lastPointerCommitMsRef.current = Date.now();
    const pos = computeTimelinePosition(e.clientX);
    const targetMin = pos ? pos.decimalMin : selectedMin;
    commitTimelineMinutes(targetMin);
  };

  const onTimelineMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (draggingTimelineRef.current) return;
    const pos = computeTimelinePosition(e.clientX);
    if (pos) setHoverScrub(pos);
  };

  const onTimelineTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const clientX = e.touches[0]?.clientX;
    if (clientX == null) return;
    const pos = computeTimelinePosition(clientX);
    if (pos) {
      setHoverScrub(pos);
      setLivePlayheadMin(pos.decimalMin);
    }
  };

  const onTimelineTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const clientX = e.touches[0]?.clientX;
    if (clientX == null) return;
    const pos = computeTimelinePosition(clientX);
    if (pos) {
      setHoverScrub(pos);
      setLivePlayheadMin(pos.decimalMin);
    }
  };

  const onTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastPointerCommitMsRef.current < 120) return;
    const pos = computeTimelinePosition(e.clientX);
    if (!pos) return;
    setHoverScrub(pos);
    commitTimelineMinutes(pos.decimalMin);
  };

  const onTimelinePointerLeave = () => {
    if (!draggingTimelineRef.current) {
      setHoverScrub(null);
    }
  };

  const onTimelineKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      commitTimelineMinutes(livePlayheadMin - 5);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      commitTimelineMinutes(Math.min(maxCloudMin, livePlayheadMin + 5));
    }
  };

  const selectScheduleMinutes = (nextMin: number) => {
    userSelectedTimeRef.current = true;
    setMode("history");
    const snapped = clampAuthorizedSlotStart(nextMin);
    onMinutesChange(snapped);
    setActiveDaypart(daypartForMinute(snapped));
    if (!cloudSlotSet.has(snapped)) {
      setGapNotice("No disponible");
    } else {
      setGapNotice(null);
    }
  };

  const stepScheduleByCloud = (direction: -1 | 1) => {
    userSelectedTimeRef.current = true;
    setMode("history");
    const ordered = [...cloudSlots]
      .filter((s) => Boolean(s.r2Key))
      .map((s) => clampAuthorizedSlotStart(s.startMin))
      .sort((a, b) => a - b);
    if (!ordered.length) {
      setGapNotice("No disponible");
      return;
    }
    const cur = selectedSlotStart;
    const next =
      direction > 0
        ? ordered.find((m) => m > cur)
        : [...ordered].reverse().find((m) => m < cur);
    if (next == null) return;
    onMinutesChange(next);
    setActiveDaypart(daypartForMinute(next));
    setGapNotice(null);
  };

  const handleSelectDaypart = (dpId: MatchDaypartId) => {
    userSelectedTimeRef.current = true;
    setMode("history");
    setActiveDaypart(dpId);
    const dp = MATCH_DAYPARTS.find((d) => d.id === dpId);
    if (!dp) return;
    const rangeStart = dp.hours[0] * 60;
    const rangeEnd = (dp.hours[dp.hours.length - 1] + 1) * 60;
    const first = pickFirstCloudStartInRange(cloudSlots, rangeStart, rangeEnd);
    if (first != null) {
      onMinutesChange(first);
      setGapNotice(null);
      return;
    }
    onMinutesChange(rangeStart);
    setGapNotice("No disponible");
  };

  const markStart = () => {
    const utc = currentUtcMs();
    setMarkStartUtcMs(utc);
    setMarkEndUtcMs(null);
    setClipJobId(null);
    setClipPhase("idle");
    setClipStageMsg(null);
    setClipFileName(null);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
  };

  const markEnd = () => {
    const utc = currentUtcMs();
    const check = validateUiClipMarks(markStartUtcMs, utc, maxClipSec);
    if (!check.ok) {
      setClipValidationMsg(check.message);
      return;
    }
    setMarkEndUtcMs(utc);
    setClipJobId(null);
    setClipPhase("idle");
    setClipStageMsg(null);
    setClipFileName(null);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
  };

  const applyClipDurationPreset = (seconds: 15 | 25 | 45) => {
    setClipPresetSec(seconds);
    const endUtc = currentUtcMs();
    const startUtc = endUtc - seconds * 1000;
    const check = validateUiClipMarks(startUtc, endUtc, maxClipSec);
    if (!check.ok) {
      setClipValidationMsg(check.message);
      return;
    }
    setMarkStartUtcMs(startUtc);
    setMarkEndUtcMs(endUtc);
    setClipJobId(null);
    setClipPhase("idle");
    setClipStageMsg(null);
    setClipFileName(null);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
  };

  const nudgeClipDuration = (deltaSec: -5 | 5) => {
    const baseEnd = markEndUtcMs ?? currentUtcMs();
    const baseStart =
      markStartUtcMs ?? baseEnd - clipPresetSec * 1000;
    // +5s añade 5s antes del punto; -5s recorta 5s del inicio (mín 2s, máx maxClipSec).
    const nextStart = baseStart - deltaSec * 1000;
    const check = validateUiClipMarks(nextStart, baseEnd, maxClipSec);
    if (!check.ok) {
      setClipValidationMsg(check.message);
      return;
    }
    setMarkStartUtcMs(nextStart);
    setMarkEndUtcMs(baseEnd);
    setClipJobId(null);
    setClipPhase("idle");
    setClipStageMsg(null);
    setClipFileName(null);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
  };

  const resolveExportMarks = (): { startMs: number; endMs: number } | null => {
    if (markStartUtcMs != null && markEndUtcMs != null) {
      return { startMs: markStartUtcMs, endMs: markEndUtcMs };
    }
    if (markStartUtcMs != null && markEndUtcMs == null) {
      return null;
    }
    const endMs = currentUtcMs();
    const startMs = endMs - clipPresetSec * 1000;
    setMarkStartUtcMs(startMs);
    setMarkEndUtcMs(endMs);
    return { startMs, endMs };
  };

  const resolveValidatedClipRange = (overrideRange?: {
    startMs: number;
    endMs: number;
  }): {
    startMs: number;
    endMs: number;
    durationSec: number;
    rangeLabel: string;
  } | null => {
    const resolved = overrideRange ?? resolveExportMarks();
    if (!resolved) {
      setClipValidationMsg("Marca el fin de la jugada o elige Últimos 25s");
      return null;
    }
    const clamped = clampUiClipRange(
      resolved.startMs,
      resolved.endMs,
      maxClipSec
    );
    if (clamped.durationSec < 2) {
      setClipValidationMsg(clamped.message || "Rango inválido");
      return null;
    }
    if (clamped.clamped) {
      setMarkEndUtcMs(clamped.endMs);
      setClipValidationMsg(
        clamped.message ||
          `Recortamos a ${maxClipSec} s (máximo permitido)`
      );
    } else {
      setClipValidationMsg(null);
    }
    const check = validateUiClipMarks(clamped.startMs, clamped.endMs, maxClipSec);
    if (!check.ok) {
      setClipValidationMsg(check.message);
      return null;
    }
    const durationSec = Math.max(
      1,
      Math.round((clamped.endMs - clamped.startMs) / 1000)
    );
    const rangeLabel = `${formatClockHms(clamped.startMs, timeZone)} → ${formatClockHms(
      clamped.endMs,
      timeZone
    )}`;
    return {
      startMs: clamped.startMs,
      endMs: clamped.endMs,
      durationSec,
      rangeLabel,
    };
  };

  const upsertSessionClip = (entry: SessionClipEntry) => {
    setSessionClips((prev) => {
      const filtered = prev.filter((c) => {
        if (c.id === entry.id) return false;
        if (
          entry.status !== "saved" &&
          c.status === "saved" &&
          c.startMs != null &&
          c.endMs != null &&
          entry.startMs != null &&
          entry.endMs != null &&
          Math.abs(c.startMs - entry.startMs) < 1000 &&
          Math.abs(c.endMs - entry.endMs) < 1000
        ) {
          return false;
        }
        return true;
      });
      return [entry, ...filtered].slice(0, 8);
    });
  };

  const saveClipToSession = () => {
    const valid = resolveValidatedClipRange();
    if (!valid) return;
    const savedId = `saved-${Math.round(valid.startMs / 1000)}-${Math.round(
      valid.endMs / 1000
    )}`;
    upsertSessionClip({
      id: savedId,
      rangeLabel: valid.rangeLabel,
      durationSec: valid.durationSec,
      fileName: null,
      status: "saved",
      startMs: valid.startMs,
      endMs: valid.endMs,
    });
    setShareFeedback("Clip guardado en la sesión");
    window.setTimeout(() => setShareFeedback(null), 2800);
  };

  const requestClipExport = async (overrideRange?: {
    startMs: number;
    endMs: number;
  }) => {
    if (!assignmentId) return;
    if (clipPhase === "preparing") return;
    const valid = resolveValidatedClipRange(overrideRange);
    if (!valid) return;
    const exportStart = valid.startMs;
    const exportEnd = valid.endMs;
    const rangeLabel = valid.rangeLabel;
    const durationSec = valid.durationSec;
    const exportStartedAt = Date.now();
    setClipPhase("preparing");
    setClipStartedAtMs(exportStartedAt);
    setClipElapsedSec(0);
    setClipJobStatus("queued");
    setClipStageMsg(formatClipProgressMessage(0, "queued"));
    clipFileNameRef.current = null;
    setClipFileName(null);
    setClipJobId(null);
    const origin = mode === "live" ? "live_mark" : "history_mark";

    const res = await createPlayerClip({
      assignmentId,
      startAt: new Date(exportStart).toISOString(),
      endAt: new Date(exportEnd).toISOString(),
      origin,
    });
    if (res.status === "failed" && isPermanentClipJobError(res.errorCode)) {
      setClipPhase("error");
      setClipStageMsg(
        res.message ||
          "Ese tramo no se puede exportar. Recorta el rango e inténtalo de nuevo."
      );
      return;
    }
    if (res.fileName) {
      clipFileNameRef.current = res.fileName;
      setClipFileName(res.fileName);
    }
    if (res.status === "ready" && res.jobId) {
      const took = Math.max(
        1,
        Math.round((Date.now() - exportStartedAt) / 1000)
      );
      setClipJobId(res.jobId);
      setClipPhase("ready");
      setClipStageMsg("Listo para descargar");
      upsertSessionClip({
        id: res.jobId,
        rangeLabel,
        durationSec,
        fileName: res.fileName || null,
        status: "ready",
        startMs: exportStart,
        endMs: exportEnd,
        readyInSec: took,
        startedAtMs: exportStartedAt,
      });
      if (pendingShareOnReadyRef.current) {
        pendingShareOnReadyRef.current = false;
        void executeShareForJob(res.jobId);
      } else {
        void downloadSignedClipJob(res.jobId, res.fileName || undefined);
      }
      return;
    }
    if (res.status === "failed" || res.status === "error" || !res.jobId) {
      pendingShareOnReadyRef.current = false;
      setClipPhase("error");
      setClipStageMsg(
        res.message ||
          (!res.jobId
            ? "No se pudo crear la exportación. Conserva las marcas y reintenta."
            : "No se pudo exportar la jugada")
      );
      return;
    }
    setClipJobId(res.jobId);
    setClipJobStatus(res.jobStatus || "queued");
    upsertSessionClip({
      id: res.jobId,
      rangeLabel,
      durationSec,
      fileName: res.fileName || null,
      status: "preparing",
      startMs: exportStart,
      endMs: exportEnd,
      startedAtMs: exportStartedAt,
      jobStatus: res.jobStatus || "queued",
    });
  };

  const exportSessionClipEntry = (entry: SessionClipEntry) => {
    if (entry.status === "ready" || entry.status === "downloaded") {
      void downloadSignedClipJob(entry.id, entry.fileName);
      return;
    }
    if (entry.status === "saved" && entry.startMs != null && entry.endMs != null) {
      setMarkStartUtcMs(entry.startMs);
      setMarkEndUtcMs(entry.endMs);
      void requestClipExport({ startMs: entry.startMs, endMs: entry.endMs });
    }
  };

  const downloadSignedClipJob = async (
    targetJobId: string,
    fallbackName?: string | null
  ) => {
    if (!targetJobId || clipDownloading) return;
    setClipDownloading(true);
    try {
      // URL firmada con Content-Disposition: attachment — sin fetch()/Blob
      // (en iOS Safari el Blob bloquea la UI; el gestor nativo baja directo).
      const signed = await fetchClipDownloadUrl(targetJobId);
      if (signed?.status === "ready" && signed.downloadUrl) {
        const fileName =
          signed.fileName ||
          fallbackName ||
          clipFileName ||
          "riviera-open-clip.mp4";
        const a = document.createElement("a");
        a.href = signed.downloadUrl;
        a.setAttribute("download", fileName);
        a.rel = "noopener";
        a.target = "_blank";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setSessionClips((prev) =>
          prev.map((c) =>
            c.id === targetJobId
              ? {
                  ...c,
                  status: "downloaded",
                  fileName: signed.fileName || c.fileName,
                }
              : c
          )
        );
        return;
      }
      setClipPhase("error");
      setClipStageMsg(
        signed.message ||
          "El enlace expiró o falló la descarga. Intenta exportar de nuevo."
      );
    } finally {
      setClipDownloading(false);
    }
  };
  downloadSignedClipJobRef.current = downloadSignedClipJob;

  const handleSaveSignedClip = async () => {
    if (!clipJobId) return;
    await downloadSignedClipJob(clipJobId, clipFileName);
  };

  const handleShareClip = async () => {
    if (clipSharing) return;
    if (clipPhase === "ready" && clipJobId) {
      await executeShareForJob(clipJobId);
      return;
    }
    if (markStartUtcMs != null && markEndUtcMs == null) {
      setClipValidationMsg("Marca el fin de la jugada");
      return;
    }
    pendingShareOnReadyRef.current = true;
    if (clipPhase !== "preparing") {
      await requestClipExport();
    }
  };

  // Intervalo visible en Estudio de Clips (bloqueado manualmente o preview en vivo del preset activo)
  const previewEndUtcMs =
    markEndUtcMs ?? (markStartUtcMs != null ? null : liveNowUtcMs);
  const previewStartUtcMs =
    markStartUtcMs ?? (previewEndUtcMs != null ? previewEndUtcMs - clipPresetSec * 1000 : null);
  const displayDurationSec =
    previewStartUtcMs != null && previewEndUtcMs != null
      ? Math.max(0, Math.round((previewEndUtcMs - previewStartUtcMs) / 1000))
      : null;

  const cams = court.cameras || [];
  const newestRecordedDate = useMemo(() => {
    if (!recordedDates) return null;
    const newest = findMostRecentRecordedDate(recordedDates);
    return newest && isPlayerSelectableDate(newest, today) ? newest : null;
  }, [recordedDates, today]);

  const selectedHour = Math.floor(selectedSlotStart / 60);
  const selectedQuarterMin = selectedSlotStart % 60;
  const activeDaypartObj =
    MATCH_DAYPARTS.find((d) => d.id === activeDaypart) || MATCH_DAYPARTS[0];
  const selectedSlotHasCloud = cloudSlotSet.has(selectedSlotStart);

  const matchPlayheadClamped = Math.max(
    activeMatchStartMin,
    Math.min(maxCloudMin, livePlayheadMin)
  );
  const playheadPercent =
    ((matchPlayheadClamped - activeMatchStartMin) / matchTimelineSpan) * 100;

  const latestAvailableSlotMin = useMemo(
    () => pickLatestCloudStart(cloudSlots),
    [cloudSlots]
  );

  const backToScheduleRef = useRef(backToSchedule);
  backToScheduleRef.current = backToSchedule;

  const studioSlotRange = `${minutesToLabel(activeMatchStartMin)}–${minutesToLabel(
    activeMatchEndMin
  )}`;
  const scheduleSummaryForHeader = useMemo(
    () =>
      summarizeMatchWindow({
        startMin: selectedSlotStart,
        durationMin: matchDurationMin,
        cloudSlots,
        coverage,
      }),
    [selectedSlotStart, matchDurationMin, cloudSlots, coverage]
  );

  let headerStatusLabel = "Disponible en nube";
  let headerStatusTone: "ready" | "warn" | "idle" = "ready";
  if (mode === "live" && liveReceiving) {
    headerStatusLabel = "En vivo";
    headerStatusTone = "ready";
  } else if (liveOfflineFallback) {
    headerStatusLabel =
      replaySession === "watch"
        ? "Modo replay · En vivo offline"
        : "En vivo offline";
    headerStatusTone = "warn";
  } else if (replaySession === "watch") {
    if (preparingHist) {
      headerStatusLabel = "Cargando partido…";
      headerStatusTone = "warn";
    } else if (mode === "live") {
      headerStatusLabel = "Conectando en vivo…";
      headerStatusTone = "warn";
    } else {
      headerStatusLabel = "Replay en nube";
      headerStatusTone = "ready";
    }
  } else if (coverageStatus === "connector_offline" && cloudSlots.length === 0) {
    headerStatusLabel = "Puente desconectado";
    headerStatusTone = "warn";
  } else if (coverageStatus === "searching" || coverageStatus === "pending") {
    headerStatusLabel = "Consultando horarios…";
    headerStatusTone = "warn";
  } else if (scheduleSummaryForHeader.allCloudReady) {
    headerStatusLabel = "Disponible en nube";
    headerStatusTone = "ready";
  } else {
    headerStatusLabel = "Sin grabación";
    headerStatusTone = "idle";
  }

  useEffect(() => {
    if (!onStudioChromeChange) return;
    onStudioChromeChange({
      session: replaySession,
      slotRange: studioSlotRange,
      statusLabel: headerStatusLabel,
      statusTone: headerStatusTone,
      onBackToSchedule: () => backToScheduleRef.current(),
    });
  }, [
    onStudioChromeChange,
    replaySession,
    studioSlotRange,
    headerStatusLabel,
    headerStatusTone,
  ]);

  useEffect(() => {
    return () => {
      onStudioChromeChange?.(null);
    };
  }, [onStudioChromeChange]);

  return (
    <section className="rcam-player rcam-player--court" aria-label="Cancha">
      {!hasGlobalHeader ? (
        <div className="rcam-studio-topbar">
          <div className="rcam-studio-topbar__left">
            {replaySession === "watch" ? (
              <button
                type="button"
                className="rcam-back"
                onClick={backToSchedule}
              >
                ← Cambiar horario
              </button>
            ) : (
              <button type="button" className="rcam-back" onClick={onBack}>
                ← Canchas
              </button>
            )}
            <p className="rcam-breadcrumb">
              <span>{club.name}</span>
              <span aria-hidden="true"> · </span>
              <strong>{court.name}</strong>
              {replaySession === "watch" && mode === "live" && camera ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{camera.angleLabel || camera.name}</span>
                </>
              ) : replaySession === "watch" || replaySession === "schedule" ? (
                <>
                  <span className="rcam-breadcrumb__break" aria-hidden="true">
                    {" "}
                    ·{" "}
                  </span>
                  <span className="rcam-breadcrumb__slot rcam-tabular">
                    {minutesToLabel(activeMatchStartMin)}–{minutesToLabel(activeMatchEndMin)}
                  </span>
                </>
              ) : null}
            </p>
          </div>

          <div className="rcam-studio-topbar__right">
            {replaySession === "watch" && cams.length > 1 && onAngleChange ? (
              <div
                className="rcam-angle-switch"
                role="group"
                aria-label="Ángulo de cámara"
              >
                {cams.map((c) =>
                  c.assignmentId ? (
                    <button
                      key={c.assignmentId}
                      type="button"
                      className={`rcam-angle-switch__btn${
                        c.assignmentId === assignmentId ? " is-active" : ""
                      }`}
                      aria-pressed={c.assignmentId === assignmentId}
                      onClick={() => handleSwitchAngle(c.assignmentId as string)}
                    >
                      {c.angleLabel || c.name}
                    </button>
                  ) : null
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : replaySession === "watch" && cams.length > 1 && onAngleChange ? (
        <div className="rcam-watch-subbar">
          <div
            className="rcam-angle-switch"
            role="group"
            aria-label="Ángulo de cámara"
          >
            {cams.map((c) =>
              c.assignmentId ? (
                <button
                  key={c.assignmentId}
                  type="button"
                  className={`rcam-angle-switch__btn${
                    c.assignmentId === assignmentId ? " is-active" : ""
                  }`}
                  aria-pressed={c.assignmentId === assignmentId}
                  onClick={() => handleSwitchAngle(c.assignmentId as string)}
                >
                  {c.angleLabel || c.name}
                </button>
              ) : null
            )}
          </div>
        </div>
      ) : null}

      {replaySession === "schedule" ? (
        (() => {
          const isSearchingTurn =
            (coverageStatus === "searching" || coverageStatus === "pending") &&
            matchSummary.cloudReadyCount === 0;
          const hasFullCloudRange = matchSummary.allCloudReady;
          const hasAnyCloud = matchSummary.cloudReadyCount > 0;
          const bestCloudDuration = longestFullCloudMatchDuration({
            startMin: selectedSlotStart,
            cloudSlots,
            coverage,
          });
          const canConfirmMatch = Boolean(
            assignmentId && camera?.offersDvr && hasFullCloudRange
          );
          const canConfirmShorter =
            !canConfirmMatch &&
            bestCloudDuration != null &&
            bestCloudDuration !== matchDurationMin;
          const dateChipLabel =
            selectedDate === yesterday ? "Ayer" : "Hoy";
          const dayHasNoRecordings =
            cloudSlots.length === 0 &&
            ((recordedDates != null && !recordedDates.includes(selectedDate)) ||
              coverageStatus === "gap");

          const emptyReason =
            coverageStatus === "connector_offline" && cloudSlots.length === 0
              ? "Puente del club desconectado · Sin acceso al horario"
              : coverageStatus === "error"
                ? coverageMessage || "No se pudo verificar la disponibilidad"
                : dayHasNoRecordings
                  ? "Sin grabaciones disponibles para este día"
                  : "No disponible";

          let summaryDetail = "";
          if (isSearchingTurn) {
            summaryDetail = "Consultando horarios disponibles…";
          } else if (hasFullCloudRange) {
            summaryDetail =
              matchSummary.totalBlocks > 1
                ? `${matchSummary.cloudReadyCount}/${matchSummary.totalBlocks} bloques disponibles en la nube`
                : "Listo para ver";
          } else if (hasAnyCloud) {
            summaryDetail = "No disponible";
          } else {
            summaryDetail = emptyReason;
          }

          const previewBadgeLabel = isSearchingTurn
            ? "Buscando horario…"
            : hasFullCloudRange
              ? "Disponible"
              : "No disponible";

          const confirmSelectedMatch = (durationOverride?: MatchDurationMin) => {
            const duration = durationOverride ?? matchDurationMin;
            const summaryForConfirm =
              duration === matchDurationMin
                ? matchSummary
                : summarizeMatchWindow({
                    startMin: selectedSlotStart,
                    durationMin: duration,
                    cloudSlots,
                    coverage,
                  });
            if (!assignmentId || !camera?.offersDvr || !summaryForConfirm.allCloudReady) {
              return;
            }
            const targetMin = selectedSlotStart;
            const targetKey = r2KeyForMinute(targetMin);
            if (!targetKey) return;
            if (duration !== matchDurationMin) {
              updateMatchDurationMin(duration);
            }
            setMode("history");
            setActiveMatchStartMin(selectedSlotStart);
            confirmedWatchKeyRef.current = `${assignmentId}|${selectedDate}|${targetMin}|${duration}`;
            onConfirmReplay?.({
              date: selectedDate,
              minutes: targetMin,
              durationMin: duration,
            });
            startReplayAt(targetMin, targetKey, {
              preserveMatchWindow: true,
            });
          };

          const scheduleShowsLive = mode === "live";
          const liveClockLabel = formatLongCivilDate(today);

          return (
            <div className="rcam-match-schedule" aria-label="Elige tu partido">
              <div className="rcam-match-schedule__card rcam-match-schedule__card--selector">
                <div className="rcam-match-schedule__head">
                  <div className="rcam-match-schedule__head-copy">
                    <p className="rcam-match-schedule__eyebrow">
                      Riviera Cam · Replay Studio
                    </p>
                    <h2 className="rcam-match-schedule__title">
                      ¿A qué hora jugaste?
                    </h2>
                    <p className="rcam-match-schedule__lead">
                      Elige fecha, inicio y duración.
                    </p>
                  </div>

                  <div className="rcam-match-schedule__context">
                    {cams.length > 1 && onAngleChange ? (
                      <div
                        className="rcam-angle-switch rcam-match-schedule__angles"
                        role="group"
                        aria-label="Ángulo de cámara"
                      >
                        {cams.map((c) =>
                          c.assignmentId ? (
                            <button
                              key={c.assignmentId}
                              type="button"
                              className={`rcam-angle-switch__btn${
                                c.assignmentId === assignmentId ? " is-active" : ""
                              }`}
                              aria-pressed={c.assignmentId === assignmentId}
                              onClick={() =>
                                handleSwitchAngle(c.assignmentId as string)
                              }
                            >
                              {c.angleLabel || c.name}
                            </button>
                          ) : null
                        )}
                      </div>
                    ) : null}

                    {camera?.offersLive ? (
                      <div
                        className="rcam-mode-switch"
                        role="group"
                        aria-label="Modo de visualización"
                      >
                        <button
                          type="button"
                          className={`rcam-mode-btn rcam-mode-btn--live${
                            mode === "live" ? " is-active" : ""
                          }`}
                          aria-pressed={mode === "live"}
                          onClick={() => goLive({ scroll: true })}
                        >
                          <span className="rcam-status-dot" aria-hidden="true" />
                          <span>En vivo</span>
                        </button>
                        <button
                          type="button"
                          className={`rcam-mode-btn${
                            mode === "history" ? " is-active" : ""
                          }`}
                          aria-pressed={mode === "history"}
                          onClick={() => pickDate(selectedDate)}
                        >
                          <span>Grabación pasada</span>
                        </button>
                      </div>
                    ) : null}

                    <div className="rcam-date-chips" role="group" aria-label="Fecha">
                      <button
                        type="button"
                        className={`rcam-pill${
                          mode === "history" && selectedDate === today
                            ? " rcam-pill--active"
                            : ""
                        }`}
                        aria-pressed={mode === "history" && selectedDate === today}
                        onClick={() => pickDate(today)}
                      >
                        Hoy
                      </button>
                      <button
                        type="button"
                        className={`rcam-pill${
                          mode === "history" && selectedDate === yesterday
                            ? " rcam-pill--active"
                            : ""
                        }`}
                        aria-pressed={
                          mode === "history" && selectedDate === yesterday
                        }
                        onClick={() => pickDate(yesterday)}
                      >
                        Ayer
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rcam-wheel-box" aria-label="Selector de hora de inicio">
                  <div className="rcam-dayparts" role="group" aria-label="Franja horaria">
                    {MATCH_DAYPARTS.map((dp) => {
                      const isActive = activeDaypart === dp.id;
                      return (
                        <button
                          key={dp.id}
                          type="button"
                          className={`rcam-daypart-btn${isActive ? " is-active" : ""}`}
                          aria-pressed={isActive}
                          onClick={() => handleSelectDaypart(dp.id)}
                        >
                          <span>{dp.label}</span>
                          <span className="rcam-daypart-btn__range rcam-tabular">
                            {dp.rangeLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="rcam-wheel-readout">
                    <button
                      type="button"
                      className="rcam-wheel-step rcam-tabular"
                      aria-label="Restar 15 minutos"
                      disabled={
                        !cloudSlots.some(
                          (s) =>
                            Boolean(s.r2Key) &&
                            clampAuthorizedSlotStart(s.startMin) < selectedSlotStart
                        )
                      }
                      onClick={() => stepScheduleByCloud(-1)}
                    >
                      −15m
                    </button>
                    <div className="rcam-wheel-display">
                      <span className="rcam-wheel-time rcam-tabular">
                        {minutesToLabel(selectedSlotStart)}
                      </span>
                      <span
                        className={`rcam-wheel-state${
                          selectedSlotHasCloud ? " is-cloud" : ""
                        }`}
                      >
                        <span className="rcam-status-dot" aria-hidden="true" />
                        {selectedSlotHasCloud
                          ? "Disponible"
                          : isSearchingTurn
                            ? "Buscando…"
                            : "No disponible"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="rcam-wheel-step rcam-tabular"
                      aria-label="Sumar 15 minutos"
                      disabled={
                        !cloudSlots.some(
                          (s) =>
                            Boolean(s.r2Key) &&
                            clampAuthorizedSlotStart(s.startMin) > selectedSlotStart
                        )
                      }
                      onClick={() => stepScheduleByCloud(1)}
                    >
                      +15m
                    </button>
                  </div>

                  <div className="rcam-wheel-rows">
                    <div className="rcam-wheel-group">
                      <span className="rcam-wheel-group__label">Hora</span>
                      <div className="rcam-wheel-hours" role="group" aria-label="Hora de inicio">
                        {activeDaypartObj.hours.map((h) => {
                          const isSelected = selectedHour === h;
                          const hasCloud = cloudHourSet.has(h);
                          return (
                            <button
                              key={h}
                              type="button"
                              className={`rcam-wheel-pill rcam-tabular${
                                isSelected ? " is-active" : ""
                              }${hasCloud ? " has-cloud" : " is-disabled"}`}
                              aria-pressed={isSelected}
                              aria-disabled={!hasCloud}
                              disabled={!hasCloud}
                              onClick={() => {
                                if (!hasCloud) return;
                                const keepQuarter = h * 60 + selectedQuarterMin;
                                if (cloudSlotSet.has(keepQuarter)) {
                                  selectScheduleMinutes(keepQuarter);
                                  return;
                                }
                                const firstCloudInHour = cloudSlots
                                  .filter(
                                    (s) =>
                                      Boolean(s.r2Key) &&
                                      Math.floor(clampAuthorizedSlotStart(s.startMin) / 60) ===
                                      h
                                  )
                                  .sort((a, b) => a.startMin - b.startMin)[0];
                                if (firstCloudInHour) {
                                  selectScheduleMinutes(firstCloudInHour.startMin);
                                }
                              }}
                            >
                              <span>{String(h).padStart(2, "0")}</span>
                              {hasCloud ? (
                                <span className="rcam-wheel-dot" aria-hidden="true" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rcam-wheel-group">
                      <span className="rcam-wheel-group__label">Minutos</span>
                      <div className="rcam-wheel-mins" role="group" aria-label="Minutos de inicio">
                        {MATCH_QUARTER_MINUTES.map((m) => {
                          const slotMin = selectedHour * 60 + m;
                          const isSelected = selectedQuarterMin === m;
                          const hasCloud = cloudSlotSet.has(slotMin);
                          return (
                            <button
                              key={m}
                              type="button"
                              className={`rcam-wheel-pill rcam-tabular${
                                isSelected ? " is-active" : ""
                              }${hasCloud ? " has-cloud" : " is-disabled"}`}
                              aria-pressed={isSelected}
                              aria-disabled={!hasCloud}
                              disabled={!hasCloud}
                              onClick={() => {
                                if (!hasCloud) return;
                                selectScheduleMinutes(slotMin);
                              }}
                            >
                              <span>:{String(m).padStart(2, "0")}</span>
                              {hasCloud ? (
                                <span className="rcam-wheel-dot" aria-hidden="true" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rcam-duration-row">
                  <span className="rcam-wheel-group__label">Duración del partido</span>
                  <div className="rcam-duration-group" role="group" aria-label="Duración del partido">
                    {MATCH_DURATIONS.map((dur) => {
                      const isActive = matchDurationMin === dur;
                      return (
                        <button
                          key={dur}
                          type="button"
                          className={`rcam-duration-btn rcam-tabular${
                            isActive ? " is-active" : ""
                          }`}
                          aria-pressed={isActive}
                          onClick={() => updateMatchDurationMin(dur)}
                        >
                          {dur} min
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rcam-match-summary" role="status">
                  <span
                    className={`rcam-match-summary__dot${
                      hasFullCloudRange ? " is-cloud" : ""
                    }`}
                    aria-hidden="true"
                  />
                  <span className="rcam-match-summary__text rcam-tabular">
                    <strong>
                      {matchSummary.startLabel} → {matchSummary.endLabel}
                    </strong>{" "}
                    ({matchSummary.actualDurationMin} min) · {summaryDetail}
                  </span>
                </div>

                {gapNotice ? (
                  <p className="rcam-cta__msg" role="status">
                    {gapNotice}
                  </p>
                ) : null}

                <div className="rcam-match-schedule__actions">
                  <button
                    type="button"
                    className="rcam__btn rcam__btn--primary rcam-match-schedule__cta"
                    onClick={() => confirmSelectedMatch()}
                    disabled={!canConfirmMatch}
                  >
                    {canConfirmMatch ? (
                      <>
                        <span>
                          Cargar partido ({matchSummary.startLabel} –{" "}
                          {matchSummary.endLabel})
                        </span>
                        <span aria-hidden="true">→</span>
                      </>
                    ) : (
                      <span>Horario sin grabación disponible</span>
                    )}
                  </button>
                </div>
              </div>

              <aside
                ref={studioPreviewRef}
                className={`rcam-studio-preview${
                  scheduleShowsLive ? " rcam-studio-preview--live" : ""
                }`}
                aria-label={
                  scheduleShowsLive
                    ? "Transmisión en vivo"
                    : "Vista previa del escenario"
                }
              >
                <div className="rcam-studio-preview__stage">
                  {scheduleShowsLive ? (
                    <>
                      <div className="rcam-studio-preview__top">
                        <span className="rcam-studio-preview__venue rcam-tabular">
                          {club.name} · {court.name}
                        </span>
                        <span className="rcam-studio-preview__live-tag">
                          <span className="rcam-status-dot" aria-hidden="true" />
                          EN VIVO
                        </span>
                        <span className="rcam-studio-preview__date rcam-studio-preview__date--live rcam-tabular">
                          {liveClockLabel}
                        </span>
                      </div>
                      {liveUi.phase === "live" ? (
                        <div className="rcam-studio-preview__live">
                          <RivieraCamLivePlayer
                            ref={liveVideoRef}
                            hlsUrl={liveUi.hlsUrl}
                            webrtcUrl={liveUi.webrtcUrl}
                            onReceivingChange={setLiveReceiving}
                            onFatal={markLiveStreamFatal}
                            showBrandWatermark
                            unavailableMessage="Transmisión en vivo no disponible en este momento"
                          />
                          <div className="rcam-studio-preview__live-controls">
                            <button
                              type="button"
                              className="rcam-studio-preview__ctrl"
                              aria-label={muted ? "Activar sonido" : "Silenciar"}
                              onClick={() => {
                                const next = !muted;
                                setMuted(next);
                                mutedPrefRef.current = next;
                                const v = liveVideoRef.current;
                                if (v) v.muted = next;
                              }}
                            >
                              <TablerIcon
                                name={muted ? "volume-off" : "volume"}
                                size={16}
                              />
                            </button>
                            <button
                              type="button"
                              className="rcam-studio-preview__ctrl"
                              aria-label="Pantalla completa"
                              onClick={() => {
                                const stage = stageRef.current;
                                const frame = liveVideoRef.current?.parentElement;
                                const el = frame || stage;
                                if (!el) return;
                                if (document.fullscreenElement) {
                                  void document.exitFullscreen?.();
                                  return;
                                }
                                void el.requestFullscreen?.();
                              }}
                            >
                              <TablerIcon name="maximize" size={16} />
                            </button>
                          </div>
                        </div>
                      ) : liveUi.phase === "blocked" ? (
                        <div className="rcam-empty-stage" role="status">
                          <span className="rcam-empty-stage__icon" aria-hidden="true">
                            <TablerIcon name="wifi-off" size={22} />
                          </span>
                          <p className="rcam-empty-stage__title">
                            Transmisión en vivo no disponible
                          </p>
                          <p className="rcam-empty-stage__desc">
                            {liveUi.message ||
                              "No fue posible conectar con el flujo en vivo de esta cancha."}
                          </p>
                          {assignmentId ? (
                            <div className="rcam-empty-stage__actions">
                              <button
                                type="button"
                                className="rcam__btn rcam__btn--secondary"
                                onClick={() => {
                                  const id = assignmentId;
                                  setLiveUi({ phase: "loading" });
                                  void loadLiveSession(id).then((live) => {
                                    if (live.status === "live") {
                                      setLiveUi({
                                        phase: "live",
                                        hlsUrl: live.hlsUrl,
                                        webrtcUrl: live.webrtcUrl || null,
                                        latencyMs: live.latencyMs,
                                        maxClipSec: live.maxClipSec,
                                        clipWindow: live.clipWindow || null,
                                      });
                                    } else {
                                      setLiveUi({
                                        phase: "blocked",
                                        message:
                                          live.message ||
                                          "Transmisión en vivo no disponible en este momento",
                                        maxClipSec: live.maxClipSec,
                                      });
                                    }
                                  });
                                }}
                              >
                                <TablerIcon name="refresh" size={16} />
                                <span>Reintentar conexión</span>
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="rcam-empty-stage" role="status">
                          <span className="rcam-spinner" aria-hidden="true" />
                          <p className="rcam-empty-stage__title">
                            Conectando al directo…
                          </p>
                          <p className="rcam-empty-stage__desc">
                            Estableciendo señal de video con la cancha.
                          </p>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div
                        className="rcam-studio-preview__grid"
                        aria-hidden="true"
                      />
                      <div className="rcam-studio-preview__top">
                        <span className="rcam-studio-preview__venue rcam-tabular">
                          {club.name} · {court.name} · {matchSummary.startLabel}–
                          {matchSummary.endLabel}
                        </span>
                        {liveOfflineFallback ? (
                          <span className="rcam-studio-preview__offline-pill">
                            En vivo fuera de línea
                          </span>
                        ) : null}
                        <span className="rcam-studio-preview__date rcam-tabular">
                          {formatLongCivilDate(selectedDate)}
                        </span>
                      </div>

                      {hasFullCloudRange ? (
                        <div className="rcam-studio-preview__center">
                          <span className="rcam-studio-preview__pill is-cloud">
                            <span className="rcam-status-dot" aria-hidden="true" />
                            Disponible
                          </span>
                          <p className="rcam-studio-preview__clock rcam-tabular">
                            {matchSummary.startLabel} – {matchSummary.endLabel}
                          </p>
                          <p className="rcam-studio-preview__meta rcam-tabular">
                            {matchSummary.actualDurationMin} min ·{" "}
                            {matchSummary.cloudReadyCount}/{matchSummary.totalBlocks}{" "}
                            bloques en la nube
                          </p>
                        </div>
                      ) : (
                        (() => {
                          const isNetworkOrOffline =
                            (coverageStatus === "connector_offline" &&
                              cloudSlots.length === 0) ||
                            coverageStatus === "error" ||
                            (liveOfflineFallback &&
                              liveOfflineBadgeKind === "none" &&
                              cloudSlots.length === 0);
                          const emptyTitle =
                            liveOfflineFallback &&
                            liveOfflineBadgeKind === "none" &&
                            cloudSlots.length === 0
                              ? "En vivo fuera de línea · Sin grabaciones recientes"
                              : isSearchingTurn
                                ? "Consultando grabaciones…"
                                : coverageStatus === "connector_offline" &&
                                    cloudSlots.length === 0
                                  ? "Puente del club desconectado"
                                  : coverageStatus === "error"
                                    ? "No se pudo verificar la conexión"
                                    : hasAnyCloud
                                      ? "Grabación parcial en este horario"
                                      : dayHasNoRecordings
                                        ? "Sin grabaciones en este día"
                                        : "Horario sin grabación disponible";
                          const emptyDesc = isSearchingTurn
                            ? "Verificando los bloques disponibles de esta cancha en la nube."
                            : coverageStatus === "connector_offline" &&
                                cloudSlots.length === 0
                              ? "El enlace local de la cancha está fuera de línea en este momento."
                              : coverageStatus === "error"
                                ? coverageMessage ||
                                  "Error al consultar el inventario de grabaciones."
                                : hasAnyCloud && bestCloudDuration != null
                                  ? `Solo hay ${bestCloudDuration} min completos desde las ${matchSummary.startLabel} (${matchSummary.cloudReadyCount}/${matchSummary.totalBlocks} bloques).`
                                  : hasAnyCloud
                                    ? `Solo ${matchSummary.cloudReadyCount}/${matchSummary.totalBlocks} bloques subidos para ${matchSummary.startLabel}–${matchSummary.endLabel}.`
                                    : `No encontramos bloques listos para ${matchSummary.startLabel}–${matchSummary.endLabel}.`;
                          const canJumpSlot =
                            latestAvailableSlotMin != null &&
                            latestAvailableSlotMin !== selectedSlotStart;
                          const canJumpDate =
                            newestRecordedDate != null &&
                            newestRecordedDate !== selectedDate;
                          return (
                            <div className="rcam-empty-stage" role="status">
                              {isSearchingTurn ? (
                                <span className="rcam-spinner" aria-hidden="true" />
                              ) : (
                                <span
                                  className="rcam-empty-stage__icon"
                                  aria-hidden="true"
                                >
                                  <TablerIcon
                                    name={
                                      isNetworkOrOffline ? "wifi-off" : "video-off"
                                    }
                                    size={22}
                                  />
                                </span>
                              )}
                              <p className="rcam-empty-stage__title">
                                {emptyTitle}
                              </p>
                              <p className="rcam-empty-stage__desc rcam-tabular">
                                {emptyDesc}
                              </p>
                              {!isSearchingTurn ? (
                                <div className="rcam-empty-stage__actions">
                                  {canConfirmShorter && bestCloudDuration != null ? (
                                    <button
                                      type="button"
                                      className="rcam__btn rcam__btn--secondary"
                                      onClick={() =>
                                        updateMatchDurationMin(bestCloudDuration)
                                      }
                                    >
                                      Ajustar a {bestCloudDuration} min disponibles
                                    </button>
                                  ) : canJumpSlot && latestAvailableSlotMin != null ? (
                                    <button
                                      type="button"
                                      className="rcam__btn rcam__btn--secondary"
                                      onClick={() =>
                                        selectScheduleMinutes(latestAvailableSlotMin)
                                      }
                                    >
                                      Ir al último horario disponible
                                    </button>
                                  ) : canJumpDate && newestRecordedDate ? (
                                    <button
                                      type="button"
                                      className="rcam__btn rcam__btn--secondary"
                                      onClick={() => pickDate(newestRecordedDate)}
                                    >
                                      Ir al último horario disponible
                                    </button>
                                  ) : isNetworkOrOffline ? (
                                    <button
                                      type="button"
                                      className="rcam__btn rcam__btn--secondary"
                                      onClick={() => {
                                        setCoverageRetryKey((k) => k + 1);
                                        if (liveOfflineFallback) {
                                          goLive();
                                        }
                                      }}
                                    >
                                      <TablerIcon name="refresh" size={16} />
                                      <span>Reintentar conexión</span>
                                    </button>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })()
                      )}

                      <div className="rcam-stage-watermark" aria-hidden="true">
                        <img
                          src="/logo-riviera.png"
                          alt=""
                          className="rcam-stage-watermark__logo"
                        />
                        <div className="rcam-stage-watermark__text">
                          <span className="rcam-stage-watermark__brand">
                            Vive los mejores puntos
                          </span>
                          <span className="rcam-stage-watermark__sub">
                            en Riviera Open
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <div className="rcam-studio-preview__bar">
                  <div className="rcam-studio-preview__cap">
                    <TablerIcon name="player-track-next" size={16} />
                    <div>
                      <strong>Reproducción continua</strong>
                      <span>Turnos enlazados 0.5x – 2x</span>
                    </div>
                  </div>
                  <div className="rcam-studio-preview__cap">
                    <TablerIcon name="movie" size={16} />
                    <div>
                      <strong>Clips HD en 1 toque</strong>
                      <span>Últimos 15s, 25s o 45s en MP4</span>
                    </div>
                  </div>
                  <div className="rcam-studio-preview__cap">
                    <TablerIcon name="sparkles" size={16} />
                    <div>
                      <strong>Sello Broadcast</strong>
                      <span>Marca de agua Riviera Cam HD</span>
                    </div>
                  </div>
                </div>
              </aside>

              <div
                className={`rcam-mobile-bar${
                  scheduleShowsLive ? " rcam-mobile-bar--live" : ""
                }`}
                role="region"
                aria-label="Resumen de partido"
              >
                {scheduleShowsLive ? (
                  <button
                    type="button"
                    className="rcam-mobile-bar__summary rcam-mobile-bar__summary--tap rcam-tabular"
                    aria-label="Ir a la transmisión en vivo"
                    onClick={() => goLive({ scroll: true })}
                  >
                    <span className="rcam-mobile-bar__label">
                      {club.name} · {court.name}
                    </span>
                    <span className="rcam-mobile-bar__state is-live">
                      <span className="rcam-status-dot" aria-hidden="true" />
                      <span>En vivo · Tiempo real</span>
                    </span>
                  </button>
                ) : (
                  <>
                    <div className="rcam-mobile-bar__summary rcam-tabular">
                      <span className="rcam-mobile-bar__label">
                        {dateChipLabel} · {matchSummary.startLabel} –{" "}
                        {matchSummary.endLabel}
                      </span>
                      <span
                        className={`rcam-mobile-bar__state${
                          hasFullCloudRange ? " is-cloud" : ""
                        }`}
                      >
                        <span className="rcam-status-dot" aria-hidden="true" />
                        <span>
                          {previewBadgeLabel} · {matchSummary.actualDurationMin}{" "}
                          min
                        </span>
                      </span>
                    </div>
                    <div className="rcam-mobile-bar__actions">
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--primary rcam-mobile-bar__cta"
                        aria-label={`Ver partido ${matchSummary.startLabel} a ${matchSummary.endLabel}`}
                        onClick={() => confirmSelectedMatch()}
                        disabled={!canConfirmMatch}
                      >
                        <span>
                          {canConfirmMatch ? "Ver partido →" : "No disponible"}
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })()
      ) : (
        <div className="rcam-watch-layout">
          <div className="rcam-watch-primary">
          <div
            className={`rcam-player__stage${
              expandedPlayback ? " rcam-player__stage--expanded" : ""
            }`}
            ref={stageRef}
            onClick={handleStageClick}
          >
            {showingLiveVideo && replaySession === "watch" ? (
              <RivieraCamLivePlayer
                ref={liveVideoRef}
                hlsUrl={liveUi.phase === "live" ? liveUi.hlsUrl : ""}
                webrtcUrl={
                  liveUi.phase === "live" ? liveUi.webrtcUrl : null
                }
                onReceivingChange={setLiveReceiving}
                onFatal={markLiveStreamFatal}
                onSeekableUpdate={() =>
                  syncVideoMediaMetrics(liveVideoRef.current, "live")
                }
                onSeeking={(e) => handleVideoSeekingGuard(e, "live")}
                showBrandWatermark
                unavailableMessage="Transmisión en vivo no disponible en este momento"
              />
            ) : null}

            {showingHistVideo ? (
              <div className="rcam-player__frame rcam-player__frame--video">
                <video
                  ref={histVideoRef}
                  className="rcam-player__video"
                  aria-label="Grabación histórica"
                  playsInline
                  muted={muted}
                  preload="auto"
                  controls={false}
                  onLoadedMetadata={(e) => {
                    syncVideoMediaMetrics(e.currentTarget, "history");
                    const targetRate =
                      pendingAutoPlayRateRef.current ?? playbackRateRef.current;
                    pendingAutoPlayRateRef.current = null;
                    e.currentTarget.playbackRate = targetRate;
                    e.currentTarget.muted = mutedPrefRef.current;
                    const applySeek = (offsetSec: number) => {
                      if (!Number.isFinite(offsetSec) || offsetSec < 0) return;
                      seekTo(offsetSec);
                    };
                    if (
                      pendingSwitchUtcRef.current != null &&
                      histWindowStartMs != null
                    ) {
                      const offsetSec =
                        (pendingSwitchUtcRef.current - histWindowStartMs) /
                        1000;
                      pendingSwitchUtcRef.current = null;
                      applySeek(offsetSec);
                    } else if (pendingSeekSecRef.current != null) {
                      applySeek(pendingSeekSecRef.current);
                      pendingSeekSecRef.current = null;
                    }
                    if (e.currentTarget.readyState >= 2) {
                      setHistVideoReady(true);
                      setPrepMessage(null);
                    }
                    void e.currentTarget.play().catch(() => setPaused(true));
                  }}
                  onDurationChange={(e) =>
                    syncVideoMediaMetrics(e.currentTarget, "history")
                  }
                  onProgress={(e) =>
                    syncVideoMediaMetrics(e.currentTarget, "history")
                  }
                  onTimeUpdate={(e) =>
                    syncVideoMediaMetrics(e.currentTarget, "history")
                  }
                  onSeeking={(e) => handleVideoSeekingGuard(e, "history")}
                  onSeeked={(e) =>
                    syncVideoMediaMetrics(e.currentTarget, "history")
                  }
                  onLoadedData={(e) => {
                    syncVideoMediaMetrics(e.currentTarget, "history");
                    if (e.currentTarget.readyState >= 2) {
                      setHistVideoReady(true);
                      setPrepMessage(null);
                    }
                  }}
                  onCanPlay={() => {
                    setHistVideoReady(true);
                    setPrepMessage(null);
                  }}
                  onPlaying={(e) => {
                    setHistVideoReady(true);
                    setPrepMessage(null);
                    setPaused(false);
                    detectMissingAudioTrack(e.currentTarget);
                  }}
                  onPlay={(e) => {
                    e.currentTarget.playbackRate = playbackRateRef.current;
                    e.currentTarget.muted = mutedPrefRef.current;
                    setPaused(false);
                    detectMissingAudioTrack(e.currentTarget);
                  }}
                  onPause={() => setPaused(true)}
                  onError={(e) => {
                    const code = e.currentTarget.error?.code;
                    setHistVideoError(
                      code != null
                        ? `No se pudo reproducir (error ${code})`
                        : "No se pudo reproducir el video"
                    );
                    setPrepMessage(null);
                    setPrepCanRetry(true);
                  }}
                />
                {!histVideoReady && !histVideoError ? (
                  <div
                    className="rcam-player__video-loading"
                    aria-live="polite"
                  >
                    Cargando replay…
                  </div>
                ) : null}
                {histVideoError ? (
                  <div className="rcam-player__video-error" role="alert">
                    <p>{histVideoError}</p>
                    <button
                      type="button"
                      className="rcam__btn rcam__btn--primary"
                      onClick={watchRecording}
                    >
                      Reintentar
                    </button>
                  </div>
                ) : null}
                <div className="rcam-stage-watermark" aria-hidden="true">
                  <img
                    src="/logo-riviera.png"
                    alt=""
                    className="rcam-stage-watermark__logo"
                  />
                  <div className="rcam-stage-watermark__text">
                    <span className="rcam-stage-watermark__brand">
                      Vive los mejores puntos
                    </span>
                    <span className="rcam-stage-watermark__sub">
                      en Riviera Open
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            {!showingLiveVideo && !showingHistVideo ? (
              <div className="rcam-player__frame rcam-player__frame--status">
                <div className="rcam-stage-loader" role="status">
                  <div className="rcam-stage-loader__badge">
                    <span className="rcam-status-dot" aria-hidden="true" />
                    {preparingHist ? "Cargando partido" : "Replay Studio"}
                  </div>
                  <div className="rcam-stage-loader__head">
                    <span className="rcam-spinner" aria-hidden="true" />
                    <p className="rcam-player__pending-title">
                      {prepMessage || "Preparando el tramo seleccionado…"}
                    </p>
                  </div>
                  {preparingHist ? (
                    <div
                      className="rcam-stage-loader__track"
                      aria-hidden="true"
                    >
                      <span
                        className="rcam-stage-loader__fill"
                        style={{ width: `${Math.max(8, prepProgress)}%` }}
                      />
                    </div>
                  ) : null}
                  {prepCanRetry ? (
                    <div className="rcam-stage-loader__actions">
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--primary"
                        onClick={watchRecording}
                      >
                        Reintentar
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {doubleTapFeedback ? (
              <div
                key={doubleTapFeedback.key}
                className={`rcam-stage-seek-pill rcam-stage-seek-pill--${doubleTapFeedback.side}`}
                aria-hidden="true"
              >
                {doubleTapFeedback.label}
              </div>
            ) : null}

            {needsUnmuteGesture && showingHistVideo ? (
              <button
                type="button"
                className="rcam-unmute-fab"
                onClick={(e) => {
                  e.stopPropagation();
                  activateSound();
                }}
              >
                Activar sonido
              </button>
            ) : null}

            {isAnyFullscreen ? (
              <button
                type="button"
                className="rcam-expanded-exit"
                onClick={(e) => {
                  e.stopPropagation();
                  exitExpandedPlayback();
                }}
              >
                Salir de pantalla completa
              </button>
            ) : null}
          </div>

          {audioTrackMissing && showingHistVideo ? (
            <p className="rcam-cta__msg" role="status">
              Este archivo en la nube no trae audio. Regenera el bloque o
              descarga un clip nuevo cuando haya sonido disponible.
            </p>
          ) : null}

          <div className="rcam-transport-dock">
          <div className="rcam-hud" aria-label="Controles de reproducción">
            <div className="rcam-hud__row rcam-hud__row--primary">
              <div className="rcam-hud__transport">
                <button
                  type="button"
                  className="rcam-ctrl rcam-ctrl--main"
                  onClick={togglePlay}
                  disabled={
                    mode === "live"
                      ? liveUi.phase !== "live" || (!liveReceiving && !paused)
                      : !histUrl
                  }
                >
                  <TablerIcon
                    name={paused ? "player-play" : "player-pause"}
                    size={16}
                  />
                  <span>{paused ? "Reproducir" : "Pausar"}</span>
                </button>
                <button
                  type="button"
                  className="rcam-ctrl"
                  onClick={() => seekBy(-10)}
                  aria-label="Retroceder 10 segundos"
                >
                  −10s
                </button>
                <button
                  type="button"
                  className="rcam-ctrl"
                  onClick={() => seekBy(10)}
                  disabled={isForwardDisabled}
                  aria-label="Adelantar 10 segundos"
                  title={
                    isForwardDisabled
                      ? "Ya estás al final del video disponible en la nube"
                      : "Adelantar 10 segundos"
                  }
                >
                  +10s
                </button>
              </div>

              <div className="rcam-hud__center" aria-live="polite">
                <span className="rcam-hud__clock rcam-tabular">{frameClock}</span>
                {mode === "live" && liveReceiving ? (
                  <span className="rcam-hud__badge rcam-hud__badge--live">
                    <span className="rcam-badge-dot" aria-hidden="true" />
                    EN VIVO
                  </span>
                ) : (
                  <span className="rcam-hud__badge rcam-hud__badge--rec">
                    <span className="rcam-badge-dot" aria-hidden="true" />
                    GRABACIÓN
                  </span>
                )}
              </div>
            </div>

            <div className="rcam-hud__row rcam-hud__row--secondary">
              {mode === "history" && histUrl ? (
                <div
                  className="rcam-speed-group"
                  role="group"
                  aria-label="Velocidad de reproducción"
                >
                  {HISTORICAL_PLAYBACK_RATES.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      className={`rcam-speed-btn${
                        playbackRate === rate ? " is-active" : ""
                      }`}
                      aria-pressed={playbackRate === rate}
                      onClick={() => setPlaybackRate(rate)}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              ) : (
                <span />
              )}

              <div className="rcam-hud__right">
                {!liveUnavailable && camera?.offersLive ? (
                  <button
                    type="button"
                    className={`rcam-ctrl rcam-ctrl--live${
                      mode === "live" && liveReceiving ? " is-live" : ""
                    }`}
                    onClick={() => goLive({ watchLayout: true })}
                  >
                    <span className="rcam-ctrl__live-dot" aria-hidden="true" />
                    {mode === "history" ? "Volver a En vivo" : "En vivo"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rcam-ctrl rcam-ctrl--icon"
                  aria-label={muted ? "Activar sonido" : "Silenciar"}
                  aria-pressed={muted}
                  onClick={() => {
                    if (muted || needsUnmuteGesture) activateSound();
                    else toggleMute();
                  }}
                >
                  <TablerIcon name={muted ? "volume-off" : "volume"} size={17} />
                </button>
                <button
                  type="button"
                  className="rcam-ctrl rcam-ctrl--icon rcam-ctrl--fullscreen"
                  aria-label={
                    isAnyFullscreen
                      ? "Salir de pantalla completa"
                      : "Pantalla completa"
                  }
                  aria-pressed={isAnyFullscreen}
                  onClick={requestFullscreen}
                >
                  <TablerIcon
                    name={isAnyFullscreen ? "arrows-minimize" : "maximize"}
                    size={17}
                  />
                </button>
              </div>
            </div>
          </div>

          <div className="rcam-timeblock rcam-timeblock--match">
            <div className="rcam-timeblock__status-row">
              <p className="rcam-status-line rcam-timeblock__status">
                Partido {minutesToLabel(activeMatchStartMin)}–
                {minutesToLabel(activeMatchEndMin)} · {formatLongCivilDate(selectedDate)}
              </p>
              <span className="rcam-timeblock__tag rcam-tabular">
                {status.kind === "recorded" && status.segment.kind === "cloud"
                  ? "Nube · reproducción continua"
                  : statusLineText}
              </span>
            </div>

            {gapNotice ? (
              <p className="rcam-cta__msg" role="status">
                {gapNotice}
              </p>
            ) : null}

            <div
              ref={timelineTrackRef}
              className={`rcam-timeline${
                hoverScrub?.locked ? " rcam-timeline--locked" : ""
              }`}
              role="slider"
              aria-valuemin={activeMatchStartMin}
              aria-valuemax={maxCloudMin}
              aria-valuenow={Math.round(matchPlayheadClamped)}
              aria-label="Línea de tiempo del partido"
              tabIndex={0}
              onClick={onTimelineClick}
              onMouseDown={onTimelineMouseDown}
              onPointerDown={onTimelinePointerDown}
              onPointerMove={onTimelinePointerMove}
              onMouseMove={onTimelinePointerMove}
              onPointerUp={onTimelinePointerUp}
              onTouchStart={onTimelineTouchStart}
              onTouchMove={onTimelineTouchMove}
              onPointerCancel={onTimelinePointerLeave}
              onPointerLeave={onTimelinePointerLeave}
              onKeyDown={onTimelineKeyDown}
            >
              {hoverScrub ? (
                <div
                  className="rcam-timeline__tooltip rcam-tabular"
                  style={{ left: `${hoverScrub.ratio * 100}%` }}
                  role="status"
                  aria-live="off"
                >
                  {formatDecimalMinuteToHms(hoverScrub.decimalMin)}
                </div>
              ) : null}
              <div className="rcam-timeline__track">
                <div className="rcam-timeline__segs" aria-hidden="true">
                  {matchTimeline.segments.map((seg) => {
                    const left =
                      ((seg.startMin - activeMatchStartMin) / matchTimelineSpan) *
                      100;
                    const width =
                      ((seg.endMin - seg.startMin) / matchTimelineSpan) * 100;
                    return (
                      <span
                        key={`${seg.startMin}-${seg.endMin}-${seg.kind}`}
                        className={`rcam-timeline__seg rcam-timeline__seg--${seg.kind}`}
                        style={{ left: `${left}%`, width: `${width}%` }}
                      />
                    );
                  })}
                </div>
                <span
                  className="rcam-timeline__needle"
                  style={{ left: `${playheadPercent}%` }}
                />
              </div>
              <div
                className="rcam-timeline__hours rcam-tabular"
                aria-hidden="true"
              >
                {matchTimeline.ticks.map((t) => (
                  <span key={t.min}>{t.label}</span>
                ))}
              </div>
            </div>
          </div>
          </div>
          </div>

          <div className="rcam-watch-sidebar">
            <div className="rcam-clip-panel">
            <div className="rcam-clip-panel__head">
              <div>
                <span className="rcam-clip-panel__eyebrow">Estudio de Clips</span>
                <h2 className="rcam-clip-panel__title">Guardar jugada</h2>
              </div>
              {displayDurationSec != null ? (
                <span className="rcam-clip-range__badge rcam-tabular">
                  {formatClipDurationLabel(displayDurationSec)}
                </span>
              ) : null}
              <div
                className="rcam-clip-presets"
                role="group"
                aria-label="Duración rápida de jugada"
              >
                {([15, 25, 45] as const).map((sec) => {
                  const isActive =
                    markStartUtcMs == null
                      ? clipPresetSec === sec
                      : displayDurationSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      className={`rcam-preset-btn rcam-tabular${
                        isActive ? " is-active" : ""
                      }`}
                      aria-pressed={isActive}
                      onClick={() => applyClipDurationPreset(sec)}
                    >
                      Últimos {sec}s
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`rcam-clip-range${
                previewStartUtcMs != null && previewEndUtcMs != null
                  ? " is-complete"
                  : markStartUtcMs != null
                    ? " is-partial"
                    : ""
              }`}
            >
              <div className="rcam-clip-range__bar" aria-hidden="true">
                <span className="rcam-clip-range__fill" />
              </div>
              <div className="rcam-clip-range__meta">
                {previewStartUtcMs != null ? (
                  <span className="rcam-clip-range__times rcam-tabular">
                    {formatClockHms(previewStartUtcMs, timeZone)}
                    <span aria-hidden="true"> → </span>
                    {previewEndUtcMs != null
                      ? formatClockHms(previewEndUtcMs, timeZone)
                      : "Elige fin…"}
                    {displayDurationSec != null ? ` · ${displayDurationSec}s` : ""}
                  </span>
                ) : (
                  <span className="rcam-clip-range__empty">
                    Elige duración o marca inicio y fin sobre el video.
                  </span>
                )}
                <div className="rcam-clip-nudge" role="group" aria-label="Ajuste fino de clip">
                  <button
                    type="button"
                    className="rcam-nudge-btn rcam-tabular"
                    aria-label="Acortar 5 segundos"
                    onClick={() => nudgeClipDuration(-5)}
                  >
                    −5s
                  </button>
                  <button
                    type="button"
                    className="rcam-nudge-btn rcam-tabular"
                    aria-label="Ampliar 5 segundos"
                    onClick={() => nudgeClipDuration(5)}
                  >
                    +5s
                  </button>
                </div>
              </div>
            </div>

            <div className="rcam-clip-panel__fine-marks">
              <button
                type="button"
                className={`rcam-mark-pill${
                  markStartUtcMs != null ? " is-marked" : ""
                }`}
                onClick={markStart}
              >
                <TablerIcon
                  name={markStartUtcMs != null ? "flag-filled" : "flag"}
                  size={14}
                />
                Marcar inicio
              </button>
              <button
                type="button"
                className={`rcam-mark-pill${
                  markEndUtcMs != null ? " is-marked" : ""
                }`}
                onClick={markEnd}
              >
                <TablerIcon
                  name={markEndUtcMs != null ? "flag-filled" : "flag"}
                  size={14}
                />
                Marcar fin
              </button>
            </div>

            {clipValidationMsg ? (
              <p className="rcam-cta__msg rcam-cta__msg--warn" role="status">
                {clipValidationMsg}
              </p>
            ) : clipPhase !== "idle" && clipStageMsg ? (
              <p
                className={`rcam-cta__msg${
                  clipPhase === "ready" ? " rcam-cta__msg--ok" : ""
                }`}
                role="status"
              >
                {clipStageMsg}
              </p>
            ) : null}

            {clipPhase === "preparing" ? (
              <div
                className="rcam-clip-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={clipProgressPercent(clipElapsedSec, clipJobStatus)}
                aria-label="Progreso del clip"
              >
                <span
                  className="rcam-clip-progress__fill"
                  style={{
                    width: `${clipProgressPercent(
                      clipElapsedSec,
                      clipJobStatus
                    )}%`,
                  }}
                />
              </div>
            ) : null}

            {shareFeedback ? (
              <p className="rcam-cta__msg rcam-cta__msg--ok" role="status">
                {shareFeedback}
              </p>
            ) : null}

            <button
              type="button"
              className="rcam__btn rcam__btn--primary rcam-clip-panel__save"
              onClick={saveClipToSession}
            >
              <span aria-hidden="true">+</span>
              <span>Guardar clip en sesión</span>
            </button>

            <div className="rcam-clip-panel__actions">
              {clipPhase === "ready" && clipJobId ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--secondary rcam-clip-panel__download"
                  disabled={clipDownloading}
                  onClick={() => void handleSaveSignedClip()}
                >
                  <TablerIcon name="download" size={16} />
                  <span>{clipDownloading ? "Generando enlace…" : "Descargar MP4"}</span>
                </button>
              ) : clipPhase === "error" ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--secondary rcam-clip-panel__download"
                  onClick={() => void requestClipExport()}
                >
                  <TablerIcon name="refresh" size={16} />
                  <span>Reintentar</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--secondary rcam-clip-panel__download"
                  disabled={clipPhase === "preparing"}
                  onClick={() => void requestClipExport()}
                >
                  <TablerIcon name="download" size={16} />
                  {clipPhase === "preparing" ? (
                    <span className="rcam-clip-live-label">
                      <span>Procesando</span>
                      <span className="rcam-tabular">
                        {formatClipElapsedLabel(clipElapsedSec)}
                      </span>
                    </span>
                  ) : (
                    <span>Descargar MP4</span>
                  )}
                </button>
              )}

              <button
                type="button"
                className="rcam__btn rcam__btn--secondary rcam-clip-panel__share"
                disabled={clipSharing}
                onClick={() => void handleShareClip()}
              >
                <TablerIcon name="share" size={16} />
                <span>{clipSharing ? "Compartiendo…" : "Compartir"}</span>
              </button>
            </div>
          </div>

          <section
            className="rcam-session-clips"
            aria-label="Clips de esta sesión"
          >
            <div className="rcam-session-clips__head">
              <div>
                <span className="rcam-session-clips__eyebrow">
                  Historial del partido
                </span>
                <h3 className="rcam-session-clips__title">
                  Clips de esta sesión
                </h3>
              </div>
              <span className="rcam-session-clips__count rcam-tabular">
                {sessionClips.length}
              </span>
            </div>

            {sessionClips.length === 0 ? (
              <div className="rcam-session-clips__empty">
                <span className="rcam-session-clips__empty-icon" aria-hidden="true">
                  <TablerIcon name="movie" size={18} />
                </span>
                <p>
                  Aún no has guardado jugadas. Ajusta el recorte arriba y pulsa{" "}
                  <strong>+ Guardar clip en sesión</strong>.
                </p>
              </div>
            ) : (
              <ul className="rcam-session-clips__list">
                {sessionClips.map((item) => (
                  <li key={item.id} className="rcam-session-clips__item">
                    <div className="rcam-session-clips__meta">
                      <strong className="rcam-session-clips__range rcam-tabular">
                        {item.rangeLabel}
                      </strong>
                      <span className="rcam-session-clips__sub rcam-tabular">
                        {formatClipDurationLabel(item.durationSec)} ·{" "}
                        {item.status === "preparing"
                          ? formatClipProgressMessage(
                              item.startedAtMs
                                ? Math.max(
                                    0,
                                    Math.floor(
                                      (Date.now() - item.startedAtMs) / 1000
                                    )
                                  )
                                : clipElapsedSec,
                              item.jobStatus
                            )
                          : item.status === "downloaded"
                            ? "Descargado"
                            : item.status === "ready"
                              ? "Listo"
                              : item.status === "saved"
                                ? "Guardado"
                                : item.status === "error"
                                  ? "Error al exportar"
                                  : "Preparando…"}
                      </span>
                    </div>
                    {item.status === "ready" ||
                    item.status === "downloaded" ||
                    item.status === "saved" ? (
                      <button
                        type="button"
                        className="rcam-session-clips__btn"
                        disabled={
                          clipDownloading ||
                          (item.status === "saved" && clipPhase === "preparing")
                        }
                        onClick={() => exportSessionClipEntry(item)}
                      >
                        <TablerIcon name="download" size={14} />
                        <span>
                          {item.status === "saved" ? "Exportar" : "Bajar"}
                        </span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    )}
    </section>
  );
}

export default RivieraCamCourtPlayer;
