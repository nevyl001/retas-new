import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import Hls from "hls.js";
import {
  LIVE_SOFT_RECOVERY_MS,
  checkGo2rtcStreamHealth,
  deriveGo2rtcPlayUrls,
  isFatalHlsManifestMissing,
  nextLiveBackoffMs,
  shouldPreferMp4Primary,
  type Go2rtcStreamHealth,
} from "../../lib/rivieracam/liveStreamHealth";

type Props = {
  hlsUrl: string;
  /** Ignorado para URLs HLS (.m3u8): WebRTC no atraviesa Cloudflare Tunnel. */
  webrtcUrl?: string | null;
  muted?: boolean;
  onMutedChange?: (muted: boolean) => void;
  onReceivingChange?: (receiving: boolean) => void;
  onSignalCut?: () => void;
  onFatal?: () => void;
  onSeekableUpdate?: () => void;
  onSeeking?: React.ReactEventHandler<HTMLVideoElement>;
  /** Sello Riviera Open sobre el video (pantalla completa / grabación). */
  showBrandWatermark?: boolean;
  /** Mensaje cuando el túnel no responde. */
  unavailableMessage?: string;
  /**
   * Badge técnico bajo Reintentar (admin/organizador del club).
   * Jugadores públicos: UI limpia sin detalle HTTP/RTSP.
   */
  showAdminDiagnostics?: boolean;
};

type UiState =
  | "connecting"
  | "waiting_signal"
  | "offline"
  | "needs_gesture"
  | "playing"
  | "error";

const MP4_FALLBACK_MS = 2_000;
const OFFLINE_MSG = "Cámara fuera de línea en este momento";
const WAITING_MSG = "Esperando señal de la cámara…";

export function sdpHasActiveAudio(sdp: string): boolean {
  const audioIdx = sdp.search(/^m=audio\s+\d+/m);
  if (audioIdx < 0) return false;
  const tail = sdp.slice(audioIdx);
  const nextMedia = tail.slice(1).search(/^m=/m);
  const audioSection = nextMedia >= 0 ? tail.slice(0, nextMedia + 1) : tail;
  const mLine = audioSection.match(/^m=audio\s+(\d+)/m);
  if (!mLine || Number(mLine[1]) <= 0) return false;
  return !/^a=inactive$/m.test(audioSection);
}

