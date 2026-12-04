# Instalar el puente Riviera Cam en un equipo permanente del club

La Mac del propietario **no** debe ser el único host del piloto con la Mac apagada.
El NVR Reolink (`192.168.100.17` en Padelito, alias `riviera-piloto-17`) solo habla en la LAN.
Hace falta un equipo **siempre encendido en la sede** (Mac mini, NUC, etc.) en la misma red.

## Arquitectura

1. Equipo del club → `rivieracam-connector` (servicio) lee el canal del NVR.
2. El conector empuja video por **conexión saliente autenticada** a un servicio de medios
   (**Cloudflare Stream Live Input** — ver `STREAM.md` y costos).
3. App Riviera (sesión + permisos) entrega HLS HTTPS firmado al iPhone/Android.

Identidad de fuente: **club + connectorId + alias del grabador + canal**  
(ej. Padelito / `riviera-piloto-17` / canal `0` → Cancha 1).  
La misma IP privada puede repetirse en otros clubes; no uses la IP como ID global.

## Sistema operativo que admite el instalador hoy

| SO | Instalador | Estado |
| --- | --- | --- |
| **macOS** | `scripts/install-launchd-macos.sh` (LaunchAgent usuario) | **Soportado** |
| Linux | — | Requisitos OK (Node + ffmpeg); **sin** unit systemd versionada aún — correr `live:start --cf` manual o unit propia |
| Windows | — | No soportado |

## Requisitos en el equipo del club

- macOS (instalador) o Linux (manual) en la LAN del NVR
- Node 20+, ffmpeg (`brew install ffmpeg`)
- `reolink-cli` + gateway (`reolink-cli gateway start --addr 127.0.0.1:9000`)
- Token del puente emitido una sola vez en Admin → Riviera Cam (no lo subas a git)
- Secretos Stream en `.secrets/padelito.env` (ver `STREAM.md`)

## 1. Registrar y vincular

En el Mac de trabajo (una vez):

```bash
cd /ruta/a/retas-new-main
npm run connector:build
# Token desde Admin Riviera Cam → Emitir puente (solo se muestra una vez)
node tools/rivieracam-connector/bin/rivieracam-connector.js register \
  --api https://appriviera.rivieraopen.com \
  --token '<TOKEN_UNA_VEZ>' \
  --club '<CLUB_UUID>' \
  --connector '<CONNECTOR_UUID>' \
  --alias riviera-piloto-17
```

Copia la config a `~/.rivieracam-connector/config.json` en el equipo del club.

## 2. Variables de medios (Cloudflare Stream)

Ver tablas completas en `STREAM.md`.

**Equipo del club** (ingest):

```bash
# tools/rivieracam-connector/.secrets/padelito.env  (gitignored)
CF_STREAM_RTMPS_URL='rtmps://live.cloudflare.com:443/live/'
CF_STREAM_KEY='<stream-key>'
CF_STREAM_LIVE_INPUT_ID='<live-input-uid>'
```

**Vercel** (`riviera-padel`, Production): `CF_STREAM_CUSTOMER_CODE` + firma
(`CF_STREAM_SIGNING_KEY_ID` + `CF_STREAM_SIGNING_KEY_JWK`, o fallback API token).

**No** uses `RIVIERACAM_LIVE_HLS_URL` global.

## 3. Servicio al encender (macOS launchd)

```bash
# Desde el repo en el equipo del club:
chmod +x tools/rivieracam-connector/scripts/install-launchd-macos.sh
./tools/rivieracam-connector/scripts/install-launchd-macos.sh
```

El plist arranca `live:start --cf` con `RunAtLoad` + `KeepAlive`.

### Verificar que el servicio vuelve después de un reinicio

```bash
# Tras reiniciar el Mac del club e iniciar sesión:
launchctl list | grep rivieracam
# Esperado: label com.rivieraopen.rivieracam-connector-live con PID > 0

# Señales de vida:
tail -n 50 ~/.rivieracam-connector/logs/live.stdout.log
npm run connector:live:doctor
# Admin Riviera Cam → heartbeat reciente + live_last_at de Right Cam
```

Si `launchctl list` no muestra el label tras reboot: el LaunchAgent es de **usuario** — hace falta que alguien inicie sesión en ese Mac (o convertir a LaunchDaemon root si el club lo exige).

## 4. Comprobaciones (tres señales distintas)

| Comprobación | Qué acredita |
| --- | --- |
| Conector comunicado | Heartbeat reciente en Admin |
| Señal reciente del canal | `live_last_at` / preview del canal |
| Reproducción final | «Probar cámara» o jugador ve imagen real + badge «En vivo» |

Un conector en línea **sin** fotogramas del canal **no** acredita señal.

## 5. Lo que NO cumple el piloto con túnel gratis

`localhost.run` gratis (burst) sirve solo para desarrollo en la Mac.
Desde datos móviles los segmentos llegan en decenas de segundos → el iPhone se queda en «Conectando directo…».
Con la Mac apagada ese túnel desaparece. Para el criterio de aceptación del piloto hace falta Stream + equipo permanente.
