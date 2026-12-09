# Riviera Cam Hub (VPS multi-club)

Servicio central en Linux (o macOS) que graba canchas de varios clubes por **RTSP remoto**, sube bloques de 15 min a Cloudflare R2 y procesa clips 1080p. No requiere estar en la LAN del club.

## Requisitos

- Node 20+, `ffmpeg` / `ffprobe`
- Credenciales R2 (`RIVIERACAM_S3_*`)
- `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (lee `rivieracam_camera_endpoints`)
- Migración `0171_rivieracam_camera_endpoints.sql` aplicada
- Filas en `rivieracam_camera_endpoints` con `rtsp_main_url`, `club_slug`, `channel`, y opcionalmente `connector_id` + `connector_token` para jobs de clip

## Arranque

```bash
cd /path/to/retas-new-main
npm run connector:build
npm run connector:hub:doctor
npm run connector:hub
```

### systemd (ejemplo)

```ini
[Unit]
Description=Riviera Cam Hub
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/retas-new-main
EnvironmentFile=/etc/rivieracam-hub.env
ExecStart=/usr/bin/node tools/rivieracam-connector/bin/rivieracam-connector.js hub:start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

## Comportamiento

- Un **CourtWorker** por endpoint `recording_enabled`
- Grabación primaria: RTSP TCP (`-rtsp_transport tcp -rw_timeout 15000000`) en slots `:00/:15/:30/:45` (`America/Mexico_City`)
- Object key: `{club_slug}/ch{n}/YYYY-MM-DD/HH-MM.mp4`
- Fallo de una cancha → backoff 30s → 60s → 120s (no tumba el resto)
- Backfill VOD NVR secundario (reolink-cli) con logs en `~/.rivieracam-connector/logs/backfill-*.log`
- Clips: VideoToolbox en macOS; `libx264 veryfast CRF20 maxrate 6500k` en Linux

## Coexistencia

`start` / `live:start` del Mac LAN siguen válidos para preview local. El hub es la fuente canónica de warm R2 + exports cuando las canchas tienen endpoint en Supabase.
