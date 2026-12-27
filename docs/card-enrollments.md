# Inscripciones en Riviera Card

## Activación pendiente de autorización

La propuesta `supabase/sql/proposal-card-enrollments.sql` queda fuera de las migraciones automáticas.
Las pruebas usan PGlite en memoria y un proveedor simulado. No ejecutarla contra Supabase sin aprobación.
Antes de activar, comparar el esquema real con la propuesta, revisar RLS y permisos de escritura
en las tablas deportivas y validar los enlaces públicos de los clubes.

Tras la aprobación y la instalación de las RPC, habilitar `RIVIERA_ENROLLMENTS=true` en el servidor
con Memberships y VAPID configurados. Comprobar que el programador privado existente invoque
`scripts/wallet-worker.mjs` cada minuto. No se incorpora un cron ni una función de Vercel.
Desactivar la bandera recupera la lectura anterior y pausa la entrega deportiva.
La captura SQL continúa mientras estén instalados los nuevos triggers.

## Qué produce un aviso

- Las RPC de inscripción y promoción de reserva de convocatoria escriben en
  `tournament_open_registration_entries`. Solo cuenta el estado confirmed.
- El armado directo usa parejas reales en `pairs`, el roster publicado en
  `tournament_public_config.americano_live` y los cuatro puestos de `duelos_2v2`.
  Los borradores que solo existen en el navegador no se notifican.
- El alta, la confirmación pública y la promoción de reserva de Flex confluyen
  en `liga_jornada_participantes`. Se enlazan las jornadas públicas por liga y número.
- Se resuelve la identidad oficial por clave y vínculos explícitos, nunca por nombre o contacto.
  La unicidad por jugador, producto y encuentro (o jornada) también cubre cambios de alineación,
  reintentos y reinscripciones. No se recuperan datos históricos en bloque.
- El evento queda en la misma transacción deportiva. No se crea un permiso comercial.
  La sesión de tarjeta recibe los avisos por `clubInbox`; leer o descartar solo cambia el aviso deportivo.

## Entrega

El worker reclama hasta 16 filas por llamada con SKIP LOCKED. Entrega como máximo una vez
por evento, solo durante la primera hora y con una sesión y suscripción vigentes.
Un fallo de proveedor o una interrupción tras reclamar el lote no se reintenta.
La bandeja conserva el aviso. 404 y 410 eliminan solo la suscripción exacta que caducó.
Los títulos sospechosos se sustituyen por un texto genérico en push.
La ruta siempre debe ser pública, sin parámetros ni fragmentos.

0211 y 0213 conservan una suscripción por credencial y un endpoint único.
La baja se guarda por credencial y en el navegador. Una sincronización automática no puede
revertirla. Reactivar explícitamente desde otra instalación puede sustituir al dispositivo anterior.
El permiso del sistema operativo es independiente.
