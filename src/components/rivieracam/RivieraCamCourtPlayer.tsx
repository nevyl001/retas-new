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
  CLIP_POLL_INTERVAL_MS,
  CLIP_POLL_TIMEOUT_MS,
  HISTORICAL_PLAYBACK_RATES,
  MAX_CLIP_SEC,
  clampUiMaxClipSec,
  formatClipStageMessage,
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
  clampTimelineMin,
  formatLongCivilDate,
  minutesToLabel,
  shiftCivilDate,
  statusAtMinute,
} from "../../lib/rivieracam/coverageUtils";
import {
  buildCloudTurnSlots,
  findMostRecentRecordedDate,
  formatBroadcastClock,
  formatClipDurationLabel,
  formatClockHms,
  formatDecimalMinuteToHms,
  shareOrCopyClipUrl,
} from "../../lib/rivieracam/studioUtils";
import { DarkDatePicker, DarkTimePicker } from "./RivieraCamPickers";
import { RivieraCamLivePlayer } from "./RivieraCamLivePlayer";
import { TablerIcon } from "../ui/TablerIcon";

type PlayMode = "live" | "history";

type Props = {
  club: RivieraCamClub;
  court: RivieraCamCourt;
  camera: RivieraCamCamera | null;
  assignmentId: string | null;
  timeZone: string;
  selectedDate: string;
  selectedMin: number;
  onBack: () => void;
  onDateChange: (date: string) => void;
  onMinutesChange: (minutes: number) => void;
  onAngleChange?: (assignmentId: string) => void;
};

function utcMsToCivilMinute(utcMs: number, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || "America/Mexico_City",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(utcMs));
    const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      return clampTimelineMin((hh % 24) * 60 + mm);
    }
  } catch {
    /* fall through */
  }
  return RIVIERACAM_TIMELINE_START_MIN;
}

