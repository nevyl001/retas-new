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
  onReceivingChange?: (receiving: boolean) => void;
  onSignalCut?: () => void;
  onFatal?: () => void;
  onSeekableUpdate?: () => void;
  onSeeking?: React.ReactEventHandler<HTMLVideoElement>;
  /** Sello Riviera Open sobre el video (pantalla completa / grabación). */
  showBrandWatermark?: boolean;
};

type UiState = "connecting" | "needs_gesture" | "playing" | "error";

function canUseNativeHls(video: HTMLVideoElement): boolean {
  const t = video.canPlayType("application/vnd.apple.mpegurl");
  return t === "probably" || t === "maybe";
}

/**
 * Reproductor HLS del directo: Safari nativo, resto con hls.js.
 * Autoplay empieza en mute; si el navegador bloquea, pide un toque visible.
 */
export const RivieraCamLivePlayer = forwardRef<HTMLVideoElement, Props>(
  function RivieraCamLivePlayer(
    {
      hlsUrl,
      onReceivingChange,
      onSignalCut,
      onFatal,
      onSeekableUpdate,
      onSeeking,
      showBrandWatermark = false,
    },
    ref
  ) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [ui, setUi] = useState<UiState>("connecting");
  const [msg, setMsg] = useState("Conectando directo…");

  useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl) return;

    let cancelled = false;
    let sawPlaying = false;
    setUi("connecting");
    setMsg("Conectando directo…");
    onReceivingChange?.(false);

    const markPlaying = () => {
      if (cancelled) return;
      sawPlaying = true;
      setUi("playing");
      setMsg("");
      onReceivingChange?.(true);
    };
    const markWaiting = () => {
      if (cancelled) return;
      onReceivingChange?.(false);
      onSignalCut?.();
    };
    const markError = (text: string) => {
      if (cancelled) return;
      setUi("error");
      setMsg(text);
      onReceivingChange?.(false);
      onFatal?.();
    };

    const tryAutoplay = async () => {
      try {
        video.defaultMuted = true;
        video.muted = true;
        video.setAttribute("muted", "");
        video.setAttribute("playsinline", "");
        await video.play();
        // «En vivo» solo con evento playing (fotograma real), no con play() vacío.
      } catch {
        if (!cancelled) {
          setUi("needs_gesture");
          setMsg("Safari requiere un toque para iniciar el directo");
        }
      }
    };

    const onPlaying = () => markPlaying();
    const onWaiting = () => markWaiting();
    const onPause = () => onReceivingChange?.(false);
    const onVidError = () =>
      markError("Señal interrumpida. Reintenta en unos segundos.");

    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onVidError);

    // Si el manifiesto llega pero los segmentos no (túnel lento), no dejar «Conectando» eterno.
    const stallTimer = window.setTimeout(() => {
      if (cancelled || sawPlaying) return;
      markError(
        "No llegó video a tiempo. Revisa la señal del club o toca Reintentar."
      );
    }, 15000);

    const cleanupMedia = () => {
      window.clearTimeout(stallTimer);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onVidError);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute("src");
      video.load();
    };

    // Proxy same-origin (legado): cookies/grant. Túnel directo / CF firmado: otro origen, sin credentials.
    const sameOriginProxy =
      typeof window !== "undefined" &&
      (hlsUrl.startsWith(window.location.origin) ||
        hlsUrl.startsWith("/"));

    // Safari/iOS: HLS nativo. Chrome/Android: hls.js (video.src=m3u8 = pantalla negra).
    if (canUseNativeHls(video)) {
      if (sameOriginProxy) video.crossOrigin = "use-credentials";
      else video.removeAttribute("crossorigin");
      video.src = hlsUrl;
      void tryAutoplay();
    } else if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
        xhrSetup: (xhr) => {
          xhr.withCredentials = sameOriginProxy;
        },
      });
      hlsRef.current = hls;
      hls.attachMedia(video);
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(hlsUrl);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void tryAutoplay();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          setMsg("Señal interrumpida — reconectando…");
          hls.startLoad();
          return;
        }
        markError("Señal interrumpida. Reintenta.");
      });
    } else {
      markError("Este navegador no puede reproducir el directo HLS.");
    }

    return () => {
      cancelled = true;
      cleanupMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlsUrl]);

  const handleGesturePlay = async () => {
    const video = videoRef.current;
    if (!video) return;
    // No marcar «En vivo» aquí: solo el evento `playing` (fotograma real).
    try {
      video.muted = false;
      await video.play();
    } catch {
      try {
        video.muted = true;
        await video.play();
        setMsg("Reproduciendo en silencio — toca de nuevo para audio");
      } catch {
        setUi("error");
        setMsg("No se pudo iniciar. Reintenta.");
      }
    }
  };

  const handleRetry = () => {
    // Remount via src tweak is handled by parent; force reload locally.
    const video = videoRef.current;
    if (!video) return;
    setUi("connecting");
    setMsg("Conectando directo…");
    if (hlsRef.current) {
      hlsRef.current.startLoad();
      void handleGesturePlay();
      return;
    }
    video.load();
    void handleGesturePlay();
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
        className="rcam-player__video"
        controls={false}
        playsInline
        preload="auto"
        onLoadedMetadata={onSeekableUpdate}
        onDurationChange={onSeekableUpdate}
        onProgress={onSeekableUpdate}
        onTimeUpdate={onSeekableUpdate}
        onSeeked={onSeekableUpdate}
        onSeeking={onSeeking}
      />
      {ui === "connecting" || ui === "error" || ui === "needs_gesture" ? (
        <div className="rcam-live-overlay" role="status">
          <p className="rcam-live-overlay__msg">{msg}</p>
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
      {showBrandWatermark ? (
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
