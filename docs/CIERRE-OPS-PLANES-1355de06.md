# Centro de operaciones · Planes de cuenta

## Punto de partida

El cierre de los PR #21 y #22 quedó registrado en `1355de068b0ebc292151f9b48d3a886cbf9b7f80`. En ese corte, producción estaba READY con HTTP 200, el CI de main terminó sin advertencias de Node.js 20 y se verificaron 12 funciones con `api/wallet-pass.js` excluido. Esta revisión es local y no vuelve a consultar producción.

## Corrección

El resumen de organizador asignaba BLACK a las cuentas con marca propia y todos los módulos, y ESSENTIAL al tramo básico. Esos nombres se reservan para jugadores. El Centro de operaciones muestra PRO si la cuenta tiene marca personalizada o al menos cuatro módulos activos, y BASE en los demás casos. Se conservan las habilitaciones y los estilos de cada cuenta. El encabezado, el menú, el diálogo de upgrades y su enlace de WhatsApp leen el mismo resumen.

## Validación local

- Typecheck, ESLint de los dos archivos TypeScript y build correctos. Jest pasó 59 pruebas focalizadas. Suite completa con 3631 aprobadas, 121 omitidas y cero fallos.
- Chromium con datos sintéticos, componentes del repositorio y CSS del build. En 390×844 y 1440×900 se midieron 0 px de desbordamiento horizontal en encabezado, menú y diálogo al alternar Hack Padel, comunidad, Valvidub Sports y Hack Padel.
- Sin cambios de API, CSS ni Vercel. Se mantienen las 12 funciones del árbol y la exclusión del emisor nativo. Prueba local sin sesión en catalog, live, playback, coverage y clips con HTTP 401 y `private, no-store`.

## Pendientes para ventana dedicada

1. Lote B de ACL, seis tablas y 22 permisos. Requiere aprobación independiente.
2. Revisión individual de funciones SECURITY DEFINER y administrativas de Cam.
3. Diagnóstico con el club de la identidad con `riviera_id` nulo antes de cualquier ajuste.
4. Conciliación de reservas físicas y del conector de Riviera Cam, incluidos `connector_id` y `source_ref`. Mantener la denegación sin sesión.

No se aplicó SQL ni se modificaron datos o políticas de acceso.
