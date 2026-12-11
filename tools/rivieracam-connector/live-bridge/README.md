# Live bridge ($0) — go2rtc + cloudflared

Expone el **substream** Reolink (`h264Preview_01_sub`) como HLS/WebRTC en `https://live.rivieraopen.com` sin abrir puertos en el módem.

| Componente | Rol |
| --- | --- |
| go2rtc `:1984` | RTSP sub → WebRTC / MSE / HLS |
| cloudflared | Túnel gratis a `live.rivieraopen.com` |
| LaunchAgent `com.rivieraopen.rivieracam-live` | Arranque automático macOS |

**No** uses el stream `main` 4K aquí: satura el NVR y el uplink. El warm R2 / hub sigue usando main por separado.

## NVR local o remoto (DDNS / IP)

Copia `env.example` → `.secrets/env` y define:

- `NVR_HOST` — LAN (`192.168.100.17`) o DDNS/IP pública
- `NVR_RTSP_PORT` / `NVR_MEDIA_PORT` — puertos (554 / 9000 por defecto)
- `NVR_USER` / `NVR_PASS`

`run-live-bridge.sh` genera `go2rtc.yaml` desde ese env y, cada **15 s**, si el NVR estuvo caído y vuelve a responder, reinicia go2rtc en silencio. El connector también respeta `NVR_HOST` / `NVR_RTSP_PORT` al grabar RTSP.

Plantillas `*.example` van al repo. Credenciales RTSP y tokens de túnel solo en `.secrets/` o `~/.cloudflared/` (gitignored).
