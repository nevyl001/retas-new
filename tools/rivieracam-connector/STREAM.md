# Cloudflare Stream — directo Riviera Cam

## Para qué

El NVR Reolink no entrega HLS. El puente Mac captura `preview` (sub 640×360@10) y empuja RTMPS a **Cloudflare Stream Live Input**, que publica HLS HTTPS para Safari iPhone / Chrome.

## Costos (oficiales Cloudflare Stream)

- Ingesta / encoding: gratis
- Entrega: ~USD 1 / 1 000 minutos vistos
- Grabación automática del live: ~USD 5 / 1 000 minutos almacenados — borra recordings del Live Input tras pruebas; no dejes 24/7 sin limpieza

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
