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

function canUseNativeHls(video: HTMLVideoElement): boolean {
  const t = video.canPlayType("application/vnd.apple.mpegurl");
  return t === "probably" || t === "maybe";
}

async function attachGo2rtcWebRtc(
  video: HTMLVideoElement,
  webrtcUrl: string,
  signal: AbortSignal
): Promise<{ pc: RTCPeerConnection; hasAudio: boolean }> {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addTransceiver("audio", { direction: "recvonly" });
  pc.ontrack = (ev) => {
    const current = video.srcObject as MediaStream | null;
    if (current) {
      if (!current.getTracks().some((t) => t.id === ev.track.id)) {
        current.addTrack(ev.track);
      }
      return;
    }
    video.srcObject = ev.streams[0] || new MediaStream([ev.track]);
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
  // Solo SDP activo: addTransceiver('audio') siempre crea un receiver vacío,
  // así que getReceivers().kind==='audio' NO implica audio real de go2rtc.
  const hasAudio = sdpHasActiveAudio(answer);
  return { pc, hasAudio };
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
      muted = true,
      onMutedChange,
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
    const mutedRef = useRef(muted);
    mutedRef.current = muted;
    const onMutedChangeRef = useRef(onMutedChange);
    onMutedChangeRef.current = onMutedChange;
    const webrtcHasAudioRef = useRef(false);
    const switchToHlsForAudioRef = useRef<(() => void) | null>(null);
    const [ui, setUi] = useState<UiState>("connecting");
    const [msg, setMsg] = useState("Conectando directo…");
    const [reloadToken, setReloadToken] = useState(0);

    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !hlsUrl) return;

      let cancelled = false;
      let sawPlaying = false;
      let transport: "none" | "webrtc" | "hls" = "none";
      let webrtcFallbackTimer: number | null = null;
      const ac = new AbortController();
      webrtcHasAudioRef.current = false;
      setUi("connecting");
      setMsg("Conectando directo…");
      onReceivingChange?.(false);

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
        const wantMuted = mutedRef.current;
        video.setAttribute("playsinline", "");
        video.playsInline = true;
        applyVideoMute(wantMuted);
        try {
          await video.play();
        } catch {
          if (!wantMuted) {
            try {
              applyVideoMute(true);
              await video.play();
              if (!cancelled) onMutedChangeRef.current?.(true);
              return;
            } catch {
              /* fall through to needs_gesture */
            }
          }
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
        if (webrtcFallbackTimer != null) {
          window.clearTimeout(webrtcFallbackTimer);
          webrtcFallbackTimer = null;
        }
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
        webrtcHasAudioRef.current = false;
        video.srcObject = null;
        video.removeAttribute("src");
        video.load();
      };

      const startHls = () => {
        transport = "hls";
        webrtcHasAudioRef.current = false;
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

      switchToHlsForAudioRef.current = () => {
        if (
          cancelled ||
          transport !== "webrtc" ||
          webrtcHasAudioRef.current ||
          !hlsUrl
        ) {
          return;
        }
        if (webrtcFallbackTimer != null) {
          window.clearTimeout(webrtcFallbackTimer);
          webrtcFallbackTimer = null;
        }
        if (pcRef.current) {
          try {
            pcRef.current.close();
          } catch {
            /* ignore */
          }
          pcRef.current = null;
        }
        webrtcHasAudioRef.current = false;
        video.srcObject = null;
        setUi("connecting");
        setMsg("Activando audio en vivo…");
        onReceivingChange?.(false);
        startHls();
      };

      void (async () => {
        if (webrtcUrl && typeof RTCPeerConnection !== "undefined") {
          try {
            const { pc, hasAudio } = await attachGo2rtcWebRtc(
              video,
              webrtcUrl,
              ac.signal
            );
            if (cancelled) {
              pc.close();
              return;
            }
            pcRef.current = pc;
            webrtcHasAudioRef.current = hasAudio;
            transport = "webrtc";
            // Si WebRTC no incluye audio activo (p. ej. AAC sin transcodificación Opus)
            // y el usuario ya activó el audio, cambiar a HLS inmediatamente.
            if (!mutedRef.current && !hasAudio) {
              pc.close();
              pcRef.current = null;
              webrtcHasAudioRef.current = false;
              video.srcObject = null;
              startHls();
              return;
            }
            await tryAutoplay();
            // Si en 4s no hay fotograma, cae a HLS.
            webrtcFallbackTimer = window.setTimeout(() => {
              if (cancelled || sawPlaying || transport !== "webrtc") return;
              try {
                pc.close();
              } catch {
                /* ignore */
              }
              pcRef.current = null;
              webrtcHasAudioRef.current = false;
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
        switchToHlsForAudioRef.current = null;
        ac.abort();
        cleanupMedia();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hlsUrl, webrtcUrl, reloadToken, unavailableMessage]);

    const mediaHasLiveAudio = (video: HTMLVideoElement): boolean => {
      const stream = video.srcObject as MediaStream | null;
      if (stream) {
        return stream
          .getAudioTracks()
          .some((t) => t.readyState === "live" && t.enabled !== false);
      }
      const list = (
        video as HTMLVideoElement & {
          audioTracks?: { length: number };
        }
      ).audioTracks;
      return Boolean(list && list.length > 0);
    };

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
      // WebRTC sin Opus en SDP → HLS (AAC). No uses getReceivers vacío como “sí hay audio”.
      if (pcRef.current && !webrtcHasAudioRef.current) {
        switchToHlsForAudioRef.current?.();
        return;
      }
      // SDP decía audio pero el MediaStream no trae pista live → HLS de respaldo.
      if (
        pcRef.current &&
        webrtcHasAudioRef.current &&
        video.srcObject &&
        !mediaHasLiveAudio(video)
      ) {
        switchToHlsForAudioRef.current?.();
        return;
      }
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
        if (pcRef.current && !webrtcHasAudioRef.current) {
          switchToHlsForAudioRef.current?.();
        } else if (
          pcRef.current &&
          video.srcObject &&
          !mediaHasLiveAudio(video)
        ) {
          switchToHlsForAudioRef.current?.();
        }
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
          autoPlay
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
