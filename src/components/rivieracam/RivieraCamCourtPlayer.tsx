import React, { useCallback, useEffect, useRef, useState } from "react";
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
  labelToMinutes,
  minutesToLabel,
  shiftCivilDate,
  statusAtMinute,
} from "../../lib/rivieracam/coverageUtils";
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

function formatFrameClock(isoMs: number, timeZone: string): string {
  try {
    return new Date(isoMs).toLocaleString("es-MX", {
      timeZone: timeZone || "America/Mexico_City",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return "—";
  }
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
  /** Evita loadHistoryAt repetido al resolver coverage del mismo día. */
  const autoHistoryDateRef = useRef<string | null>(null);

  const [mode, setMode] = useState<PlayMode>("live");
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
  const [coverageStatus, setCoverageStatus] =
    useState<PlaybackPrepStatus>("pending");
  const [coverageMessage, setCoverageMessage] = useState<string | null>(null);
  const [recordedDates, setRecordedDates] = useState<string[] | null>(null);
  const [coverageRetryKey, setCoverageRetryKey] = useState(0);
  const [gapNotice, setGapNotice] = useState<string | null>(null);
  const [histUrl, setHistUrl] = useState<string | null>(null);
  const [histWindowStartMs, setHistWindowStartMs] = useState<number | null>(
    null
  );
  const [prepMessage, setPrepMessage] = useState<string | null>(null);
  const [prepCanRetry, setPrepCanRetry] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<HistoricalPlaybackRate>(1);
  const playbackRateRef = useRef<HistoricalPlaybackRate>(1);
  playbackRateRef.current = playbackRate;
  const [frameClock, setFrameClock] = useState("—");
  const [paused, setPaused] = useState(false);

  const [markStartUtcMs, setMarkStartUtcMs] = useState<number | null>(null);
  const [markEndUtcMs, setMarkEndUtcMs] = useState<number | null>(null);
  const [clipJobId, setClipJobId] = useState<string | null>(null);
  const [clipPhase, setClipPhase] = useState<
    "idle" | "preparing" | "ready" | "error"
  >("idle");
  const [clipStageMsg, setClipStageMsg] = useState<string | null>(null);
  const [clipFileName, setClipFileName] = useState<string | null>(null);
  const [clipDownloading, setClipDownloading] = useState(false);
  const [clipValidationMsg, setClipValidationMsg] = useState<string | null>(
    null
  );
  /** Progreso 0–100 mientras el NVR corta el tramo (scrub). */
  const [prepProgress, setPrepProgress] = useState(0);
  const prefetchTimerRef = useRef<number | null>(null);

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
  const timeValue = minutesToLabel(clampTimelineMin(selectedMin));
  const today = civilDateInTimeZone(timeZone);
  const oldestDate = shiftCivilDate(today, -30);
  const status = statusAtMinute(coverage, clampTimelineMin(selectedMin));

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
    if (status.kind === "recorded") return "Tramo grabado";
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

  const currentUtcMs = useCallback((): number => {
    if (mode === "history" && histWindowStartMs != null) {
      const t = histVideoRef.current?.currentTime ?? 0;
      return histWindowStartMs + t * 1000;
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
  }, [mode, histWindowStartMs, liveUi]);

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

    autoHistoryDateRef.current = null;
    setCoverageStatus("searching");
    setCoverageMessage(null);
    setGapNotice(null);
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

  // Frame clock ticker
  useEffect(() => {
    const tick = () => setFrameClock(formatFrameClock(currentUtcMs(), timeZone));
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [currentUtcMs, timeZone]);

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
    setClipValidationMsg(null);
    // Histórico arranca siempre en 1x al cambiar de fecha, modo o cámara.
    setPlaybackRate(1);
  }, [selectedDate, mode, assignmentId]);

  // Clip job poll con estados excluyentes y timeout terminal (10 min).
  useEffect(() => {
    if (!clipJobId || clipPhase !== "preparing") return;
    let cancelled = false;
    let timer: number | null = null;
    const startedAt = Date.now();

    const poll = async () => {
      if (Date.now() - startedAt >= CLIP_POLL_TIMEOUT_MS) {
        if (!cancelled) {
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
        return;
      }
      if (
        st.status === "failed" ||
        st.status === "expired" ||
        st.status === "error"
      ) {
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
  }, [clipJobId, clipPhase, clipFileName]);

  const goLive = () => {
    scrubGenRef.current += 1;
    if (prepPollRef.current != null) {
      window.clearTimeout(prepPollRef.current);
      prepPollRef.current = null;
    }
    playbackAbortRef.current?.abort();
    playbackAbortRef.current = null;
    setMode("live");
    setHistUrl(null);
    setHistWindowStartMs(null);
    setPrepMessage(null);
    setPrepCanRetry(false);
    setPlaybackRate(1);
    setGapNotice(null);
    setPaused(false);
  };

  const liveUnavailable = liveUi.phase === "blocked";
  const showingLiveVideo = mode === "live" && liveUi.phase === "live";
  const showingHistVideo = mode === "history" && Boolean(histUrl);
  const preparingHist =
    mode === "history" && !histUrl && Boolean(prepMessage);
  /** Sin directo público: la pantalla principal es elegir fecha/hora y ver grabación. */
  const showRevivePicker =
    !showingLiveVideo &&
    !showingHistVideo &&
    (liveUnavailable || mode === "history");

  const pickDate = (next: string) => {
    if (!next) return;
    if (next > today) return;
    if (next < oldestDate) {
      setCoverageMessage("Solo se pueden consultar los últimos 30 días");
      return;
    }
    // Solo volver al directo si realmente hay HLS público.
    if (next === today && liveUi.phase === "live") {
      goLive();
    } else if (next === today && liveUnavailable) {
      setMode("history");
      setHistUrl(null);
      setHistWindowStartMs(null);
      setPrepMessage(null);
    }
    onDateChange(next);
  };

  const watchRecording = () => {
    void loadHistoryAt(selectedDate, selectedMin);
  };

  // Prefetch del scrub al cambiar fecha/hora: cuando pulsan «Ver grabación»
  // el job suele estar ya en cola o listo (ahorra 10–30 s percibidos).
  useEffect(() => {
    if (!assignmentId || !camera?.offersDvr) return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") return;
    if (!liveUnavailable && selectedDate === today) return;
    if (histUrl) return;
    const st = statusAtMinute(coverage, clampTimelineMin(selectedMin));
    if (st.kind !== "recorded") return;
    if (prefetchTimerRef.current != null) {
      window.clearTimeout(prefetchTimerRef.current);
    }
    prefetchTimerRef.current = window.setTimeout(() => {
      const atIso = civilDateAndMinutesToUtcIso(
        selectedDate,
        clampTimelineMin(selectedMin),
        timeZone
      );
      void requestPlaybackAt(assignmentId, atIso).catch(() => {
        /* prefetch best-effort */
      });
    }, 700);
    return () => {
      if (prefetchTimerRef.current != null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
    };
  }, [
    assignmentId,
    camera?.offersDvr,
    coverageStatus,
    coverage,
    selectedDate,
    selectedMin,
    timeZone,
    liveUnavailable,
    today,
    histUrl,
  ]);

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
    async (date: string, minutes: number, segs?: CoverageSegment[]) => {
      if (!assignmentId || !camera?.offersDvr) {
        setPrepMessage("Grabaciones no disponibles en esta cámara");
        return;
      }

      const activeSegs = segs || coverage;
      let targetMin = clampTimelineMin(minutes);
      if (activeSegs.some((s) => s.kind === "recorded" || s.kind === "gap")) {
        const resolved = resolveMinutesForCoverage(targetMin, activeSegs);
        if (resolved == null) {
          setPrepMessage("Sin grabación en este horario");
          setMode("history");
          setHistUrl(null);
          return;
        }
        if (resolved !== targetMin) {
          targetMin = resolved;
          onMinutesChange(resolved);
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

      // Prefer local HLS archive window when covering this instant.
      if (
        liveUi.phase === "live" &&
        liveUi.clipWindow?.earliestUtc &&
        liveUi.clipWindow?.latestUtc
      ) {
        const earliest = Date.parse(liveUi.clipWindow.earliestUtc);
        const latest = Date.parse(liveUi.clipWindow.latestUtc);
        const at = Date.parse(atIso);
        if (
          Number.isFinite(earliest) &&
          Number.isFinite(latest) &&
          at >= earliest &&
          at <= latest + 2000
        ) {
          setMode("live");
          setHistUrl(null);
          setPrepMessage(null);
          const v = liveVideoRef.current;
          if (v && v.seekable.length > 0) {
            try {
              const edge = v.seekable.end(v.seekable.length - 1);
              const edgeUtc = latest;
              const targetMedia = edge - (edgeUtc - at) / 1000;
              v.currentTime = Math.max(0, Math.min(edge, targetMedia));
              void v.play();
            } catch {
              /* seek opcional en archivo HLS */
            }
          }
          return;
        }
      }

      setMode("history");
      setPrepMessage("Localizando tu jugada en el NVR…");
      setPrepProgress(8);
      setPrepCanRetry(false);
      setHistUrl(null);

      const scrubStageMessage = (tries: number): string => {
        if (tries < 3) return "Localizando tu jugada en el NVR…";
        if (tries < 8) return "Recortando el tramo de 90 s…";
        if (tries < 16) return "Subiendo el video seguro…";
        return "Casi listo…";
      };

      const attempt = async (tries: number) => {
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        setPrepProgress(Math.min(92, 8 + tries * 4));
        const result = await requestPlaybackAt(assignmentId, atIso, {
          signal: ac.signal,
        });
        if (scrubGenRef.current !== gen || ac.signal.aborted) return;
        if (result.status === "ready") {
          setPrepProgress(100);
          setHistUrl(result.playbackUrl);
          setHistWindowStartMs(
            result.windowStartAt
              ? Date.parse(result.windowStartAt)
              : Date.parse(atIso)
          );
          setPrepMessage(null);
          setPrepCanRetry(false);
          setPaused(false);
          return;
        }
        // Poll más corto: el cuello de botella es NVR→MP4 (~15–40 s), no el
        // intervalo de espera del cliente.
        if (
          (result.status === "searching" || result.status === "preparing") &&
          tries < 50
        ) {
          setPrepMessage(scrubStageMessage(tries));
          setPrepCanRetry(false);
          prepPollRef.current = window.setTimeout(() => {
            void attempt(tries + 1);
          }, 1200);
          return;
        }
        if (result.status === "searching" || result.status === "preparing") {
          setPrepMessage(
            "La grabación tardó demasiado en cargar. Intenta de nuevo."
          );
          setPrepProgress(0);
          setPrepCanRetry(true);
          return;
        }
        setPrepMessage(
          result.message ||
            (result.status === "error"
              ? "Error al cargar la grabación"
              : "Sin grabación en este horario")
        );
        setPrepCanRetry(
          result.status === "error" || result.status === "connector_offline"
        );
      };
      void attempt(0);
    },
    [
      assignmentId,
      camera?.offersDvr,
      timeZone,
      liveUi,
      coverage,
      resolveMinutesForCoverage,
      onMinutesChange,
    ]
  );

  // Cuando el inventario del día queda listo: una sola carga de histórico.
  useEffect(() => {
    if (!assignmentId || !camera?.offersDvr) return;
    if (coverageStatus !== "ready" && coverageStatus !== "gap") {
      return;
    }
    // Evitar el render inicial (coverage vacío + status aún no hidratado).
    if (!coverage.length) return;
    if (autoHistoryDateRef.current === selectedDate) return;

    // "Hoy" con directo real: no forzar histórico. Sin directo: el jugador
    // elige hora y pulsa «Ver grabación» (flujo tipo selector).
    if (
      selectedDate === civilDateInTimeZone(timeZone) &&
      liveUi.phase !== "blocked"
    ) {
      autoHistoryDateRef.current = selectedDate;
      return;
    }
    if (
      selectedDate === civilDateInTimeZone(timeZone) &&
      liveUi.phase === "blocked"
    ) {
      autoHistoryDateRef.current = selectedDate;
      setMode("history");
      return;
    }

    const hasRecorded = coverage.some((s) => s.kind === "recorded");
    if (!hasRecorded) {
      autoHistoryDateRef.current = selectedDate;
      scrubGenRef.current += 1;
      playbackAbortRef.current?.abort();
      setMode("history");
      setHistUrl(null);
      setHistWindowStartMs(null);
      setPrepMessage(
        coverageMessage || "Sin grabación en horario de cancha"
      );
      return;
    }

    autoHistoryDateRef.current = selectedDate;
    void loadHistoryAt(selectedDate, selectedMin, coverage);
  }, [
    assignmentId,
    camera?.offersDvr,
    coverageStatus,
    selectedDate,
    selectedMin,
    coverage,
    coverageMessage,
    loadHistoryAt,
    timeZone,
    liveUi.phase,
  ]);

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
      void requestPlaybackAt(assignmentId, new Date(nextAt).toISOString()).then(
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
    if (mode !== "history" || !histUrl) return;
    const v = histVideoRef.current;
    if (!v) return;
    v.src = histUrl;
    v.playbackRate = playbackRateRef.current;
    void v.play().catch(() => setPaused(true));
  }, [mode, histUrl]);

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

  const requestFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen();
    }
  };

  const onTimelinePointer = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const minutes = Math.round(
      RIVIERACAM_TIMELINE_START_MIN + ratio * timelineSpan
    );
    const clamped = clampTimelineMin(minutes);
    onMinutesChange(clamped);
    if (coverageStatus === "ready" || coverageStatus === "gap") {
      void loadHistoryAt(selectedDate, clamped);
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
      return;
    }
    if (res.status === "failed" || res.status === "error") {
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

  const markDurationSec =
    markStartUtcMs != null && markEndUtcMs != null
      ? Math.max(0, (markEndUtcMs - markStartUtcMs) / 1000)
      : null;

  const cams = court.cameras || [];

  return (
    <section className="rcam-player rcam-player--court" aria-label="Cancha">
      <button type="button" className="rcam-back" onClick={onBack}>
        ← Volver a canchas
      </button>
      <p className="rcam-find__meta">
        <span>{club.name}</span>
        <span aria-hidden="true"> · </span>
        <strong>{court.name}</strong>
        {camera ? (
          <>
            <span aria-hidden="true"> · </span>
            <span>{camera.angleLabel || camera.name}</span>
          </>
        ) : null}
      </p>

      {cams.length > 1 && onAngleChange ? (
        <div className="rcam-angle-row" role="group" aria-label="Ángulo">
          {cams.map((c) =>
            c.assignmentId ? (
              <button
                key={c.assignmentId}
                type="button"
                className={`rcam-chip${
                  c.assignmentId === assignmentId ? " is-active" : ""
                }`}
                onClick={() => onAngleChange(c.assignmentId as string)}
              >
                {c.angleLabel || c.name}
              </button>
            ) : null
          )}
        </div>
      ) : null}

      <div className="rcam-player__stage" ref={stageRef}>
        {showingLiveVideo ? (
          <RivieraCamLivePlayer
            ref={liveVideoRef}
            hlsUrl={liveUi.phase === "live" ? liveUi.hlsUrl : ""}
            onReceivingChange={setLiveReceiving}
          />
        ) : null}
        {mode === "live" && liveUi.phase === "loading" ? (
          <div className="rcam-player__frame">
            <p className="rcam-player__pending-title">Conectando…</p>
          </div>
        ) : null}
        {showingHistVideo ? (
          <div className="rcam-player__frame rcam-player__frame--video">
            <video
              ref={histVideoRef}
              className="rcam-player__video"
              aria-label="Grabación histórica"
              playsInline
              preload="auto"
              controls={false}
              onLoadedMetadata={(e) => {
                e.currentTarget.playbackRate = playbackRate;
              }}
              onPlay={(e) => {
                e.currentTarget.playbackRate = playbackRate;
              }}
            />
          </div>
        ) : null}
        {showRevivePicker ? (
          <div
            className={`rcam-player__frame rcam-revive${
              preparingHist ? " is-loading" : ""
            }`}
          >
            <div className="rcam-revive__glow" aria-hidden="true" />
            <div className="rcam-revive__inner">
              <p className="rcam-revive__eyebrow">Riviera Cam</p>
              <h2 className="rcam-revive__title">Revive tu jugada</h2>
              <p className="rcam-revive__copy">
                Fecha y hora de tu partido. Marcamos el clip y lo bajas al
                teléfono.
              </p>

              <div
                className="rcam-revive__days"
                role="group"
                aria-label="Fecha rápida"
              >
                <button
                  type="button"
                  className={`rcam-revive__day${
                    selectedDate === today ? " is-active" : ""
                  }`}
                  onClick={() => pickDate(today)}
                >
                  Hoy
                </button>
                <button
                  type="button"
                  className={`rcam-revive__day${
                    selectedDate === shiftCivilDate(today, -1) ? " is-active" : ""
                  }`}
                  onClick={() => pickDate(shiftCivilDate(today, -1))}
                >
                  Ayer
                </button>
                <label
                  className={`rcam-revive__day rcam-revive__day--file${
                    selectedDate !== today &&
                    selectedDate !== shiftCivilDate(today, -1)
                      ? " is-active"
                      : ""
                  }`}
                >
                  Otra
                  <input
                    className="rcam-date-hidden"
                    type="date"
                    value={selectedDate}
                    min={oldestDate}
                    max={today}
                    aria-label="Elegir otra fecha"
                    onChange={(e) => {
                      if (e.target.value) pickDate(e.target.value);
                    }}
                    onClick={(e) => {
                      const el = e.currentTarget;
                      try {
                        if (typeof el.showPicker === "function") el.showPicker();
                      } catch {
                        /* ignore */
                      }
                    }}
                  />
                </label>
              </div>

              <div
                className="rcam-revive__bar"
                role="group"
                aria-label="Buscar grabación"
              >
                <label className="rcam-revive__field">
                  <span className="rcam-revive__label">Fecha</span>
                  <input
                    type="date"
                    className="rcam-revive__input"
                    value={selectedDate}
                    min={oldestDate}
                    max={today}
                    onChange={(e) => {
                      if (e.target.value) pickDate(e.target.value);
                    }}
                  />
                </label>
                <label className="rcam-revive__field">
                  <span className="rcam-revive__label">Hora</span>
                  <input
                    type="time"
                    className="rcam-revive__input"
                    value={timeValue}
                    min="07:00"
                    max="22:59"
                    step={60}
                    onChange={(e) => {
                      const mins = labelToMinutes(e.target.value);
                      if (mins == null) return;
                      onMinutesChange(mins);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="rcam-revive__cta"
                  disabled={
                    preparingHist ||
                    coverageStatus === "searching" ||
                    coverageStatus === "pending" ||
                    !camera?.offersDvr
                  }
                  onClick={watchRecording}
                >
                  <TablerIcon name="player-play" size={18} />
                  {preparingHist ? "Preparando…" : "Ver grabación"}
                </button>
              </div>

              {preparingHist ? (
                <div className="rcam-revive__loading" role="status">
                  <div
                    className="rcam-revive__track"
                    aria-hidden="true"
                  >
                    <span
                      className="rcam-revive__fill"
                      style={{ width: `${prepProgress}%` }}
                    />
                  </div>
                  <p className="rcam-revive__status">{prepMessage}</p>
                  <p className="rcam-revive__hint">
                    El club corta ~90 s desde el disco del NVR. Suele tardar
                    15–40 s la primera vez.
                  </p>
                  {prepCanRetry ? (
                    <button
                      type="button"
                      className="rcam__btn rcam__btn--ghost"
                      onClick={watchRecording}
                    >
                      Reintentar
                    </button>
                  ) : null}
                </div>
              ) : (
                <p className="rcam-revive__status" role="status">
                  {formatLongCivilDate(selectedDate)} · {statusLineText}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {!showRevivePicker ? (
        <p className="rcam-frame-clock" aria-live="polite">
          {frameClock}
          {mode === "live" && liveReceiving ? (
            <span className="rcam-frame-clock__live"> · En vivo</span>
          ) : null}
          {mode === "history" ? (
            <span className="rcam-frame-clock__hist"> · Grabación</span>
          ) : null}
        </p>
      ) : null}

      {!showRevivePicker ? (
        <div className="rcam-player__controls" aria-label="Controles">
          <div className="rcam-player__controls-group">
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
              disabled={
                mode === "live"
                  ? liveUi.phase !== "live" || (!liveReceiving && !paused)
                  : !histUrl
              }
            >
              {paused ? "Reproducir" : "Pausar"}
            </button>
            <button
              type="button"
              className="rcam-ctrl"
              onClick={() => seekBy(10)}
            >
              +10 s
            </button>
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
          <button
            type="button"
            className="rcam-ctrl rcam-ctrl--fullscreen"
            onClick={requestFullscreen}
          >
            <TablerIcon name="maximize" size={16} />
            Pantalla completa
          </button>
        </div>
      ) : null}

      {mode === "history" && histUrl ? (
        <div
          className="rcam-angle-row"
          role="group"
          aria-label="Velocidad de reproducción"
        >
          {HISTORICAL_PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              className={`rcam-chip${playbackRate === rate ? " is-active" : ""}`}
              onClick={() => setPlaybackRate(rate)}
            >
              {rate}x
            </button>
          ))}
        </div>
      ) : null}

      <div
        className={`rcam-timeblock${
          showRevivePicker ? " rcam-timeblock--compact" : ""
        }`}
      >
        <div className="rcam-timeblock__head">
          <div className="rcam-date-chips" role="group" aria-label="Fecha">
            <button
              type="button"
              className={`rcam-chip${selectedDate === today ? " is-active" : ""}`}
              onClick={() => pickDate(today)}
            >
              Hoy
            </button>
            <button
              type="button"
              className={`rcam-chip${
                selectedDate === shiftCivilDate(today, -1) ? " is-active" : ""
              }`}
              onClick={() => pickDate(shiftCivilDate(today, -1))}
            >
              Ayer
            </button>
            <label
              className={`rcam-chip rcam-chip--file${
                selectedDate !== today &&
                selectedDate !== shiftCivilDate(today, -1)
                  ? " is-active"
                  : ""
              }`}
            >
              Otra fecha
              <input
                className="rcam-date-hidden"
                type="date"
                value={selectedDate}
                min={oldestDate}
                max={today}
                aria-label="Elegir otra fecha"
                onChange={(e) => {
                  if (e.target.value) pickDate(e.target.value);
                }}
                onClick={(e) => {
                  // iOS a veces necesita showPicker() tras el tap del label.
                  const el = e.currentTarget;
                  try {
                    if (typeof el.showPicker === "function") {
                      el.showPicker();
                    }
                  } catch {
                    /* Safari antiguo / gesto ya consumido */
                  }
                }}
              />
            </label>
          </div>
          <label className="rcam-goto">
            Hora
            <input
              type="time"
              value={timeValue}
              min="07:00"
              max="22:59"
              step={60}
              onChange={(e) => {
                const mins = labelToMinutes(e.target.value);
                if (mins == null) return;
                onMinutesChange(mins);
                if (
                  coverageStatus === "ready" ||
                  coverageStatus === "gap"
                ) {
                  void loadHistoryAt(selectedDate, mins);
                }
              }}
            />
          </label>
        </div>
        <div className="rcam-timeblock__timeline-wrap">
          <p className="rcam-status-line rcam-timeblock__status">
            {formatLongCivilDate(selectedDate)} · {statusLineText}
          </p>
          {coverageStatus === "error" ? (
            <button
              type="button"
              className="rcam__btn rcam__btn--ghost"
              onClick={() => setCoverageRetryKey((k) => k + 1)}
            >
              Reintentar
            </button>
          ) : null}
          {gapNotice ? (
            <p className="rcam-cta__msg" role="status">
              {gapNotice}
            </p>
          ) : null}
          <div
            className="rcam-timeline"
            role="slider"
            aria-valuemin={RIVIERACAM_TIMELINE_START_MIN}
            aria-valuemax={RIVIERACAM_TIMELINE_END_MIN}
            aria-valuenow={clampTimelineMin(selectedMin)}
            aria-label="Línea de tiempo"
            tabIndex={0}
            onPointerDown={onTimelinePointer}
          >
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
        </div>
        <ul className="rcam-legend">
          <li>
            <span className="rcam-legend__swatch rcam-legend__swatch--recorded" />
            Grabado
          </li>
          <li>
            <span className="rcam-legend__swatch rcam-legend__swatch--gap" />
            Hueco
          </li>
        </ul>
      </div>

      <div className="rcam-clip-panel">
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
        {markStartUtcMs != null ? (
          <p className="rcam-status-line rcam-clip-panel__help">
            Inicio: {formatFrameClock(markStartUtcMs, timeZone)}
            {markEndUtcMs != null ? (
              <>
                {" → "}
                Fin: {formatFrameClock(markEndUtcMs, timeZone)}
                {markDurationSec != null
                  ? ` · ${markDurationSec.toFixed(0)} s`
                  : ""}
              </>
            ) : (
              " · elige el fin"
            )}
          </p>
        ) : (
          <p className="rcam-status-line rcam-clip-panel__help">
            Marca inicio y fin sobre el video que estás viendo para descargar
            la jugada.
          </p>
        )}
        {clipValidationMsg ? (
          <p className="rcam-cta__msg" role="status">
            {clipValidationMsg}
          </p>
        ) : clipPhase !== "idle" && clipStageMsg ? (
          <p className="rcam-cta__msg" role="status">
            {clipStageMsg}
          </p>
        ) : null}
        <div className="rcam-live-actions rcam-clip-panel__download-row">
          {clipPhase === "ready" && clipJobId ? (
            <button
              type="button"
              className="rcam__btn rcam__btn--primary rcam-clip-panel__download"
              disabled={clipDownloading}
              onClick={() => void handleSaveSignedClip()}
            >
              <TablerIcon name="download" size={16} />
              {clipDownloading ? "Generando enlace…" : "Listo, descargar"}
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
                : "Descargar jugada"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export default RivieraCamCourtPlayer;
