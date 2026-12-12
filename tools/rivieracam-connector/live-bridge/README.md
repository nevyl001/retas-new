# Live bridge ($0) — go2rtc + cloudflared + sync Supabase

Expone el **substream** Reolink (`h264Preview_01_sub`) como HLS/WebRTC sin abrir puertos en el módem, y escribe `live_stream_url` en Supabase solo.

| Componente | Rol |
| --- | --- |
| go2rtc `:1984` | RTSP sub → WebRTC / MSE / HLS |
| cloudflared | Túnel fijo (`CLOUDFLARE_TUNNEL_TOKEN` + `LIVE_PUBLIC_BASE`) o efímero `*.trycloudflare.com` |
| Supervisor Node | Watchdog 15s + PATCH `rivieracam_camera_endpoints` |
| LaunchAgent `com.rivieraopen.rivieracam-live` | Arranque automático macOS |

**No** uses el stream `main` 4K aquí: satura el NVR y el uplink. El warm R2 / hub sigue usando main por separado.

## Arranque

```bash
cp live-bridge/env.example .env   # editar NVR + Supabase (+ túnel opcional)
chmod +x live-bridge/run-live-bridge.sh install-macos.sh
./live-bridge/install-macos.sh    # LaunchAgent com.rivieraopen.rivieracam-live-bridge
# o manual:
npm run live-bridge
npm run doctor
```

La grabación R2 (bloques 15 min) va en `com.rivieraopen.rivieracam-connector-live` con comando `start` — **sin** HLS `:8787` ni túnel. El directo solo lo maneja este live-bridge.

## NVR local o remoto (DDNS / IP)

En `.secrets/env`:

- `NVR_HOST` — LAN (`192.168.100.17`) o DDNS/IP pública
- `NVR_RTSP_PORT` / `NVR_MEDIA_PORT` — 554 / 9000
- `NVR_USER` / `NVR_PASS`
- `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
- Túnel fijo: `CLOUDFLARE_TUNNEL_TOKEN` + `LIVE_PUBLIC_BASE` (alias `LIVE_PUBLIC_URL`)
- Sin token: captura automática de `https://*.trycloudflare.com` y sync a Supabase cuando `localhost:1984/...m3u8` responde 200

Plantillas `*.example` van al repo. Credenciales solo en `.secrets/` (gitignored).
