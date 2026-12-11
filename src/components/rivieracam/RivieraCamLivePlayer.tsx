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
  /** go2rtc WebRTC endpoint (`/api/webrtc?src=`). Solo si no hay HLS nativo. */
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

const LIVE_STALL_MS = 12_000;
const LIVE_RETRY_AT_MS = 6_000;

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

/**
 * HLS nativo solo cuando MSE/hls.js no está disponible (Safari iOS/móvil).
 * Si Hls.isSupported() → nunca usar video.src con .m3u8 (rompe Chromium con code=4).
 */
export function shouldUseNativeHls(video: HTMLVideoElement): boolean {
  if (Hls.isSupported()) return false;
  return video.canPlayType("application/vnd.apple.mpegurl") !== "";
}

/** @deprecated Prefer shouldUseNativeHls — no usar canPlayType por delante de Hls.isSupported(). */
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
 * Reproductor del directo:
 * 1) hls.js si Hls.isSupported() (Chrome / Edge / Brave / Firefox / Safari desktop)
 * 2) video.src nativo solo si !Hls.isSupported() && canPlayType(mpegurl) (Safari iOS)
 * 3) WebRTC go2rtc opcional en desktop antes de caer a HLS
 * Sin asignar .m3u8 a video.src cuando MSE está disponible.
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
    const [techDetail, setTechDetail] = useState<string | null>(null);
    const [reloadToken, setReloadToken] = useState(0);

    useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !hlsUrl) return;

      let cancelled = false;
      let sawPlaying = false;
      let didSoftRetry = false;
      let networkRecoveries = 0;
      let mediaRecoveries = 0;
      let lastTechDetail: string | null = null;
      let transport: "none" | "webrtc" | "hls" = "none";
      let webrtcFallbackTimer: number | null = null;
      let softRetryTimer: number | null = null;
      let hardStallTimer: number | null = null;
      const ac = new AbortController();
      webrtcHasAudioRef.current = false;

      // StrictMode / Reintentar: destruir instancia previa antes de montar otra.
      destroyHlsInstance(hlsRef);
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {
          /* ignore */
        }
        pcRef.current = null;
      }
      clearVideoElement(video);

      setUi("connecting");
      setMsg("Conectando directo…");
      setTechDetail(null);
      onReceivingChange?.(false);

      const rememberTech = (detail: string | null | undefined) => {
        if (!detail) return;
        lastTechDetail = detail;
        setTechDetail(detail);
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

      const markPlaying = () => {
        if (cancelled) return;
        sawPlaying = true;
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
        setUi("error");
        setMsg(text || unavailableMessage);
        setTechDetail(detail || null);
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
      const onVidError = () => {
        // Con hls.js, los errores de demuxer/MediaError los maneja Hls.Events.ERROR.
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

      video.addEventListener("playing", onPlaying);
      video.addEventListener("waiting", onWaiting);
      video.addEventListener("pause", onPause);
      video.addEventListener("error", onVidError);

      const softReloadHls = () => {
        if (cancelled || sawPlaying || transport !== "hls") return;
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
        // Solo nativo (Safari iOS): reasignar src. Nunca .m3u8 vía src si hay MSE.
        if (!Hls.isSupported() && shouldUseNativeHls(video)) {
          clearVideoElement(video);
          video.src = hlsUrl;
          void tryAutoplay();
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
          (transport === "hls" ? "hls_stall_12s" : `${transport}_stall_12s`);
        markError(unavailableMessage, detail);
      }, LIVE_STALL_MS);

      const cleanupMedia = () => {
        if (softRetryTimer != null) window.clearTimeout(softRetryTimer);
        if (hardStallTimer != null) window.clearTimeout(hardStallTimer);
        if (webrtcFallbackTimer != null) {
          window.clearTimeout(webrtcFallbackTimer);
          webrtcFallbackTimer = null;
        }
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("waiting", onWaiting);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("error", onVidError);
        destroyHlsInstance(hlsRef);
        if (pcRef.current) {
          try {
            pcRef.current.close();
          } catch {
            /* ignore */
          }
          pcRef.current = null;
        }
        webrtcHasAudioRef.current = false;
        clearVideoElement(video);
      };

      const startHlsJs = () => {
        destroyHlsInstance(hlsRef);
        clearVideoElement(video);

        const sameOriginProxy =
          typeof window !== "undefined" &&
          (hlsUrl.startsWith(window.location.origin) || hlsUrl.startsWith("/"));

        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          manifestLoadingTimeOut: 20_000,
          levelLoadingTimeOut: 20_000,
          fragLoadingTimeOut: 20_000,
          fragLoadingMaxRetry: 6,
          manifestLoadingMaxRetry: 4,
          xhrSetup: (xhr) => {
            xhr.withCredentials = sameOriginProxy;
          },
        });
        hlsRef.current = hls;
        hls.attachMedia(video);
        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (cancelled || hlsRef.current !== hls) return;
          hls.loadSource(hlsUrl);
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || hlsRef.current !== hls) return;
          void tryAutoplay();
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
            rememberTech(detail);
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 3) {
            networkRecoveries += 1;
            didSoftRetry = true;
            setMsg("Señal interrumpida — reconectando…");
            rememberTech(detail);
            try {
              hls.startLoad();
            } catch {
              markError(unavailableMessage, detail);
            }
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 3) {
            mediaRecoveries += 1;
            didSoftRetry = true;
            setMsg("Señal interrumpida — reconectando…");
            rememberTech(detail);
            try {
              hls.recoverMediaError();
            } catch {
              markError(unavailableMessage, detail);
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
          (hlsUrl.startsWith(window.location.origin) || hlsUrl.startsWith("/"));
        if (sameOriginProxy) video.crossOrigin = "use-credentials";
        else video.removeAttribute("crossorigin");
        clearVideoElement(video);
        video.src = hlsUrl;
        void tryAutoplay();
      };

      const startHls = () => {
        transport = "hls";
        webrtcHasAudioRef.current = false;

        // 1) MSE / hls.js primero — nunca video.src=.m3u8 en Chromium.
        if (Hls.isSupported()) {
          startHlsJs();
          return;
        }
        // 2) Solo Safari iOS / motores sin MSE.
        if (shouldUseNativeHls(video)) {
          startNativeHls();
          return;
        }
        markError(
          "Este navegador no puede reproducir el directo.",
          "no_native_hls_and_no_mse"
        );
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
        clearVideoElement(video);
        setUi("connecting");
        setMsg("Activando audio en vivo…");
        onReceivingChange?.(false);
        startHls();
      };

      void (async () => {
        // Safari iOS: HLS nativo, sin WebRTC (presupuesto de arranque en 5G).
        if (shouldUseNativeHls(video)) {
          startHls();
          return;
        }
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
            // Si WebRTC no incluye audio activo (p. ej. AAC sin Opus) y el
            // usuario ya activó audio, cambiar a HLS inmediatamente.
            if (!mutedRef.current && !hasAudio) {
              pc.close();
              pcRef.current = null;
              webrtcHasAudioRef.current = false;
              clearVideoElement(video);
              startHls();
              return;
            }
            await tryAutoplay();
            // Si en 4s no hay fotograma, cae a HLS (hls.js en desktop).
            webrtcFallbackTimer = window.setTimeout(() => {
              if (cancelled || sawPlaying || transport !== "webrtc") return;
              try {
                pc.close();
              } catch {
                /* ignore */
              }
              pcRef.current = null;
              webrtcHasAudioRef.current = false;
              clearVideoElement(video);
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
          setTechDetail(formatMediaError(video.error));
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
