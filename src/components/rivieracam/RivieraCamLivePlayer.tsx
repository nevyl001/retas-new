import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import Hls from "hls.js";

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
};

type UiState = "connecting" | "needs_gesture" | "playing" | "error";

const LIVE_STALL_MS = 30_000;
const LIVE_RETRY_AT_MS = 12_000;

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

/**
 * Reproductor del directo por HLS:
 * - URLs .m3u8 nunca usan WebRTC.
 * - Camino A: nativo (iOS/Safari móvil) cuando !Hls.isSupported() && canPlayType(mpegurl).
 * - Camino B: hls.js cuando Hls.isSupported().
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
    },
    ref
  ) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const mutedRef = useRef(muted);
    mutedRef.current = muted;
    const onMutedChangeRef = useRef(onMutedChange);
    onMutedChangeRef.current = onMutedChange;
    const [ui, setUi] = useState<UiState>("connecting");
    const [msg, setMsg] = useState("Conectando señal en vivo…");
    const [techDetail, setTechDetail] = useState<string | null>(null);
    const [reloadToken, setReloadToken] = useState(0);

    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !hlsUrl) return;

      // URL intacta: no reescribir a /api/webrtc, /stream.html ni proxy.
      const streamUrl = cleanLiveStreamUrl(hlsUrl);

      let cancelled = false;
      let sawPlaying = false;
      let didSoftRetry = false;
      let lastTechDetail: string | null = null;
      let softRetryTimer: number | null = null;
      let hardStallTimer: number | null = null;
      let progressWatch: number | null = null;
      let lastMediaTime = -1;
      let lastAdvanceAt = Date.now();

      destroyHlsInstance(hlsRef);
      clearVideoElement(video);

      setUi("connecting");
      setMsg("Conectando señal en vivo…");
      setTechDetail(null);
      onReceivingChange?.(false);

      const rememberTech = (detail: string | null | undefined) => {
        if (!detail) return;
        lastTechDetail = detail;
        console.warn("[RivieraCamLive]", detail);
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

      const clearStallTimers = () => {
        if (softRetryTimer != null) {
          window.clearTimeout(softRetryTimer);
          softRetryTimer = null;
        }
        if (hardStallTimer != null) {
          window.clearTimeout(hardStallTimer);
          hardStallTimer = null;
        }
        if (progressWatch != null) {
          window.clearInterval(progressWatch);
          progressWatch = null;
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
        clearStallTimers();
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
      const markError = (text: string, detail?: string | null) => {
        if (cancelled) return;
        const withUrl = [detail, streamUrl].filter(Boolean).join(" · ");
        if (withUrl) {
          console.warn("[RivieraCamLive]", withUrl);
        }
        setUi("error");
        setMsg(text || unavailableMessage);
        setTechDetail(withUrl || streamUrl);
        onReceivingChange?.(false);
        onFatal?.();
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
        if (hlsRef.current) {
          rememberTech(formatMediaError(video.error));
          return;
        }
        const detail = formatMediaError(video.error);
        if (!sawPlaying && !didSoftRetry) {
          rememberTech(detail);
          return;
        }
        markError(unavailableMessage, detail);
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

      const softReloadHls = () => {
        if (cancelled || sawPlaying) return;
        didSoftRetry = true;
        setMsg("Señal lenta — reintentando…");
        if (hlsRef.current) {
          try {
            hlsRef.current.startLoad();
          } catch {
            /* ignore */
          }
          return;
        }
        if (shouldUseNativeHls(video)) {
          destroyHlsInstance(hlsRef);
          clearVideoElement(video);
          video.src = streamUrl;
          video.play().catch(() => {});
        }
      };

      softRetryTimer = window.setTimeout(() => {
        if (cancelled || sawPlaying) return;
        softReloadHls();
      }, LIVE_RETRY_AT_MS);

      hardStallTimer = window.setTimeout(() => {
        if (cancelled || sawPlaying) return;
        const detail =
          lastTechDetail ||
          formatMediaError(video.error) ||
          "hls_stall_30s";
        markError(unavailableMessage, detail);
      }, LIVE_STALL_MS);

      progressWatch = window.setInterval(() => {
        if (cancelled) return;
        revealVideo();
        const t = video.currentTime;
        if (Number.isFinite(t) && Math.abs(t - lastMediaTime) > 0.05) {
          lastMediaTime = t;
          lastAdvanceAt = Date.now();
          return;
        }
        if (Date.now() - lastAdvanceAt < 8000) return;
        lastAdvanceAt = Date.now();
        if (hlsRef.current) {
          try {
            hlsRef.current.loadSource(streamUrl);
            hlsRef.current.startLoad();
            void video.play().catch(() => {});
          } catch {
            /* el siguiente ciclo vuelve a intentar */
          }
          return;
        }
        try {
          video.load();
          video.src = streamUrl;
          void video.play().catch(() => {});
        } catch {
          /* Safari nativo: el siguiente ciclo vuelve a intentar */
        }
      }, 1000);

      const cleanupMedia = () => {
        clearStallTimers();
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("timeupdate", onTimeUpdate);
        video.removeEventListener("loadeddata", onReveal);
        video.removeEventListener("canplay", onReveal);
        video.removeEventListener("waiting", onWaiting);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("error", onVidError);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("canplay", onCanPlay);
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
      };

      const startHlsJs = () => {
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("canplay", onCanPlay);

        const sameOriginProxy =
          typeof window !== "undefined" &&
          (streamUrl.startsWith(window.location.origin) ||
            streamUrl.startsWith("/"));

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          liveSyncDurationCount: 1,
          liveMaxLatencyDurationCount: 6,
          maxBufferLength: 10,
          maxMaxBufferLength: 20,
          backBufferLength: 0,
          manifestLoadingTimeOut: 25000,
          levelLoadingTimeOut: 25000,
          fragLoadingTimeOut: 25000,
          manifestLoadingMaxRetry: 6,
          levelLoadingMaxRetry: 6,
          fragLoadingMaxRetry: 8,
          xhrSetup: (xhr) => {
            xhr.withCredentials = sameOriginProxy;
          },
        });
        hlsRef.current = hls;
        hls.loadSource(streamUrl);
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
          if (!data.fatal) {
            return;
          }
          // Manifiesto vacío (HTTP 200, 0 bytes) → manifestParsingError: reintentar hasta el stall de 25s.
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            didSoftRetry = true;
            setMsg("Señal interrumpida — reconectando…");
            console.warn("[RivieraCamLive]", detail);
            window.setTimeout(() => {
              if (cancelled || hlsRef.current !== hls) return;
              try {
                hls.loadSource(streamUrl);
                hls.startLoad();
              } catch {
                markError(unavailableMessage, detail);
              }
            }, 1500);
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            didSoftRetry = true;
            setMsg("Señal interrumpida — reconectando…");
            console.warn("[RivieraCamLive]", detail);
            try {
              hls.recoverMediaError();
            } catch {
              /* keep retrying until the 30s window ends */
            }
            return;
          }
          markError(unavailableMessage, detail);
        });
      };

      const startNativeHls = () => {
        destroyHlsInstance(hlsRef);
        const sameOriginProxy =
          typeof window !== "undefined" &&
          (streamUrl.startsWith(window.location.origin) ||
            streamUrl.startsWith("/"));
        if (sameOriginProxy) video.crossOrigin = "use-credentials";
        else video.removeAttribute("crossorigin");
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);
        video.setAttribute("playsinline", "");
        video.playsInline = true;
        video.autoplay = true;
        applyVideoMute(true);
        video.muted = true;
        video.addEventListener("loadedmetadata", onLoadedMetadata);
        video.addEventListener("canplay", onCanPlay);
        video.src = streamUrl;
        video.play().catch(() => {});
      };

      const startHls = () => {
        if (shouldUseNativeHls(video)) {
          startNativeHls();
          return;
        }
        if (Hls.isSupported()) {
          startHlsJs();
          return;
        }
        markError(
          "Este navegador no puede reproducir el directo.",
          "no_native_hls_and_no_mse"
        );
      };

      // Stream HLS (.m3u8): solo caminos A/B. WebRTC desactivado.
      startHls();

      return () => {
        cancelled = true;
        cleanupMedia();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hlsUrl, reloadToken, unavailableMessage]);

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
      setTechDetail(null);
      setReloadToken((n) => n + 1);
    };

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
        {ui === "connecting" || ui === "error" || ui === "needs_gesture" ? (
          <div className="rcam-live-overlay" role="status">
            {ui === "error" ? (
              <p className="rcam-live-offline-stage__title">
                Transmisión en vivo no disponible
              </p>
            ) : null}
            <p
              className={
                ui === "error"
                  ? "rcam-live-offline-stage__desc"
                  : "rcam-live-overlay__msg"
              }
            >
              {msg}
            </p>
            {ui === "error" && techDetail ? (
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
            {ui === "error" ? (
              <button
                type="button"
                className="rcam__btn rcam__btn--primary"
                onClick={handleRetry}
              >
                Reintentar
              </button>
            ) : null}
            {ui === "connecting" ? (
              <button
                type="button"
                className="rcam__btn rcam__btn--ghost"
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