export function isHlsStreamUrl(url: string): boolean {
  return /\.m3u8(\?|#|$)/i.test(url) || url.includes(".m3u8");
}

/** URL limpia del buffer HLS: sin `mp4`, para MPEG-TS estándar. */
export function cleanLiveStreamUrl(url: string): string {
  const raw = String(url || "").trim();
  if (!raw.includes("/api/stream.m3u8")) return raw;
  try {
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(raw);
    const parsed = new URL(raw, "https://live-padelito.rivieraopen.com");
    parsed.searchParams.delete("mp4");
    const href = parsed.toString();
    if (absolute) return href;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return raw
      .replace(/([?&])mp4(?:=[^&]*)?/gi, "$1")
      .replace(/[?&]$/, "")
      .replace(/\?&/, "?")
      .replace(/&&+/g, "&");
  }
}

/** @deprecated Usar cleanLiveStreamUrl. Se conserva el nombre por llamadas previas. */
export function withGo2rtcMp4(url: string): string {
  return cleanLiveStreamUrl(url);
}

/**
 * Safari / iOS móvil: nativo solo si no hay MSE y el video admite HLS.
 * Chrome/Edge/Brave/Firefox usan hls.js cuando Hls.isSupported().
 */
export function shouldUseNativeHls(video: HTMLVideoElement): boolean {
  return (
    !Hls.isSupported() &&
    video.canPlayType("application/vnd.apple.mpegurl") !== ""
  );
}

export function canUseNativeHls(video: HTMLVideoElement): boolean {
  return shouldUseNativeHls(video);
}

function formatMediaError(err: MediaError | null | undefined): string | null {
  if (!err) return null;
  const parts = [`code=${err.code}`];
  if (err.message) parts.push(err.message);
  return parts.join(" · ");
}

function clearVideoElement(video: HTMLVideoElement): void {
  video.srcObject = null;
  video.removeAttribute("src");
  try {
    video.load();
  } catch {
    /* jsdom / algunos engines */
  }
}

function destroyHlsInstance(hlsRef: React.MutableRefObject<Hls | null>): void {
  if (!hlsRef.current) return;
  try {
    hlsRef.current.destroy();
  } catch {
    /* ignore */
  }
  hlsRef.current = null;
}

function diagnosticFromHealth(health: Go2rtcStreamHealth): string {
  return health.diagnostic;
}

/**
 * Reproductor del directo:
 * 1) Preflight go2rtc `/api/streams` (sin hls.js si 404 / sin señal).
 * 2) Motor primario MP4/MSE (arranque rápido) → fallback HLS baja latencia.
 * 3) Fatal 404 → destroy inmediato + backoff; timers pausados si document.hidden.
 */
export const RivieraCamLivePlayer = forwardRef<HTMLVideoElement, Props>(
  function RivieraCamLivePlayer(
    {
      hlsUrl,
      webrtcUrl: _webrtcUrl = null,
      muted = true,
      onMutedChange,
      onReceivingChange,
      onSignalCut,
      onFatal,
      onSeekableUpdate,
      onSeeking,
      showBrandWatermark = false,
      unavailableMessage = "La cámara no está transmitiendo en este momento.",
      showAdminDiagnostics = false,
    },
    ref
  ) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const mutedRef = useRef(muted);
    mutedRef.current = muted;
    const onMutedChangeRef = useRef(onMutedChange);
    onMutedChangeRef.current = onMutedChange;
    const attemptRef = useRef(0);
    const [ui, setUi] = useState<UiState>("connecting");
    const [msg, setMsg] = useState("Conectando señal en vivo…");
    const [techDetail, setTechDetail] = useState<string | null>(null);
    const [reloadToken, setReloadToken] = useState(0);
    const [tabVisible, setTabVisible] = useState(
      () => typeof document === "undefined" || document.visibilityState === "visible"
    );

    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

    useEffect(() => {
      const onVis = () => {
        setTabVisible(document.visibilityState === "visible");
      };
      document.addEventListener("visibilitychange", onVis);
      return () => document.removeEventListener("visibilitychange", onVis);
    }, []);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !hlsUrl) return;
      if (!tabVisible) {
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        return;
      }

      const streamUrl = cleanLiveStreamUrl(hlsUrl);
      const derived = deriveGo2rtcPlayUrls(streamUrl);

      let cancelled = false;
      let sawPlaying = false;
      let softRetryTimer: number | null = null;
      let hardStallTimer: number | null = null;
      let recoveryTimer: number | null = null;
      let mp4FallbackTimer: number | null = null;
      let progressWatch: number | null = null;
      let lastMediaTime = -1;
      let lastAdvanceAt = Date.now();
      let engine: "mp4" | "hls" | null = null;
      let onMp4Fail: (() => void) | null = null;

      destroyHlsInstance(hlsRef);
      clearVideoElement(video);

      setUi("connecting");
      setMsg("Conectando señal en vivo…");
      setTechDetail(null);
      onReceivingChange?.(false);

      const clearAllTimers = () => {
        if (softRetryTimer != null) {
          window.clearTimeout(softRetryTimer);
          softRetryTimer = null;
        }
        if (hardStallTimer != null) {
          window.clearTimeout(hardStallTimer);
          hardStallTimer = null;
        }
        if (recoveryTimer != null) {
          window.clearTimeout(recoveryTimer);
          recoveryTimer = null;
        }
        if (mp4FallbackTimer != null) {
          window.clearTimeout(mp4FallbackTimer);
          mp4FallbackTimer = null;
        }
        if (progressWatch != null) {
          window.clearInterval(progressWatch);
          progressWatch = null;
        }
      };

      const applyVideoMute = (nextMuted: boolean) => {
        video.defaultMuted = nextMuted;
        video.muted = nextMuted;
        if (nextMuted) {
          video.setAttribute("muted", "");
        } else {
          video.removeAttribute("muted");
          video.volume = 1;
        }
      };

      const revealVideo = () => {
        if (video.readyState < 2) return;
        video.style.opacity = "1";
        video.style.visibility = "visible";
        video.classList.add("rcam-player__video--ready");
      };

      const markPlaying = () => {
        if (cancelled) return;
        revealVideo();
        sawPlaying = true;
        attemptRef.current = 0;
        clearAllTimers();
        setUi("playing");
        setMsg("");
        setTechDetail(null);
        onReceivingChange?.(true);
      };

      const markWaiting = () => {
        if (cancelled) return;
        onReceivingChange?.(false);
        onSignalCut?.();
      };

      const scheduleAutoRetry = (reason: string) => {
        if (cancelled) return;
        const delay = nextLiveBackoffMs(attemptRef.current);
        attemptRef.current += 1;
        console.warn("[RivieraCamLive]", reason, `retry_in=${delay}ms`);
        recoveryTimer = window.setTimeout(() => {
          if (cancelled) return;
          setReloadToken((n) => n + 1);
        }, delay);
      };

      const enterOffline = (text: string, detail: string | null, fatal = true) => {
        if (cancelled) return;
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        clearAllTimers();
        setUi("offline");
        setMsg(text || OFFLINE_MSG);
        setTechDetail(detail);
        onReceivingChange?.(false);
        if (fatal) onFatal?.();
        // Sondeo suave de recuperación cada 15s (pausado vía tabVisible).
        recoveryTimer = window.setTimeout(() => {
          if (cancelled) return;
          setReloadToken((n) => n + 1);
        }, LIVE_SOFT_RECOVERY_MS);
      };

      const enterWaitingSignal = (detail: string | null) => {
        if (cancelled) return;
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        clearAllTimers();
        setUi("waiting_signal");
        setMsg(WAITING_MSG);
        setTechDetail(detail);
        onReceivingChange?.(false);
        scheduleAutoRetry("waiting_signal");
      };

      const markError = (text: string, detail?: string | null) => {
        if (cancelled) return;
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        clearAllTimers();
        const withUrl = [detail, streamUrl].filter(Boolean).join(" · ");
        if (withUrl) console.warn("[RivieraCamLive]", withUrl);
        setUi("error");
        setMsg(text || unavailableMessage);
        setTechDetail(withUrl || streamUrl);
        onReceivingChange?.(false);
        onFatal?.();
        scheduleAutoRetry(detail || "playback_error");
      };

      const onPlaying = () => markPlaying();
      const onTimeUpdate = () => {
        revealVideo();
        if (video.currentTime > 0) markPlaying();
      };
      const onReveal = () => revealVideo();
      const onWaiting = () => markWaiting();
      const onPause = () => onReceivingChange?.(false);
      const onVidError = () => {
        if (cancelled) return;
        if (hlsRef.current) {
          console.warn("[RivieraCamLive]", formatMediaError(video.error));
          return;
        }
        if (engine === "mp4" && !sawPlaying) {
          // Fallback a HLS sin marcar error todavía.
          return;
        }
        const detail = formatMediaError(video.error);
        if (!sawPlaying) {
          markError(unavailableMessage, detail);
        }
      };

      const onLoadedMetadata = () => {
        if (cancelled) return;
        video.play().catch(() => {});
      };
      const onCanPlay = () => {
        if (cancelled) return;
        video.play().catch(() => {});
      };

      video.addEventListener("playing", onPlaying);
      video.addEventListener("timeupdate", onTimeUpdate);
      video.addEventListener("loadeddata", onReveal);
      video.addEventListener("canplay", onReveal);
      video.addEventListener("waiting", onWaiting);
      video.addEventListener("pause", onPause);
      video.addEventListener("error", onVidError);

      const cleanupMedia = () => {
        clearAllTimers();
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("timeupdate", onTimeUpdate);
        video.removeEventListener("loadeddata", onReveal);
        video.removeEventListener("canplay", onReveal);
        video.removeEventListener("waiting", onWaiting);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("error", onVidError);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("canplay", onCanPlay);
        if (onMp4Fail) {
          video.removeEventListener("error", onMp4Fail);
          onMp4Fail = null;
        }
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
      };

      const startHlsJs = (url: string) => {
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("canplay", onCanPlay);
        engine = "hls";

        const sameOriginProxy =
          typeof window !== "undefined" &&
          (url.startsWith(window.location.origin) || url.startsWith("/"));

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          liveSyncDurationCount: 1,
          liveMaxLatencyDurationCount: 6,
          maxBufferLength: 10,
          maxMaxBufferLength: 20,
          backBufferLength: 0,
          manifestLoadingTimeOut: 8_000,
          levelLoadingTimeOut: 8_000,
          fragLoadingTimeOut: 12_000,
          manifestLoadingMaxRetry: 2,
          levelLoadingMaxRetry: 2,
          fragLoadingMaxRetry: 2,
          xhrSetup: (xhr) => {
            xhr.withCredentials = sameOriginProxy;
          },
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || hlsRef.current !== hls) return;
          video.play().catch(() => {});
        });
        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          if (cancelled || hlsRef.current !== hls) return;
          video.play().catch(() => {});
          if (video.currentTime > 0 || video.readyState >= 2) {
            markPlaying();
          }
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || hlsRef.current !== hls) return;
          const detail = [
            data.type,
            data.details,
            data.fatal ? "fatal" : "nonfatal",
            data.response?.code != null ? `http=${data.response.code}` : null,
          ]
            .filter(Boolean)
            .join(" · ");

          if (!data.fatal) return;

          // 404 / manifiesto ausente: destruir YA — sin reintentos internos de hls.js.
          if (isFatalHlsManifestMissing(data) || data.response?.code === 404) {
            destroyHlsInstance(hlsRef);
            enterOffline(OFFLINE_MSG, "Estado: Stream no encontrado (404)");
            return;
          }

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            destroyHlsInstance(hlsRef);
            console.warn("[RivieraCamLive]", detail);
            markError(unavailableMessage, detail);
            return;
          }

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            console.warn("[RivieraCamLive]", detail);
            try {
              hls.recoverMediaError();
            } catch {
              destroyHlsInstance(hlsRef);
              markError(unavailableMessage, detail);
            }
            return;
          }

          destroyHlsInstance(hlsRef);
          markError(unavailableMessage, detail);
        });
      };

      const startNativeHls = (url: string) => {
        destroyHlsInstance(hlsRef);
        engine = "hls";
        const sameOriginProxy =
          typeof window !== "undefined" &&
          (url.startsWith(window.location.origin) || url.startsWith("/"));
        if (sameOriginProxy) video.crossOrigin = "use-credentials";
        else video.removeAttribute("crossorigin");
        clearVideoElement(video);
        video.setAttribute("playsinline", "");
        video.playsInline = true;
        video.autoplay = true;
        applyVideoMute(true);
        video.muted = true;
        video.addEventListener("loadedmetadata", onLoadedMetadata);
        video.addEventListener("canplay", onCanPlay);
        video.src = url;
        video.play().catch(() => {});
      };

      const startHls = (url: string) => {
        if (shouldUseNativeHls(video)) {
          startNativeHls(url);
          return;
        }
        if (Hls.isSupported()) {
          startHlsJs(url);
          return;
        }
        markError(
          "Este navegador no puede reproducir el directo.",
          "no_native_hls_and_no_mse"
        );
      };

      const startMp4Primary = (mp4Url: string, hlsFallbackUrl: string) => {
        engine = "mp4";
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        video.setAttribute("playsinline", "");
        video.playsInline = true;
        video.autoplay = true;
        applyVideoMute(mutedRef.current);
        video.addEventListener("loadedmetadata", onLoadedMetadata);
        video.addEventListener("canplay", onCanPlay);
        video.src = mp4Url;
        video.play().catch(() => {});

        mp4FallbackTimer = window.setTimeout(() => {
          if (cancelled || sawPlaying) return;
          console.warn("[RivieraCamLive]", "mp4_primary_timeout → hls_fallback");
          video.removeEventListener("loadedmetadata", onLoadedMetadata);
          video.removeEventListener("canplay", onCanPlay);
          clearVideoElement(video);
          startHls(hlsFallbackUrl);
        }, MP4_FALLBACK_MS);

        onMp4Fail = () => {
          if (cancelled || sawPlaying || engine !== "mp4") return;
          if (mp4FallbackTimer != null) {
            window.clearTimeout(mp4FallbackTimer);
            mp4FallbackTimer = null;
          }
          console.warn("[RivieraCamLive]", "mp4_primary_error → hls_fallback");
          if (onMp4Fail) {
            video.removeEventListener("error", onMp4Fail);
            onMp4Fail = null;
          }
          video.removeEventListener("loadedmetadata", onLoadedMetadata);
          video.removeEventListener("canplay", onCanPlay);
          clearVideoElement(video);
          startHls(hlsFallbackUrl);
        };
        video.addEventListener("error", onMp4Fail);
      };

      const startPlayback = () => {
        if (cancelled) return;
        setUi("connecting");
        setMsg("Conectando señal en vivo…");

        hardStallTimer = window.setTimeout(() => {
          if (cancelled || sawPlaying) return;
          markError(unavailableMessage, "hls_stall_30s");
        }, 30_000);

        progressWatch = window.setInterval(() => {
          if (cancelled) return;
          revealVideo();
          const t = video.currentTime;
          if (Number.isFinite(t) && Math.abs(t - lastMediaTime) > 0.05) {
            lastMediaTime = t;
            lastAdvanceAt = Date.now();
            return;
          }
          if (Date.now() - lastAdvanceAt < 8_000) return;
          lastAdvanceAt = Date.now();
          if (hlsRef.current) {
            try {
              hlsRef.current.startLoad();
              void video.play().catch(() => {});
            } catch {
              /* siguiente ciclo */
            }
          }
        }, 1_000);

        const preferMp4 =
          derived &&
          shouldPreferMp4Primary(video, Hls.isSupported());

        if (preferMp4 && derived) {
          startMp4Primary(derived.mp4Url, streamUrl);
          return;
        }
        startHls(streamUrl);
      };

      const runPreflightThenPlay = async () => {
        if (!derived) {
          // Origen no-go2rtc (p. ej. Cloudflare): HLS directo.
          startPlayback();
          return;
        }

        const health = await checkGo2rtcStreamHealth(streamUrl);
        if (cancelled) return;

        if (health.status === "missing") {
          enterOffline(OFFLINE_MSG, diagnosticFromHealth(health));
          return;
        }
        if (health.status === "waiting_signal") {
          enterWaitingSignal(diagnosticFromHealth(health));
          return;
        }
        if (health.status === "unreachable") {
          // Túnel caído: no martillar hls.js; UI limpia + sondeo 15s.
          enterOffline(OFFLINE_MSG, diagnosticFromHealth(health), true);
          return;
        }

        startPlayback();
      };

      void runPreflightThenPlay();

      return () => {
        cancelled = true;
        cleanupMedia();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hlsUrl, reloadToken, unavailableMessage, tabVisible]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      video.defaultMuted = muted;
      video.muted = muted;
      if (muted) {
        video.setAttribute("muted", "");
        return;
      }
      video.removeAttribute("muted");
      video.volume = 1;
      if (video.paused && (video.currentSrc || video.srcObject)) {
        void video.play().catch(() => {
          video.defaultMuted = true;
          video.muted = true;
          video.setAttribute("muted", "");
          onMutedChangeRef.current?.(true);
        });
      }
    }, [muted]);

    const handleGesturePlay = async () => {
      const video = videoRef.current;
      if (!video) return;
      try {
        video.defaultMuted = false;
        video.muted = false;
        video.removeAttribute("muted");
        video.volume = 1;
        await video.play();
        onMutedChangeRef.current?.(false);
      } catch {
        try {
          video.defaultMuted = true;
          video.muted = true;
          video.setAttribute("muted", "");
          await video.play();
          onMutedChangeRef.current?.(true);
          setMsg("Reproduciendo en silencio — toca de nuevo para audio");
        } catch {
          console.error(
            "[RivieraCamLive]",
            formatMediaError(video.error) || "gesture_play_failed"
          );
          setUi("error");
          setMsg(unavailableMessage);
        }
      }
    };

    const handleVolumeChange = () => {
      const video = videoRef.current;
      if (!video) return;
      const nextMuted = video.muted || video.volume === 0;
      if (nextMuted !== mutedRef.current) {
        mutedRef.current = nextMuted;
        onMutedChangeRef.current?.(nextMuted);
      }
    };

    const handleRetry = () => {
      attemptRef.current = 0;
      setTechDetail(null);
      setReloadToken((n) => n + 1);
    };

    const showOverlay =
      ui === "connecting" ||
      ui === "error" ||
      ui === "needs_gesture" ||
      ui === "offline" ||
      ui === "waiting_signal";

    const showRetry =
      ui === "error" ||
      ui === "offline" ||
      ui === "waiting_signal" ||
      ui === "connecting";

    const overlayTitle =
      ui === "error" || ui === "offline"
        ? "Transmisión en vivo no disponible"
        : null;

    return (
      <div className="rcam-player__frame rcam-player__frame--video">
        {ui === "playing" ? (
          <span className="rcam-live-badge" aria-live="polite">
            <span className="rcam-live-badge__dot" aria-hidden="true" />
            En vivo
          </span>
        ) : null}
        <video
          ref={videoRef}
          aria-label="Transmisión en vivo"
          className="rcam-player__video"
          controls={false}
          playsInline
          muted={muted}
          autoPlay
          onLoadedData={(e) => {
            if (e.currentTarget.readyState >= 2) {
              e.currentTarget.style.opacity = "1";
              e.currentTarget.style.visibility = "visible";
            }
          }}
          onCanPlay={(e) => {
            if (e.currentTarget.readyState >= 2) {
              e.currentTarget.style.opacity = "1";
              e.currentTarget.style.visibility = "visible";
            }
          }}
          preload="auto"
          onVolumeChange={handleVolumeChange}
          onLoadedMetadata={onSeekableUpdate}
          onDurationChange={onSeekableUpdate}
          onProgress={onSeekableUpdate}
          onTimeUpdate={onSeekableUpdate}
          onSeeked={onSeekableUpdate}
          onSeeking={onSeeking}
        />
        {showOverlay ? (
          <div className="rcam-live-overlay" role="status">
            {overlayTitle ? (
              <p className="rcam-live-offline-stage__title">{overlayTitle}</p>
            ) : null}
            <p
              className={
                ui === "error" || ui === "offline"
                  ? "rcam-live-offline-stage__desc"
                  : "rcam-live-overlay__msg"
              }
            >
              {msg}
            </p>
            {showAdminDiagnostics &&
            techDetail &&
            (ui === "error" || ui === "offline" || ui === "waiting_signal") ? (
              <p className="rcam-live-overlay__tech" aria-live="polite">
                {techDetail}
              </p>
            ) : null}
            {ui === "needs_gesture" ? (
              <button
                type="button"
                className="rcam__btn rcam__btn--primary"
                onClick={() => void handleGesturePlay()}
              >
                Ver en vivo
              </button>
            ) : null}
            {showRetry ? (
              <button
                type="button"
                className={
                  ui === "connecting"
                    ? "rcam__btn rcam__btn--ghost"
                    : "rcam__btn rcam__btn--primary"
                }
                onClick={handleRetry}
              >
                Reintentar
              </button>
            ) : null}
          </div>
        ) : null}
        {showBrandWatermark && ui === "playing" ? (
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
              <span className="rcam-stage-watermark__sub">en Riviera Open</span>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
);
