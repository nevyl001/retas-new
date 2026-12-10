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
  /** go2rtc WebRTC endpoint (`/api/webrtc?src=`). Si falla → HLS/MSE. */
  webrtcUrl?: string | null;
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

function canUseNativeHls(video: HTMLVideoElement): boolean {
  const t = video.canPlayType("application/vnd.apple.mpegurl");
  return t === "probably" || t === "maybe";
}

async function attachGo2rtcWebRtc(
  video: HTMLVideoElement,
  webrtcUrl: string,
  signal: AbortSignal
): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addTransceiver("audio", { direction: "recvonly" });
  pc.ontrack = (ev) => {
    if (ev.streams[0]) {
      video.srcObject = ev.streams[0];
    } else {
      const stream = video.srcObject as MediaStream | null;
      if (stream) stream.addTrack(ev.track);
      else video.srcObject = new MediaStream([ev.track]);
    }
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    const onChange = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", onChange);
        resolve();
      }
    };
    pc.addEventListener("icegatheringstatechange", onChange);
    window.setTimeout(() => {
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    }, 1500);
  });
  if (signal.aborted) {
    pc.close();
    throw new DOMException("Aborted", "AbortError");
  }
  const local = pc.localDescription?.sdp;
  if (!local) {
    pc.close();
    throw new Error("webrtc_no_local_sdp");
  }
  const res = await fetch(webrtcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/sdp" },
    body: local,
    signal,
  });
  if (!res.ok) {
    pc.close();
    throw new Error(`webrtc_http_${res.status}`);
  }
  const answer = await res.text();
  await pc.setRemoteDescription({ type: "answer", sdp: answer });
  return pc;
}

/**
 * Reproductor del directo: WebRTC (go2rtc) → HLS nativo (Safari) → hls.js.
 * Autoplay en mute + playsInline para iOS/Chrome.
 */
export const RivieraCamLivePlayer = forwardRef<HTMLVideoElement, Props>(
  function RivieraCamLivePlayer(
    {
      hlsUrl,
      webrtcUrl = null,
      onReceivingChange,
      onSignalCut,
      onFatal,
      onSeekableUpdate,
      onSeeking,
      showBrandWatermark = false,
      unavailableMessage = "Transmisión en vivo no disponible en este momento",
    },
    ref
  ) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const pcRef = useRef<RTCPeerConnection | null>(null);
    const [ui, setUi] = useState<UiState>("connecting");
    const [msg, setMsg] = useState("Conectando directo…");
    const [reloadToken, setReloadToken] = useState(0);

    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !hlsUrl) return;

      let cancelled = false;
      let sawPlaying = false;
      const ac = new AbortController();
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
        setMsg(text || unavailableMessage);
        onReceivingChange?.(false);
        onFatal?.();
      };

      const tryAutoplay = async () => {
        try {
          video.defaultMuted = true;
          video.muted = true;
          video.setAttribute("muted", "");
          video.setAttribute("playsinline", "");
          video.playsInline = true;
          await video.play();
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
      const onVidError = () => markError(unavailableMessage);

      video.addEventListener("playing", onPlaying);
      video.addEventListener("waiting", onWaiting);
      video.addEventListener("pause", onPause);
      video.addEventListener("error", onVidError);

      const stallTimer = window.setTimeout(() => {
        if (cancelled || sawPlaying) return;
        markError(unavailableMessage);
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
        if (pcRef.current) {
          try {
            pcRef.current.close();
          } catch {
            /* ignore */
          }
          pcRef.current = null;
        }
        video.srcObject = null;
        video.removeAttribute("src");
        video.load();
      };

      const startHls = () => {
        const sameOriginProxy =
          typeof window !== "undefined" &&
          (hlsUrl.startsWith(window.location.origin) || hlsUrl.startsWith("/"));

        if (canUseNativeHls(video)) {
          if (sameOriginProxy) video.crossOrigin = "use-credentials";
          else video.removeAttribute("crossorigin");
          video.src = hlsUrl;
          void tryAutoplay();
          return;
        }
        if (Hls.isSupported()) {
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
            markError(unavailableMessage);
          });
          return;
        }
        markError("Este navegador no puede reproducir el directo.");
      };

      void (async () => {
        if (webrtcUrl && typeof RTCPeerConnection !== "undefined") {
          try {
            const pc = await attachGo2rtcWebRtc(video, webrtcUrl, ac.signal);
            if (cancelled) {
              pc.close();
              return;
            }
            pcRef.current = pc;
            await tryAutoplay();
            // Si en 4s no hay fotograma, cae a HLS.
            window.setTimeout(() => {
              if (cancelled || sawPlaying) return;
              try {
                pc.close();
              } catch {
                /* ignore */
              }
              pcRef.current = null;
              video.srcObject = null;
              startHls();
            }, 4000);
            return;
          } catch {
            if (cancelled) return;
            // Fallback HLS/MSE
          }
        }
        if (!cancelled) startHls();
      })();

      return () => {
        cancelled = true;
        ac.abort();
        cleanupMedia();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hlsUrl, webrtcUrl, reloadToken, unavailableMessage]);

    const handleGesturePlay = async () => {
      const video = videoRef.current;
      if (!video) return;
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
          setMsg(unavailableMessage);
        }
      }
    };

    const handleRetry = () => {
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
          className="rcam-player__video"
          controls={false}
          playsInline
          muted
          autoPlay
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
