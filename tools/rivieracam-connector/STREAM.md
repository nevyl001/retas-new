# Cloudflare Stream — directo Riviera Cam

## Para qué

El NVR Reolink no entrega HLS. El puente en un **equipo permanente del club** captura `preview` (sub 640×360@10) y empuja RTMPS a **Cloudflare Stream Live Input**, que publica HLS HTTPS para Safari iPhone / Chrome.

Es el servicio de medios requerido para:

- ver el piloto desde **datos móviles** con latencia usable;
- apagar la Mac del propietario (el puente corre en otro equipo de la sede).

Un túnel gratis (`localhost.run`) solo sirve para desarrollo en LAN/Mac encendida: el free tier frena segmentos (~30–60 s) y el iPhone se queda en «Conectando directo…».

## Costos estimados (oficiales Cloudflare Stream, revisar dashboard)

- Ingesta / encoding del Live Input: **gratis**
- Entrega HLS: **~USD 1 / 1 000 minutos vistos**
- Grabación automática del live: **~USD 5 / 1 000 minutos almacenados**

**Contratación:** a cargo del propietario del proyecto (cuenta Cloudflare + plan Stream). Este repo solo documenta la configuración.

## Live Input — configuración obligatoria del piloto

Al crear o editar el Live Input (Dashboard → Stream → Live inputs, o API):

| Campo | Valor piloto | Por qué |
| --- | --- | --- |
| `recording.mode` | `automatic` | Guarda el live para depurar el piloto; **no** dejar 24/7 sin cupo |
| `requireSignedURLs` | `true` | Sin token firmado por Riviera, el manifiesto UID público debe rechazarse |

Ejemplo API (cuenta Cloudflare):

```bash
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$CF_STREAM_ACCOUNT_ID/stream/live_inputs/$CF_STREAM_LIVE_INPUT_ID" \
  -H "Authorization: Bearer $CF_STREAM_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"recording":{"mode":"automatic"},"meta":{"name":"riviera-piloto-17-ch0"},"deleteRecordingAfterDays":null}'
# requireSignedURLs se activa en el video/live asociado (UI o API de signed URLs / keys).
```

En Dashboard: Live input → Settings → **Require signed URLs** = On; **Recording** = Automatic.

### Limitar duración del piloto y liberar almacenamiento

1. **Durante la prueba:** deja `recording.mode=automatic` solo el tiempo de la sesión de prueba (p. ej. 30–60 min).
2. **Al terminar:** Dashboard → Stream → Videos / Recordings del Live Input → **Delete** los recordings del piloto.
3. Opcional: cambia `recording.mode` a `off` tras la prueba para no acumular minutos facturables.
4. Si creaste un Live Input solo para el piloto y ya no se usa: bórralo (elimina ingest + recordings asociados).
5. Revisa el usage de Stream en Billing para confirmar que el almacenamiento bajó.

No dejes el puente `--cf` 24/7 con recording automático sin limpieza: el costo de almacenamiento crece aunque nadie mire.

## Variables — dónde va cada una

### En el equipo del club (conector / Mac)

Secretos locales. **Nunca** en Vercel ni en git. Preferido: `tools/rivieracam-connector/.secrets/padelito.env` (gitignored) o `export` en la shell.

| Variable | Quién la lee | Qué es |
| --- | --- | --- |
| `CF_STREAM_RTMPS_URL` | `livePush.ts` / config | URL RTMPS del Live Input (`rtmps://live.cloudflare.com:443/live/`) |
| `CF_STREAM_KEY` | `livePush.ts` / config | **Stream Key** del Live Input (secreto de ingest) |
| `CF_STREAM_LIVE_INPUT_ID` | heartbeat → `live_input_id` | UID del Live Input (hex/uuid Stream) |
| `RIVIERACAM_CONNECTOR_API_BASE` | config (o `config.json`) | Base de la app (`https://appriviera.rivieraopen.com`) |
| `RIVIERACAM_CONNECTOR_TOKEN` | config (o `config.json`) | Token del puente (Admin → Emitir) |
| `RIVIERACAM_RECORDER_ALIAS` | config | Alias NVR (`riviera-piloto-17`) |

La Stream Key **solo** se introduce en el Mac/host del club (env o `.secrets/`). El backend Riviera **no** la necesita.

Opcionales del modo túnel (no usar con `--cf`):

