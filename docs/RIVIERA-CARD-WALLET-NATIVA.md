# Riviera Card · Habilitación de Wallet nativa (Google / Apple)

Estado al 21-dic-2026 sobre `main` `3e2022b1` (Production `dpl_3dcexbwrYk7BNkZXsa1igUKgAuiK`).

La Riviera Card web, el check-in GPS/QR y el Riviera ID están activos. Los emisores nativos siguen **apagados**: la tarjeta muestra «Tarjeta web · Guarda el acceso desde Mi cuenta.» y no presenta botones de Wallet mientras `view.native.apple/google` sea `false`.

## Condición común (api/_wallet/native.js → `ready()`)

| Variable (Production) | Requerido | Estado |
|---|---|---|
| `RIVIERA_MEMBERSHIPS` | `true` | ✔ `true` |
| `WALLET_MODE` | `on` | ✔ `on` |
| `WALLET_SYNC_READY` | `true` | ✘ no existe |
| `WALLET_WORKER_SECRET` | ≥ 32 caracteres | ✘ no existe |

Además se necesita un único ejecutor privado que llame `POST /api/wallet` con `{"action":"worker"}` y `Authorization: Bearer $WALLET_WORKER_SECRET`. En plan Hobby los cron de Vercel son diarios; usar un programador externo. Habilitar `WALLET_SYNC_READY` solo después de comprobar lotes, errores y cola en un entorno de prueba.

## Paso A · Google Wallet

| Variable | Estado |
|---|---|
| `GOOGLE_WALLET_ISSUER_ID` (numérico) | ✘ no existe |
| `GOOGLE_WALLET_ACCOUNT_BASE64` (cuenta de servicio) | ✘ no existe |
| `GOOGLE_WALLET_PUBLISHED=true` | ✘ no existe |
| `GOOGLE_WALLET_PRIVATE_PHOTOS` | apagado; requiere autorización aparte |

Pendiente fuera del código:
1. En la [consola de Google Pay & Wallet](https://pay.google.com/business/console): perfil de emisor, usuarios de prueba y [aprobación de publicación](https://developers.google.com/wallet/generic/test-and-go-live/request-publishing-access).
2. Probar con un usuario autorizado en Android y conservar evidencia antes de publicar.
3. Configurar las variables solo en servidor (Production) y activar `GOOGLE_WALLET_PUBLISHED` al final.

El pase (`api/_wallet/google.js`) usa la clase `<issuer>.riviera_id_v1`, el Riviera ID vigente, un QR opaco `RON1.*` que no identifica a la persona y el enlace «Realizar check-in» a `/mi-riviera-card/<RID>`.

## Paso B · Apple Wallet (.pkpass)

Bloqueos actuales:
- **Plan Vercel Hobby: límite de 12 funciones.** `api/wallet-pass.js` (registro de dispositivos, actualización y baja de pases) sería la 13.ª y está excluido en `.vercelignore`. No quitar esa línea sin antes subir de plan o integrar sus rutas en `api/wallet.js`.
- Sin certificados ni variables de firma en Production:
  `APPLE_WALLET_TEAM_ID`, `APPLE_WALLET_PASS_TYPE`, `APPLE_WALLET_CERT_BASE64`, `APPLE_WALLET_KEY_BASE64`, `APPLE_WALLET_WWDR_BASE64`, `APPLE_WALLET_KEY_PASSWORD`, `WALLET_APPLE_ENABLED`.
- Falta `public/wallet/apple.svg` (distintivo oficial en español, según la [licencia de Apple](https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/)).

Pasos:
1. Confirmar la membresía de [Apple Developer](https://developer.apple.com/programs/) y el Team ID.
2. Crear el Pass Type ID, generar el certificado de pase desde el llavero del titular y descargar el intermedio WWDR. [Guía](https://developer.apple.com/wallet/get-started/).
3. Resolver el límite de funciones (plan Pro o rutas de `wallet-pass` dentro de `api/wallet.js`) y retirar la exclusión de `.vercelignore` en ese mismo cambio.
4. Configurar las variables en un entorno de prueba, validar firma, descarga en Safari físico, actualización vía web service/APNs y baja. Solo entonces `WALLET_APPLE_ENABLED=true` en Production.

## Paso C · Check-in (activo)

- Al abrir la tarjeta o el enlace del pase se llega a `/mi-riviera-card/<RID>` con el QR temporal (90 s) y «Realizar check-in» en la primera pantalla.
- `wallet_geo`: sesión vigente ligada al Riviera ID, tarjeta activa, precisión ≤ 50 m, lectura con menos de 30 s, cupo mensual y radio de la sede.
- `wallet_network_27` / `wallet_network_v1`: concesión maestra auditada del club, `organizador_game_modes.wallet_checkin = true`, credencial bloqueada (`for update`), digest único por visita (repetir la confirmación devuelve `repeated`, no duplica), intervalo mínimo entre visitas (`wallet_network_settings.interval_minutes`, hoy 60) y descuento de cupo.
- Sedes: Hack Pádel (GPS + QR, check-in activo) y Padelito Warehouse (GPS + QR, **`wallet_checkin` desactivado**: rechaza visitas hasta que la cuenta madre lo active).

## Avisos

`RIVIERA_NOTICES=true` solo muestra avisos de vigencia dentro de la tarjeta. Los avisos programados de `0201` (`card_notices`) requieren además `REACT_APP_CARD_MESSAGES=true` y la migración aplicada; ambos siguen pendientes. El correo de renovación requiere `RIVIERA_NOTICE_MAIL=true` (no existe).
