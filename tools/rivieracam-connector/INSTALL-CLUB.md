# Instalar el puente Riviera Cam en un equipo permanente del club

La Mac del propietario **no** debe ser el único host del piloto con la Mac apagada.
El NVR Reolink (`192.168.100.17` en Padelito, alias `riviera-piloto-17`) solo habla en la LAN.
Hace falta un equipo **siempre encendido en la sede** (Mac mini, NUC, etc.) en la misma red.

## Arquitectura

1. Equipo del club → `rivieracam-connector` (servicio) lee el canal del NVR.
2. El conector empuja video por **conexión saliente autenticada** a un servicio de medios
   (**Cloudflare Stream Live Input** — ver `STREAM.md` y costos).
3. App Riviera (sesión + permisos) entrega HLS HTTPS al iPhone/Android.

Identidad de fuente: **club + connectorId + alias del grabador + canal**  
(ej. Padelito / `riviera-piloto-17` / canal `0` → Cancha 1).  
La misma IP privada puede repetirse en otros clubes; no uses la IP como ID global.

## Requisitos en el equipo del club

- macOS o Linux en la LAN del NVR
- Node 20+, ffmpeg (`brew install ffmpeg`)
- `reolink-cli` + gateway (`reolink-cli gateway start --addr 127.0.0.1:9000`)
- Token del puente emitido una sola vez en Admin → Riviera Cam (no lo subas a git)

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

Ver costos y pasos en `STREAM.md`. En el equipo del club:

```bash
export CF_STREAM_RTMPS_URL='rtmps://live.cloudflare.com:443/live/'
export CF_STREAM_KEY='<stream-key>'
export CF_STREAM_LIVE_INPUT_ID='<live-input-uid>'
```

En Vercel (proyecto `riviera-padel`): `CF_STREAM_CUSTOMER_CODE` para armar el HLS público.
**No** uses `RIVIERACAM_LIVE_HLS_URL` global (afectaría a todas las cámaras).

## 3. Servicio al encender (macOS launchd)

```bash
# Desde el repo en el equipo del club:
chmod +x tools/rivieracam-connector/scripts/install-launchd-macos.sh
./tools/rivieracam-connector/scripts/install-launchd-macos.sh
```

Comprobar:

```bash
launchctl list | grep rivieracam
tail -f ~/.rivieracam-connector/logs/live.stdout.log
npm run connector:live:doctor
```

## 4. Comprobaciones (tres señales distintas)

| Comprobación | Qué acredita |
| --- | --- |
| Conector comunicado | Heartbeat reciente en Admin |
| Señal reciente del canal | `live_last_at` / preview del canal |
| Reproducción final | «Probar cámara» o jugador ve imagen real |

Un conector en línea **sin** fotogramas del canal **no** acredita señal.

## 5. Lo que NO cumple el piloto actual con túnel gratis

`localhost.run` gratis (burst) sirve solo para desarrollo en la Mac.
Desde datos móviles los segmentos llegan en decenas de segundos → el iPhone se queda en «Conectando directo…».
Con la Mac apagada ese túnel desaparece. Para el criterio de aceptación del piloto hace falta Stream + equipo permanente.