| Variable | Uso |
| --- | --- |
| `RIVIERACAM_HLS_PUBLIC_BASE` | Base HTTPS del túnel (`localhost.run`) — **ignorada en modo `--cf`** |
| `RIVIERACAM_HLS_PORT` | Puerto HLS local (default 8787) |
| `RIVIERACAM_HLS_ORIGIN_KEY` | Path-secret del origen local |

### En el servidor Riviera (Vercel → proyecto `riviera-padel`)

Firma y entrega HLS **después** de autorizar sesión / admin + club + cancha + horario. El cliente nunca recibe el UID crudo como URL reproducible.

| Variable | Quién la lee | Qué es |
| --- | --- | --- |
| `CF_STREAM_CUSTOMER_CODE` | `api/rivieracam/_lib/streamSignedUrl.js` | Código `customer-<CODE>.cloudflarestream.com` |
| `CF_STREAM_SIGNING_KEY_ID` | idem (preferido) | `kid` de la signing key Stream |
| `CF_STREAM_SIGNING_KEY_JWK` | idem (preferido) | JWK JSON privado (string) para RS256 local |
| `CF_STREAM_ACCOUNT_ID` | fallback API `/token` | Account ID Cloudflare |
| `CF_STREAM_API_TOKEN` | fallback API `/token` | Token API con permiso Stream Write (rate-limited) |
| `CF_STREAM_TOKEN_TTL_SEC` | opcional | TTL del JWT (default 3600) |

**No** configures `RIVIERACAM_LIVE_HLS_URL` global (afectaría a todas las cámaras).

Sesión Riviera Cam (ya en Vercel, no son de Stream): `RIVIERACAM_SESSION_PEPPER`, `RIVIERACAM_RATE_PEPPER`, etc.

## Flujo de firma (reproducción)

1. Jugador (cookie `rivieracam_session`) o master admin (Bearer) pide `GET /api/rivieracam/live?assignmentId=…`.
2. El API valida sesión/admin, asignación publicada (jugador), club, cancha y ventana horaria.
3. Si `live_input_id` es UID Cloudflare → `buildSignedCloudflareHlsUrl(uid)`:
   - mint JWT RS256 local (`CF_STREAM_SIGNING_KEY_*`) o POST `/stream/{uid}/token`;
   - responde `hlsUrl = https://customer-<CODE>.cloudflarestream.com/<TOKEN>/manifest/video.m3u8`;
   - `mediaMode = cloudflare_stream_signed`.
4. Sin claves de firma → `needs_media_service` (no se filtra URL sin firmar).
5. El reproductor usa **solo** ese `hlsUrl`. Con origen CF no hay proxy de segmentos ni `localhost.run`.

### Comprobar rechazo sin firma

Con `requireSignedURLs=true`, abrir en Safari (sin sesión Riviera):

```text
https://customer-<CODE>.cloudflarestream.com/<LIVE_INPUT_UID>/manifest/video.m3u8
```

Debe fallar (403 / error de reproducción). Solo la URL con token firmado por `/api/rivieracam/live` debe reproducir.

## Arranque en la Mac (piloto)

```bash
cd /Users/nevyldev/Documents/Programacion/retas-new-main
# Cargar secretos del club (Stream Key, Live Input ID, …)
set -a && source tools/rivieracam-connector/.secrets/padelito.env && set +a
npm run connector:build
npm run connector:live:doctor
# Directo RTMPS → Cloudflare (sin túnel):
npm run connector:live:start -- --cf
```

Perfil piloto: **sub → H.264 yuv420p 640×360**. Requiere `brew install ffmpeg` y gateway Reolink en LAN.

Con `--cf` el heartbeat **no** publica `hlsPublicBase` de túnel y limpia `live_playback_id` de la cámara del canal para que el API no sirva manifiestos de `localhost.run`.

## Pasos de activación

1. Cloudflare Dashboard → Stream → Live inputs → Create  
2. `recording.mode=automatic`, `requireSignedURLs=true`  
3. Copia RTMPS URL, Stream Key, Live Input UID  
4. Carga vars del club en el Mac (tabla arriba)  
5. Carga vars de firma + `CF_STREAM_CUSTOMER_CODE` en Vercel Production  
6. Admin → Vincular cámara (Right Cam / Cancha 1) con el mismo Live Input UID si aún no migró el heartbeat  
7. `npm run connector:live:start -- --cf`  
8. Probar en iPhone (datos móviles) vía App Riviera → Riviera Cam → Cancha 1
