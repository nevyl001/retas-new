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
- Grabación automática del live (si se deja activa): **~USD 5 / 1 000 minutos almacenados** — desactívala o borra recordings tras pruebas; no dejes 24/7 sin limpieza

**Antes de activar:** crear un Live Input en la cuenta Cloudflare del proyecto y cargar `CF_STREAM_*` en el equipo del club + `CF_STREAM_CUSTOMER_CODE` en Vercel (`riviera-padel`). No activar facturación de grabación 24/7 sin cupo.

## Pasos

1. Cloudflare Dashboard → Stream → Live inputs → Create
2. Copia **RTMPS URL** y **Stream Key**
3. En el Mac:

```bash
export CF_STREAM_RTMPS_URL='rtmps://live.cloudflare.com:443/live/'
export CF_STREAM_KEY='<stream-key>'
export CF_STREAM_LIVE_INPUT_ID='<live-input-uid>'
# Opcional en Vercel (API):
# CF_STREAM_CUSTOMER_CODE, CF_STREAM_PLAYBACK_TOKEN, RIVIERACAM_LIVE_HLS_URL
```

4. `npm run connector:build && npm run connector:live:doctor`
5. Admin → Vincular cámara → Live Input ID + publicar tras prueba física
6. `npm run connector:live:start` (requiere `brew install ffmpeg`)

Perfil piloto fijado: **sub → H.264 yuv420p 640×360** (main 4K no se usa en el primer corte).