export function RivieraCamCourtPlayer({
  club,
  court,
  camera,
  assignmentId,
  timeZone,
  selectedDate,
  selectedMin,
  onBack,
  onDateChange,
  onMinutesChange,
  onAngleChange,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const histVideoRef = useRef<HTMLVideoElement>(null);
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const scrubGenRef = useRef(0);
  const prefetchGenRef = useRef(0);
  const prepPollRef = useRef<number | null>(null);
  const playbackAbortRef = useRef<AbortController | null>(null);
  /** Prefija el reloj al último bloque cloud del día sin cargar video. */
  const suggestedCloudDateRef = useRef<string | null>(null);

  /** schedule = selector de horario; watch = reproductor + clips. */
  const [replaySession, setReplaySession] = useState<"schedule" | "watch">(
    "schedule"
  );
  const [mode, setMode] = useState<PlayMode>("history");
  const [liveUi, setLiveUi] = useState<
    | { phase: "loading" }
    | {
        phase: "live";
        hlsUrl: string;
        latencyMs: number;
        maxClipSec: number;
        clipWindow: LiveClipWindow | null;
      }
    | { phase: "blocked"; message: string; maxClipSec: number }
  >({ phase: "loading" });
  const [liveReceiving, setLiveReceiving] = useState(false);
  const [coverage, setCoverage] = useState<CoverageSegment[]>([]);
  const [cloudSlots, setCloudSlots] = useState<CloudSlot[]>([]);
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
  const histWindowEndRef = useRef<number | null>(null);
  histWindowStartRef.current = histWindowStartMs;
  histWindowEndRef.current = histWindowEndMs;
  const [prepMessage, setPrepMessage] = useState<string | null>(null);
  const [prepCanRetry, setPrepCanRetry] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<HistoricalPlaybackRate>(1);
  const playbackRateRef = useRef<HistoricalPlaybackRate>(1);
  playbackRateRef.current = playbackRate;
  const [frameClock, setFrameClock] = useState("—");
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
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
  const [hoverScrub, setHoverScrub] = useState<{
    ratio: number;
    decimalMin: number;
  } | null>(null);

  const [markStartUtcMs, setMarkStartUtcMs] = useState<number | null>(null);
  const [markEndUtcMs, setMarkEndUtcMs] = useState<number | null>(null);
  const [clipJobId, setClipJobId] = useState<string | null>(null);
  const [clipPhase, setClipPhase] = useState<
    "idle" | "preparing" | "ready" | "error"
  >("idle");
  const [clipStageMsg, setClipStageMsg] = useState<string | null>(null);
  const [clipFileName, setClipFileName] = useState<string | null>(null);
  const [clipDownloading, setClipDownloading] = useState(false);
  const [clipSharing, setClipSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const pendingShareOnReadyRef = useRef(false);
  const [clipValidationMsg, setClipValidationMsg] = useState<string | null>(
    null
  );
  /** Progreso 0–100 mientras el NVR corta el tramo (scrub). */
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

  const timelineSpan =
    RIVIERACAM_TIMELINE_END_MIN - RIVIERACAM_TIMELINE_START_MIN;
  const clampedMin = clampTimelineMin(selectedMin);
  const today = civilDateInTimeZone(timeZone);
  const oldestDate = shiftCivilDate(today, -2);
  const status = statusAtMinute(coverage, clampedMin);
  const matchHours = useMemo(
    () => buildCloudTurnSlots(cloudSlots),
    [cloudSlots]
  );
  const activeMatchHour = useMemo(
    () => matchHours.find((h) => h.startMin === clampedMin) || null,
    [matchHours, clampedMin]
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
    if (coverageStatus === "searching" || status.kind === "pending") {
      return "Buscando grabaciones…";
    }
    if (coverageStatus === "error") {
      return coverageMessage || "Error al cargar el inventario";
    }
    if (coverageStatus === "connector_offline") {
      return "Puente del club desconectado";
    }
    if (status.kind === "recorded") {
      return status.segment.kind === "cloud"
        ? "Listo en nube · carga instantánea"
        : "Tramo grabado";
    }
    if (coverageStatus === "gap" || status.kind === "gap") {
      if (
        recordedDates &&
        recordedDates.length > 0 &&
        !recordedDates.includes(selectedDate)
      ) {
        return coverageMessage || "Sin grabación en horario de cancha";
      }
      return (
        coverageMessage ||
        (status.kind === "gap"
          ? "Sin grabación"
          : "Sin grabación en horario de cancha")
      );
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

  // Live session
  useEffect(() => {
    if (!assignmentId || !camera?.offersLive) {
      setLiveUi({
        phase: "blocked",
        message: "Esta cámara no ofrece directo",
        maxClipSec: MAX_CLIP_SEC,
      });
      return;
    }
    let cancelled = false;
    setLiveUi({ phase: "loading" });
    void (async () => {
      const live = await loadLiveSession(assignmentId);
      if (cancelled) return;
      if (live.status === "live") {
        setLiveUi({
          phase: "live",
          hlsUrl: live.hlsUrl,
          latencyMs: live.latencyMs,
          maxClipSec: live.maxClipSec,
          clipWindow: live.clipWindow || null,
        });
      } else {
        setLiveUi({
          phase: "blocked",
          message: live.message,
          maxClipSec: live.maxClipSec,
        });
      }
    })();
    const iv = window.setInterval(() => {
      void loadLiveSession(assignmentId).then((live) => {
        if (cancelled) return;
        if (live.status === "live") {
          setLiveUi({
            phase: "live",
            hlsUrl: live.hlsUrl,
            latencyMs: live.latencyMs,
            maxClipSec: live.maxClipSec,
            clipWindow: live.clipWindow || null,
          });
        } else if (!cancelled) {
          setLiveUi((prev) =>
            prev.phase === "live"
              ? prev
              : {
                  phase: "blocked",
                  message: live.message,
                  maxClipSec: live.maxClipSec,
                }
          );
        }
      });
    }, 12000);
    return () => {
      cancelled = true;
      window.clearInterval(iv);
    };
  }, [assignmentId, camera?.offersLive]);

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

  // Frame clock ticker (estilo broadcast tabular)
  useEffect(() => {
    const tick = () => setFrameClock(formatBroadcastClock(currentUtcMs(), timeZone));
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [currentUtcMs, timeZone]);

  // Limpiar estado transitorio al cambiar de cancha (no al cambiar ángulo).
  useEffect(() => {
    userPickedDateRef.current = false;
    fallbackDateAppliedRef.current = null;
    suggestedCloudDateRef.current = null;
    pendingSwitchUtcRef.current = null;
    setReplaySession("schedule");
    setMode("history");
    setHistUrl(null);
    setHistVideoReady(false);
    setHistVideoError(null);
    setPrepMessage(null);
    setPrepProgress(0);
    setPrepCanRetry(false);
  }, [court.id]);

  // Cambio de fecha (picker o navegación) → volver al selector, sin video.
  useEffect(() => {
    suggestedCloudDateRef.current = null;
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
    setClipFileName(null);
    setClipDownloading(false);
    setClipSharing(false);
    setShareFeedback(null);
    pendingShareOnReadyRef.current = false;
    setClipValidationMsg(null);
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

  // Clip job poll con estados excluyentes y timeout terminal (10 min).
  useEffect(() => {
    if (!clipJobId || clipPhase !== "preparing") return;
    let cancelled = false;
    let timer: number | null = null;
    const startedAt = Date.now();

    const poll = async () => {
      if (Date.now() - startedAt >= CLIP_POLL_TIMEOUT_MS) {
        if (!cancelled) {
          pendingShareOnReadyRef.current = false;
          setClipPhase("error");
          setClipStageMsg(
            "La exportación tardó demasiado. Intenta de nuevo."
          );
        }
        return;
      }
      const st = await fetchClipJob(clipJobId);
      if (cancelled) return;
      if (st.status === "ready") {
        setClipFileName(st.fileName || clipFileName);
        setClipPhase("ready");
        setClipStageMsg("Listo para descargar");
        if (pendingShareOnReadyRef.current) {
          pendingShareOnReadyRef.current = false;
          void executeShareForJob(clipJobId);
        }
        return;
      }
      if (
        st.status === "failed" ||
        st.status === "expired" ||
        st.status === "error"
      ) {
        pendingShareOnReadyRef.current = false;
        setClipPhase("error");
        setClipStageMsg(st.message || "No se pudo exportar la jugada");
        return;
      }
      setClipStageMsg(formatClipStageMessage(st.jobStatus));
      timer = window.setTimeout(() => void poll(), CLIP_POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [clipJobId, clipPhase, clipFileName, executeShareForJob]);

  const goLive = () => {
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    setReplaySession("watch");
    setMode("live");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setHistWindowEndMs(null);
    setPrepMessage(null);
    setPrepCanRetry(false);
    setPlaybackRate(1);
    setGapNotice(null);
    setPaused(false);
  };

  const liveUnavailable = liveUi.phase === "blocked";
  const showingLiveVideo =
    replaySession === "watch" && mode === "live" && liveUi.phase === "live";
  const showingHistVideo =
    replaySession === "watch" && mode === "history" && Boolean(histUrl);
  const preparingHist =
    replaySession === "watch" &&
    mode === "history" &&
    Boolean(prepMessage) &&
    (!histUrl || !histVideoReady);

  const pickDate = (next: string, fromUser = true) => {
    if (!next) return;
    if (next > today) return;
    if (next < oldestDate) {
      setCoverageMessage("Solo se pueden consultar las últimas 48 horas");
      return;
    }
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
    onDateChange(next);
  };

  const resolveMinutesForCoverage = useCallback(
    (minutes: number, segs: CoverageSegment[]): number | null => {
      const clamped = clampTimelineMin(minutes);
      const st = statusAtMinute(segs, clamped);
      if (st.kind === "recorded") return clamped;
      if (st.kind === "gap" && st.nextRecordedStartMin != null) {
        setGapNotice(
          `Sin grabación a las ${minutesToLabel(clamped)}; saltamos a ${minutesToLabel(
            st.nextRecordedStartMin
          )}`
        );
        return st.nextRecordedStartMin;
      }
      if (st.kind === "gap") {
        setGapNotice("Sin grabación en este horario");
        return null;
      }
      return clamped;
    },
    []
  );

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
      // Siempre intentar nube primero si hay r2Key o coverage cloud; si no, aún
      // mandamos date+slotMin para que el API haga Head del MP4 warm.
      const preferCloud =
        opts?.cloudOnly === true ||
        opts?.latestCloud === true ||
        Boolean(resolvedKey) ||
        isCloudSeg ||
        opts?.allowNvr === false;
      const allowNvr = opts?.allowNvr !== false && !preferCloud;
      if (
        !opts?.latestCloud &&
        !resolvedKey &&
        !isCloudSeg &&
        activeSegs.some(
          (s) =>
            s.kind === "recorded" || s.kind === "cloud" || s.kind === "gap"
        )
      ) {
        const resolved = resolveMinutesForCoverage(targetMin, activeSegs);
        if (resolved == null && !preferCloud) {
          setPrepMessage("Sin grabación en este horario");
          setMode("history");
          setHistUrl(null);
          return;
        }
        if (resolved != null && resolved !== targetMin && !resolvedKey) {
          // No saltar de 14:01 a otro hueco si vamos a pedir el slot R2 14:00.
          if (!isCloudSeg) {
            targetMin = resolved;
            onMinutesChange(resolved);
          }
        } else {
          setGapNotice(null);
        }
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

      // Prefer local HLS archive window when covering this instant.
      if (
        liveUi.phase === "live" &&
        liveUi.clipWindow?.earliestUtc &&
        liveUi.clipWindow?.latestUtc
      ) {
        const earliest = Date.parse(liveUi.clipWindow.earliestUtc);
        const latest = Date.parse(liveUi.clipWindow.latestUtc);
        if (
          Number.isFinite(earliest) &&
          Number.isFinite(latest) &&
          atMs >= earliest &&
          atMs <= latest + 2000
        ) {
          setMode("live");
          setHistUrl(null);
          setPrepMessage(null);
          const v = liveVideoRef.current;
          if (v && v.seekable.length > 0) {
            try {
              const edge = v.seekable.end(v.seekable.length - 1);
              const edgeUtc = latest;
              const targetMedia = edge - (edgeUtc - atMs) / 1000;
              v.currentTime = Math.max(0, Math.min(edge, targetMedia));
              void v.play();
            } catch {
              /* seek opcional en archivo HLS */
            }
          }
          return;
        }
      }

      // Ya tenemos ese slot de 15 min en el teléfono: seek local (instantáneo).
      const winStart = histWindowStartRef.current;
      const winEnd = histWindowEndRef.current;
      if (
        histUrl &&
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
      setPrepMessage("Cargando replay…");
      setPrepProgress(8);
      setPrepCanRetry(false);
      setHistUrl(null);
      setHistVideoReady(false);
      setHistVideoError(null);
      setHistWindowEndMs(null);

      const scrubStageMessage = (tries: number): string => {
        if (preferCloud || isCloudSeg) return "Cargando replay…";
        if (tries < 8) return "Cargando replay…";
        if (tries < 25) return "Preparando tramo…";
        return "Casi listo…";
      };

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

      const attempt = async (tries: number, forceNvr = false) => {
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        setPrepProgress(Math.min(92, 8 + tries * 4));
        const tryCloud = !forceNvr;
        const result = await requestPlaybackAt(assignmentId, atIso, {
          signal: ac.signal,
          cloudOnly: tryCloud,
          latest: opts?.latestCloud === true,
          r2Key: resolvedKey,
          date,
          startMin: slotMin,
        });
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        if (!result) {
          setPrepMessage("Sin grabación en este horario");
          setPrepCanRetry(false);
          return;
        }
        if (result.status === "ready" && result.playbackUrl) {
          applyReady(result);
          return;
        }
        // Nube falló: si se permite NVR, un solo camino de extracción (sin “Casi listo” eterno sobre MP4 existente).
        if (
          tryCloud &&
          allowNvr &&
          (result.status === "gap" || result.status === "error")
        ) {
          setPrepMessage("Preparando tramo…");
          void attempt(0, true);
          return;
        }
        if (
          tryCloud &&
          !allowNvr &&
          (result.status === "gap" || result.status === "error")
        ) {
          setPrepMessage(
            ("message" in result && result.message) ||
              "Aún no hay tramo pre-cargado en la nube"
          );
          setPrepProgress(0);
          setPrepCanRetry(true);
          return;
        }
        if (
          allowNvr &&
          forceNvr &&
          (result.status === "searching" || result.status === "preparing") &&
          tries < 50
        ) {
          setPrepMessage(scrubStageMessage(tries));
          setPrepCanRetry(false);
          prepPollRef.current = window.setTimeout(() => {
            void attempt(tries + 1, true);
          }, 1200);
          return;
        }
        if (result.status === "searching" || result.status === "preparing") {
          setPrepMessage(
            allowNvr
              ? "La grabación tardó demasiado en cargar. Intenta de nuevo."
              : "Aún no hay tramo pre-cargado en la nube"
          );
          setPrepProgress(0);
          setPrepCanRetry(true);
          return;
        }
        setPrepMessage(
          ("message" in result && result.message) ||
            (result.status === "error"
              ? "Error al cargar la grabación"
              : "Sin grabación en este horario")
        );
        setPrepCanRetry(
          result.status === "error" || result.status === "connector_offline"
        );
      };
      // Siempre Head/sign R2 del slot (14:00 para 14:01) antes de encolar NVR.
      void attempt(0, false);
    },
    [
      assignmentId,
      camera?.offersDvr,
      timeZone,
      liveUi,
      coverage,
      resolveMinutesForCoverage,
      onMinutesChange,
      onDateChange,
      histUrl,
      r2KeyForMinute,
    ]
  );

  // Si la hora elegida (o deep-link) ya cae en un bloque nube, no la pises.
  // Solo sugiere el más reciente cuando la selección actual no tiene cloud.
  useEffect(() => {
    if (!assignmentId || !camera?.offersDvr) return;
    if (replaySession !== "schedule") return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    if (!cloudSlots.length) return;
    if (suggestedCloudDateRef.current === selectedDate) return;
    suggestedCloudDateRef.current = selectedDate;
    const snap = Math.floor(selectedMin / 15) * 15;
    if (cloudSlots.some((s) => s.startMin === snap)) return;
    const newest = cloudSlots[0];
    if (newest && newest.startMin !== selectedMin) {
      onMinutesChange(newest.startMin);
    }
  }, [
    assignmentId,
    camera?.offersDvr,
    replaySession,
    coverageStatus,
    cloudSlots,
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
    const st = statusAtMinute(coverage, snapped);
    const isCloud =
      Boolean(key) ||
      (st.kind === "recorded" && st.segment?.kind === "cloud");
    void loadHistoryAt(selectedDate, snapped, coverage, {
      cloudOnly: isCloud,
      allowNvr: !isCloud,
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
    (minutes: number, r2Key?: string | null) => {
      const target = clampTimelineMin(minutes);
      if (target !== selectedMin) onMinutesChange(target);
      setReplaySession("watch");
      setHistVideoError(null);
      const slot = Math.floor(target / 15) * 15;
      const key = r2Key || r2KeyForMinute(slot);
      const st = statusAtMinute(coverage, target);
      const isCloud =
        Boolean(key) ||
        (st.kind === "recorded" && st.segment?.kind === "cloud");
      // Siempre permite fallback NVR, pero loadHistoryAt prueba R2 del slot primero.
      void loadHistoryAt(selectedDate, target, coverage, {
        cloudOnly: isCloud,
        allowNvr: true,
        r2Key: key,
      });
    },
    [
      selectedMin,
      onMinutesChange,
      coverage,
      loadHistoryAt,
      selectedDate,
      r2KeyForMinute,
    ]
  );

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
    setPaused(false);
  }, []);

  const watchRecording = () => {
    startReplayAt(selectedMin);
  };

  // Prefetch next 90s near end of history window
  useEffect(() => {
    if (mode !== "history" || !histUrl || !assignmentId) return;
    const v = histVideoRef.current;
    if (!v) return;
    const onTime = () => {
      if (!Number.isFinite(v.duration) || v.duration < 10) return;
      const prefetchLeadSec = Math.max(12, 12 * playbackRate);
      if (v.currentTime < v.duration - prefetchLeadSec) return;
      const gen = ++prefetchGenRef.current;
      const nextAt =
        (histWindowStartMs ?? Date.now()) + Math.floor(v.duration * 1000) - 2000;
      void requestPlaybackAt(assignmentId, new Date(nextAt).toISOString(), {
        cloudOnly: true,
      }).then(
        (r) => {
          if (gen !== prefetchGenRef.current) return;
          if (r.status === "ready" && r.playbackUrl) {
            // Store only; chain on ended
            (v as HTMLVideoElement & { __nextUrl?: string; __nextStart?: number }).__nextUrl =
              r.playbackUrl;
            (v as HTMLVideoElement & { __nextStart?: number }).__nextStart =
              r.windowStartAt ? Date.parse(r.windowStartAt) : nextAt;
          }
        }
      );
    };
    const onEnded = () => {
      const next = (v as HTMLVideoElement & { __nextUrl?: string; __nextStart?: number })
        .__nextUrl;
      const nextStart = (v as HTMLVideoElement & { __nextStart?: number }).__nextStart;
      if (next) {
        setHistUrl(next);
        setHistWindowStartMs(nextStart ?? null);
        (v as HTMLVideoElement & { __nextUrl?: string }).__nextUrl = undefined;
      }
    };
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("ended", onEnded);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("ended", onEnded);
    };
  }, [mode, histUrl, assignmentId, histWindowStartMs, playbackRate]);

  useEffect(() => {
    if (histVideoRef.current) histVideoRef.current.muted = muted;
    if (liveVideoRef.current) liveVideoRef.current.muted = muted;
  }, [muted, histUrl, mode]);

  useEffect(() => {
    if (mode !== "history" || !histUrl) return;
    const v = histVideoRef.current;
    if (!v) return;
    setHistVideoReady(false);
    setHistVideoError(null);
    // Sin crossOrigin: Safari usa Range nativo en URLs firmadas R2 sin preflight CORS.
    v.removeAttribute("crossorigin");
    v.src = histUrl;
    v.muted = muted;
    v.playsInline = true;
    v.preload = "auto";
    v.playbackRate = playbackRateRef.current;
    void v.play().catch(() => setPaused(true));
  }, [mode, histUrl, muted]);

  useEffect(() => {
    if (mode !== "history") return;
    const v = histVideoRef.current;
    if (!v) return;
    v.playbackRate = playbackRate;
  }, [mode, playbackRate, histUrl]);

  const seekBy = (delta: number) => {
    if (mode === "history") {
      const v = histVideoRef.current;
      if (!v) return;
      const max = Number.isFinite(v.duration) ? v.duration : v.currentTime + delta;
      v.currentTime = Math.max(0, Math.min(max, v.currentTime + delta));
      return;
    }
    const v = liveVideoRef.current;
    if (!v) return;
    try {
      const min = v.seekable.length ? v.seekable.start(0) : 0;
      const max = v.seekable.length
        ? v.seekable.end(v.seekable.length - 1)
        : v.currentTime;
      v.currentTime = Math.min(max, Math.max(min, v.currentTime + delta));
    } catch {
      /* ignore */
    }
  };

  const togglePlay = () => {
    const v =
      mode === "history" ? histVideoRef.current : liveVideoRef.current;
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
    setMuted((m) => !m);
  };

  const requestFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen();
    }
  };

  const triggerDoubleTap = (side: "left" | "right") => {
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
      return { ratio: 0, decimalMin: RIVIERACAM_TIMELINE_START_MIN };
    }
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const decimalMin = RIVIERACAM_TIMELINE_START_MIN + ratio * timelineSpan;
    return { ratio, decimalMin };
  };

  const commitTimelineMinutes = (mins: number) => {
    const clamped = clampTimelineMin(Math.round(mins));
    onMinutesChange(clamped);
    if (
      replaySession === "watch" &&
      (coverageStatus === "ready" || coverageStatus === "gap")
    ) {
      const st = statusAtMinute(coverage, clamped);
      const isCloud =
        st.kind === "recorded" && st.segment?.kind === "cloud";
      void loadHistoryAt(selectedDate, clamped, coverage, {
        cloudOnly: isCloud,
        allowNvr: !isCloud,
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
    if (pos) setHoverScrub(pos);
  };

  const onTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    const pos = computeTimelinePosition(e.clientX);
    if (pos) setHoverScrub(pos);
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
    const pos = computeTimelinePosition(e.clientX);
    const targetMin = pos ? pos.decimalMin : selectedMin;
    commitTimelineMinutes(targetMin);
  };

  const onTimelinePointerLeave = () => {
    if (!draggingTimelineRef.current) {
      setHoverScrub(null);
    }
  };

  const onTimelineKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      commitTimelineMinutes(clampedMin - 5);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      commitTimelineMinutes(clampedMin + 5);
    }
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

  const handleQuickClip25s = () => {
    const endUtc = currentUtcMs();
    const startUtc = endUtc - 25_000;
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

  const requestClipExport = async () => {
    if (!assignmentId) return;
    const check = validateUiClipMarks(markStartUtcMs, markEndUtcMs, maxClipSec);
    if (!check.ok || markStartUtcMs == null || markEndUtcMs == null) {
      setClipValidationMsg(check.ok ? "Marca inicio y fin" : check.message);
      return;
    }
    setClipValidationMsg(null);
    setClipPhase("preparing");
    setClipStageMsg("Preparando clip…");
    setClipFileName(null);
    setClipJobId(null);
    const origin = mode === "live" ? "live_mark" : "history_mark";
    const res = await createPlayerClip({
      assignmentId,
      startAt: new Date(markStartUtcMs).toISOString(),
      endAt: new Date(markEndUtcMs).toISOString(),
      origin,
    });
    if (res.fileName) setClipFileName(res.fileName);
    if (res.jobId) setClipJobId(res.jobId);
    if (res.status === "ready") {
      setClipPhase("ready");
      setClipStageMsg("Listo para descargar");
      if (pendingShareOnReadyRef.current && res.jobId) {
        pendingShareOnReadyRef.current = false;
        void executeShareForJob(res.jobId);
      }
      return;
    }
    if (res.status === "failed" || res.status === "error") {
      pendingShareOnReadyRef.current = false;
      setClipPhase("error");
      setClipStageMsg(res.message || "No se pudo exportar la jugada");
      return;
    }
    setClipStageMsg(formatClipStageMessage(res.jobStatus));
  };

  const handleSaveSignedClip = async () => {
    if (!clipJobId || clipDownloading) return;
    setClipDownloading(true);
    try {
      const signed = await fetchClipDownloadUrl(clipJobId);
      if (signed.status === "ready" && signed.downloadUrl) {
        const a = document.createElement("a");
        a.href = signed.downloadUrl;
        a.download = signed.fileName || clipFileName || "riviera-open-jugada.mp4";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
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

  const handleShareClip = async () => {
    if (clipSharing) return;
    if (clipPhase === "ready" && clipJobId) {
      await executeShareForJob(clipJobId);
      return;
    }
    const check = validateUiClipMarks(markStartUtcMs, markEndUtcMs, maxClipSec);
    if (!check.ok) {
      setClipValidationMsg(check.message);
      return;
    }
    pendingShareOnReadyRef.current = true;
    if (clipPhase !== "preparing") {
      await requestClipExport();
    }
  };

  const markDurationSec =
    markStartUtcMs != null && markEndUtcMs != null
      ? Math.max(0, (markEndUtcMs - markStartUtcMs) / 1000)
      : null;

  const cams = court.cameras || [];
  const yesterday = shiftCivilDate(today, -1);
  const newestRecordedDate = useMemo(
    () => (recordedDates ? findMostRecentRecordedDate(recordedDates) : null),
    [recordedDates]
  );

  const playheadPercent =
    ((clampedMin - RIVIERACAM_TIMELINE_START_MIN) / timelineSpan) * 100;

  return (
    <section className="rcam-player rcam-player--court" aria-label="Cancha">
      <div className="rcam-studio-topbar">
        <div className="rcam-studio-topbar__left">
          <button type="button" className="rcam-back" onClick={onBack}>
            ← Canchas
          </button>
          <p className="rcam-breadcrumb">
            <span>{club.name}</span>
            <span aria-hidden="true"> · </span>
            <strong>{court.name}</strong>
            {cams.length <= 1 && camera ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>{camera.angleLabel || camera.name}</span>
              </>
            ) : null}
          </p>
        </div>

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

      {replaySession === "schedule" ? (
        <div className="rcam-match-schedule" aria-label="Horario de tu partido">
          <div className="rcam-match-schedule__card">
            <p className="rcam-match-schedule__eyebrow">Riviera Cam</p>
            <h2 className="rcam-match-schedule__title">Horario de tu partido</h2>
            <p className="rcam-match-schedule__lead">
              Elige cámara, fecha y turno. El video solo carga cuando pulses Ver
              Replay.
            </p>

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

            <div className="rcam-date-chips" role="group" aria-label="Fecha">
              <button
                type="button"
                className={`rcam-pill${
                  selectedDate === today ? " rcam-pill--active" : ""
                }`}
                onClick={() => pickDate(today)}
              >
                Hoy
              </button>
              <button
                type="button"
                className={`rcam-pill${
                  selectedDate === yesterday ? " rcam-pill--active" : ""
                }`}
                onClick={() => pickDate(yesterday)}
              >
                Ayer
              </button>
              <DarkDatePicker
                selectedDate={selectedDate}
                today={today}
                yesterday={yesterday}
                minDate={oldestDate}
                maxDate={today}
                recordedDates={recordedDates || []}
                onSelectDate={(next) => pickDate(next)}
              />
            </div>

            <div className="rcam-match-schedule__hours-head">
              <span className="rcam-match-schedule__hours-label">
                Turnos del día
              </span>
              <span className="rcam-match-schedule__hours-meta">
                {coverageStatus === "searching" || coverageStatus === "pending"
                  ? "Buscando en la nube…"
                  : coverageStatus === "error"
                    ? coverageMessage || "Error de inventario"
                    : matchHours.length
                      ? `${matchHours.filter((h) => h.cloudReady).length} listos en nube`
                      : statusLineText}
              </span>
            </div>

            {matchHours.length > 0 ? (
              <div
                className="rcam-match-hours"
                role="group"
                aria-label="Turnos disponibles del día"
              >
                {matchHours.map((hour) => {
                  const isActive = activeMatchHour?.id === hour.id;
                  return (
                    <button
                      key={hour.id}
                      type="button"
                      className={`rcam-match-hour rcam-tabular${
                        isActive ? " is-active" : ""
                      }${hour.cloudReady ? " is-cloud" : ""}`}
                      aria-pressed={isActive}
                      onClick={() => {
                        onMinutesChange(hour.startMin);
                        startReplayAt(hour.startMin, hour.r2Key);
                      }}
                    >
                      <span>{hour.label}</span>
                      {hour.cloudReady ? (
                        <span className="rcam-match-hour__tag">Nube</span>
                      ) : (
                        <span className="rcam-match-hour__tag rcam-match-hour__tag--nvr">
                          NVR
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="rcam-match-schedule__empty" role="status">
                {coverageStatus === "searching" || coverageStatus === "pending"
                  ? "Cargando turnos disponibles…"
                  : "Aún no hay turnos listados para este día. Ajusta la hora exacta y pulsa Ver Replay."}
              </p>
            )}

            <div className="rcam-match-schedule__exact">
              <DarkTimePicker
                selectedMin={clampedMin}
                onSelectMinutes={(mins) =>
                  onMinutesChange(clampTimelineMin(mins))
                }
              />
              <p className="rcam-match-schedule__exact-hint">
                Hora exacta · {minutesToLabel(clampedMin)}
                {status.kind === "recorded" && status.segment.kind === "cloud"
                  ? " · listo en nube"
                  : status.kind === "recorded"
                    ? " · disponible en NVR"
                    : ""}
              </p>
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
                onClick={() =>
                  startReplayAt(clampedMin, r2KeyForMinute(clampedMin))
                }
                disabled={!assignmentId || !camera?.offersDvr}
              >
                Ver Replay
              </button>
              {!liveUnavailable ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--ghost"
                  onClick={goLive}
                >
                  En vivo
                </button>
              ) : null}
              {coverageStatus === "error" ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--ghost"
                  onClick={() => setCoverageRetryKey((k) => k + 1)}
                >
                  Reintentar inventario
                </button>
              ) : null}
              {newestRecordedDate && newestRecordedDate !== selectedDate ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--ghost"
                  onClick={() => pickDate(newestRecordedDate)}
                >
                  Ir al último día grabado
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div
            className="rcam-player__stage"
            ref={stageRef}
            onClick={handleStageClick}
          >
            {showingLiveVideo ? (
              <RivieraCamLivePlayer
                ref={liveVideoRef}
                hlsUrl={liveUi.phase === "live" ? liveUi.hlsUrl : ""}
                onReceivingChange={setLiveReceiving}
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
                    e.currentTarget.playbackRate = playbackRate;
                    e.currentTarget.muted = muted;
                    const applySeek = (offsetSec: number) => {
                      if (!Number.isFinite(offsetSec) || offsetSec < 0) return;
                      const dur = Number.isFinite(e.currentTarget.duration)
                        ? e.currentTarget.duration
                        : offsetSec + 1;
                      e.currentTarget.currentTime = Math.max(
                        0,
                        Math.min(Math.max(0, dur - 0.1), offsetSec)
                      );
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
                  onLoadedData={(e) => {
                    if (e.currentTarget.readyState >= 2) {
                      setHistVideoReady(true);
                      setPrepMessage(null);
                    }
                  }}
                  onCanPlay={() => {
                    setHistVideoReady(true);
                    setPrepMessage(null);
                  }}
                  onPlaying={() => {
                    setHistVideoReady(true);
                    setPrepMessage(null);
                    setPaused(false);
                  }}
                  onPlay={(e) => {
                    e.currentTarget.playbackRate = playbackRate;
                    e.currentTarget.muted = muted;
                    setPaused(false);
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
              </div>
            ) : null}

            {!showingLiveVideo && !showingHistVideo ? (
              <div className="rcam-player__frame rcam-player__frame--status">
                <div className="rcam-stage-loader">
                  <div className="rcam-stage-loader__badge">
                    <span className="rcam-status-dot" aria-hidden="true" />
                    {preparingHist ? "Cargando replay" : "Replay Studio"}
                  </div>
                  <p className="rcam-player__pending-title">
                    {prepMessage || "Preparando el tramo seleccionado…"}
                  </p>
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
                  <div className="rcam-stage-loader__actions">
                    {prepCanRetry ? (
                      <button
                        type="button"
                        className="rcam__btn rcam__btn--primary"
                        onClick={watchRecording}
                      >
                        Reintentar
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="rcam__btn rcam__btn--ghost"
                      onClick={backToSchedule}
                    >
                      Cambiar horario
                    </button>
                  </div>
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
          </div>

          <div className="rcam-hud" aria-label="Controles de reproducción">
            <div className="rcam-hud__left">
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
                aria-label="Adelantar 10 segundos"
              >
                +10s
              </button>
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
              ) : null}
              {!liveUnavailable ? (
                <button
                  type="button"
                  className={`rcam-ctrl rcam-ctrl--live${
                    mode === "live" && liveReceiving ? " is-live" : ""
                  }`}
                  onClick={goLive}
                >
                  <span className="rcam-ctrl__live-dot" aria-hidden="true" />
                  En vivo
                </button>
              ) : null}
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

            <div className="rcam-hud__right">
              <button
                type="button"
                className="rcam-ctrl rcam-ctrl--icon"
                aria-label={muted ? "Activar sonido" : "Silenciar"}
                aria-pressed={muted}
                onClick={toggleMute}
              >
                <TablerIcon name={muted ? "volume-off" : "volume"} size={17} />
              </button>
              <button
                type="button"
                className="rcam-ctrl rcam-ctrl--icon rcam-ctrl--fullscreen"
                aria-label="Pantalla completa"
                onClick={requestFullscreen}
              >
                <TablerIcon name="maximize" size={17} />
              </button>
            </div>
          </div>

          <div className="rcam-watch-toolbar">
            <button
              type="button"
              className="rcam__btn rcam__btn--ghost rcam-watch-toolbar__change"
              onClick={backToSchedule}
            >
              Cambiar horario
            </button>
            <p className="rcam-watch-toolbar__status">
              {formatLongCivilDate(selectedDate)} · {minutesToLabel(clampedMin)}
              {status.kind === "recorded" && status.segment.kind === "cloud"
                ? " · nube"
                : ""}
            </p>
          </div>

          <div className="rcam-timeblock rcam-timeblock--watch">
            <div className="rcam-timeblock__head">
              <div className="rcam-date-chips" role="group" aria-label="Fecha">
                <button
                  type="button"
                  className={`rcam-pill${
                    selectedDate === today ? " rcam-pill--active" : ""
                  }`}
                  onClick={() => pickDate(today)}
                >
                  Hoy
                </button>
                <button
                  type="button"
                  className={`rcam-pill${
                    selectedDate === yesterday ? " rcam-pill--active" : ""
                  }`}
                  onClick={() => pickDate(yesterday)}
                >
                  Ayer
                </button>
                <DarkDatePicker
                  selectedDate={selectedDate}
                  today={today}
                  yesterday={yesterday}
                  minDate={oldestDate}
                  maxDate={today}
                  recordedDates={recordedDates || []}
                  onSelectDate={(next) => pickDate(next)}
                />
              </div>

              <DarkTimePicker
                selectedMin={clampedMin}
                onSelectMinutes={(mins) => commitTimelineMinutes(mins)}
              />
            </div>

            <div className="rcam-timeblock__timeline-wrap">
              <div className="rcam-timeblock__status-row">
                <p className="rcam-status-line rcam-timeblock__status">
                  {statusLineText}
                </p>
              </div>
              {gapNotice ? (
                <p className="rcam-cta__msg" role="status">
                  {gapNotice}
                </p>
              ) : null}

              <div
                ref={timelineTrackRef}
                className="rcam-timeline"
                role="slider"
                aria-valuemin={RIVIERACAM_TIMELINE_START_MIN}
                aria-valuemax={RIVIERACAM_TIMELINE_END_MIN}
                aria-valuenow={clampedMin}
                aria-label="Línea de tiempo"
                tabIndex={0}
                onPointerDown={onTimelinePointerDown}
                onPointerMove={onTimelinePointerMove}
                onMouseMove={onTimelinePointerMove}
                onPointerUp={onTimelinePointerUp}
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
                    {coverage.map((seg) => {
                      const left =
                        ((seg.startMin - RIVIERACAM_TIMELINE_START_MIN) /
                          timelineSpan) *
                        100;
                      const width =
                        ((seg.endMin - seg.startMin) / timelineSpan) * 100;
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
                  <span>07:00</span>
                  <span>11:00</span>
                  <span>15:00</span>
                  <span>19:00</span>
                  <span>23:00</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rcam-clip-panel">
            <div className="rcam-clip-panel__head">
              <div>
                <span className="rcam-clip-panel__eyebrow">Estudio de Clips</span>
                <h2 className="rcam-clip-panel__title">Guardar jugada</h2>
              </div>
              <button
                type="button"
                className="rcam-quick-clip-btn"
                onClick={handleQuickClip25s}
              >
                <TablerIcon name="bolt" size={15} />
                <span>Clip últimos 25s</span>
              </button>
            </div>

            <div className="rcam-live-actions rcam-clip-panel__marks">
              <button
                type="button"
                className={`rcam__btn rcam__btn--ghost rcam-mark-btn${
                  markStartUtcMs != null ? " is-marked" : ""
                }`}
                onClick={markStart}
              >
                <TablerIcon
                  name={markStartUtcMs != null ? "flag-filled" : "flag"}
                  size={16}
                />
                Marcar inicio
              </button>
              <button
                type="button"
                className={`rcam__btn rcam__btn--ghost rcam-mark-btn${
                  markEndUtcMs != null ? " is-marked" : ""
                }`}
                onClick={markEnd}
              >
                <TablerIcon
                  name={markEndUtcMs != null ? "flag-filled" : "flag"}
                  size={16}
                />
                Marcar fin
              </button>
            </div>

            <div
              className={`rcam-clip-range${
                markStartUtcMs != null && markEndUtcMs != null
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
                {markStartUtcMs != null ? (
                  <span className="rcam-clip-range__times rcam-tabular">
                    {formatClockHms(markStartUtcMs, timeZone)}
                    <span aria-hidden="true"> → </span>
                    {markEndUtcMs != null
                      ? formatClockHms(markEndUtcMs, timeZone)
                      : "Elige fin…"}
                  </span>
                ) : (
                  <span className="rcam-clip-range__empty">
                    Toca «⚡ Clip últimos 25s» o marca inicio y fin sobre el
                    video.
                  </span>
                )}
                {markDurationSec != null ? (
                  <span className="rcam-clip-range__badge rcam-tabular">
                    {formatClipDurationLabel(markDurationSec)}
                  </span>
                ) : null}
              </div>
            </div>

            {clipValidationMsg ? (
              <p className="rcam-cta__msg rcam-cta__msg--warn" role="status">
                {clipValidationMsg}
              </p>
            ) : clipPhase !== "idle" && clipStageMsg ? (
              <p className="rcam-cta__msg" role="status">
                {clipStageMsg}
              </p>
            ) : null}

            {shareFeedback ? (
              <p className="rcam-cta__msg rcam-cta__msg--ok" role="status">
                {shareFeedback}
              </p>
            ) : null}

            <div className="rcam-clip-panel__actions">
              {clipPhase === "ready" && clipJobId ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--primary rcam-clip-panel__download"
                  disabled={clipDownloading}
                  onClick={() => void handleSaveSignedClip()}
                >
                  <TablerIcon name="download" size={16} />
                  {clipDownloading
                    ? "Generando enlace…"
                    : "Listo · Descargar Clip (MP4)"}
                </button>
              ) : clipPhase === "error" ? (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--ghost rcam-clip-panel__download"
                  disabled={markStartUtcMs == null || markEndUtcMs == null}
                  onClick={() => void requestClipExport()}
                >
                  Reintentar
                </button>
              ) : (
                <button
                  type="button"
                  className="rcam__btn rcam__btn--primary rcam-clip-panel__download"
                  disabled={
                    clipPhase === "preparing" ||
                    markStartUtcMs == null ||
                    markEndUtcMs == null
                  }
                  onClick={() => void requestClipExport()}
                >
                  <TablerIcon name="download" size={16} />
                  {clipPhase === "preparing"
                    ? "Preparando clip…"
                    : "Descargar Clip (MP4)"}
                </button>
              )}

              <button
                type="button"
                className="rcam__btn rcam__btn--secondary rcam-clip-panel__share"
                disabled={
                  clipSharing || (markStartUtcMs == null && clipJobId == null)
                }
                onClick={() => void handleShareClip()}
              >
                <TablerIcon name="share" size={16} />
                {clipSharing ? "Compartiendo…" : "Compartir"}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );

}

export default RivieraCamCourtPlayer;
