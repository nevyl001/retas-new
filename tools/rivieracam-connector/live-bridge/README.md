# Live bridge ($0) — go2rtc + cloudflared

Expone el **substream** Reolink (`h264Preview_01_sub`) como HLS/WebRTC en `https://live.rivieraopen.com` sin abrir puertos en el módem.

| Componente | Rol |
| --- | --- |
| go2rtc `:1984` | RTSP sub → WebRTC / MSE / HLS |
| cloudflared | Túnel gratis a `live.rivieraopen.com` |
| LaunchAgent `com.rivieraopen.rivieracam-live` | Arranque automático macOS |

**No** uses el stream `main` 4K aquí: satura el NVR y el uplink. El warm R2 / hub sigue usando main por separado.

Plantillas `*.example` van al repo. Credenciales RTSP y tokens de túnel solo en `.secrets/` o `~/.cloudflared/` (gitignored).
