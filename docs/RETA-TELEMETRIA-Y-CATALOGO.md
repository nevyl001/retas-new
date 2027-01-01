# Cierre de retas · diagnóstico local y propuesta de catálogo

## Cuándo intervenir

La preparación selectiva está **en borrador**. Para considerar el cambio debe existir un cierre real posterior al PR #16, confirmado por la interfaz, con `durationMs > 3000` **o** `totalRequests >= 100`. Una medición de 3000 ms y 99 peticiones queda dentro del objetivo. Una de 3001 ms o una con 100 peticiones requiere revisión.

No usar una prueba sintética, una reparación de historial ni la reta anterior al PR como disparador. No hay activación automática. Si el exceso proviene de otra etapa, investigar esa etapa primero.

## Cómo leer la medición

Cuando se publique esta versión, «Finalizar» en Mis retas guardará un resumen después de confirmar la sincronización y la actualización de `is_finished`. Los cinco últimos resúmenes se conservan en `localStorage` bajo `riviera:reta-close:v1`, primero el más reciente. Se comparten entre pestañas y cuentas del mismo origen y perfil del navegador. Sobreviven al cierre de la pestaña si el navegador permite almacenamiento persistente. Si se bloquea o se llena, el cierre continúa y la última muestra podría ser anterior.

Para consultar el resumen, abrir la consola de la app en el mismo perfil. Comparar con el registro de consola del cierre recién realizado para descartar una muestra antigua. Esta lectura no modifica nada.

```js
JSON.parse(localStorage.getItem("riviera:reta-close:v1") ?? "[]")[0]
```

- `durationMs` mide el pipeline, igual que la línea `complete`. Excluye la carga previa de parejas y partidos, el marcado final y el tiempo del modal.
- `totalRequests` equivale a `report.requests.length`. Incluye RPC y tablas. `stageRequestCounts` agrupa ese total por etapa. `rpcCounts` describe un subconjunto del mismo total y no debe sumarse otra vez.
- `usedCatalogFallback` indica que no se pudo usar el lote completo de identidades del PR #16. No garantiza que la preparación general terminara ni que fuera el origen del exceso.
- Los nombres de operaciones ajenos a la lista permitida se agrupan en `other`. No se guardan IDs, fecha, nombre del club o jugadores, errores, argumentos ni peticiones individuales. No hay envío remoto ni temporizadores.
- El recolector observa al cliente compartido de Supabase. Otras consultas simultáneas pueden aumentar los conteos. Los cierres instrumentados que se solapan en una pestaña se descartan del resumen local. Dos pestañas que escriban a la vez pueden perder una muestra.
- Hasta que se publique el guardado, consultar el registro `[career-event-pipeline:telemetry]` en la pestaña original antes de recargar. Confirmar también el resultado `ok` en la línea de UI. No copiar el objeto completo con identificadores.

## Propuesta pendiente · limitar la preparación a perfiles afectados

**Evidencia necesaria.** Revisar si se usó la ruta general y si creció `resolveIdentitiesMs` en `stageRequestCounts`. Buscar `riviera_jugadores_privados_listar` o múltiples llamadas a `ensure_granted_player_local`. Si se usó el lote rápido, revisar por separado red, partidas, rating y eventuales reintentos. Comparar con una reta de tamaño similar.

**Origen en el código.** En `src/lib/rivieraJugadores/careerEventPipeline/retaCloseRoster.ts`, un solo vínculo incompleto, ambiguo o revocado descarta el lote. En ese caso `pipeline.ts` prepara todas las concesiones mediante `prepareParticipacionIdentityForOrganizer`. En `syncParticipaciones/reta.ts` se fuerza además la sincronización del registro del organizador en `playerPoolSync.ts`.

1. **Separar los casos.** Para el conjunto único de IDs de las parejas, conservar los vínculos locales inequívocos y obtener una lista de pendientes. Distinguir una respuesta incompleta o fallida de una ausencia confirmada. No interpretar un fallo de red como permiso para crear o enlazar perfiles.
2. **Resolver solo los pendientes.** Usar búsquedas acotadas por organizador e ID fuerte y validar concesión, titularidad y revocación con los controles actuales. Limitar la preparación y reparación a esos perfiles. No inferir vínculos por nombre ni iniciar una sincronización global. Mantener el ID local para participación y el de origen para rating. Si no hay una asociación segura, conservar el bloqueo de integridad antes de las escrituras deportivas.
3. **Verificar antes de integrar.** Ensayar 12 jugadores y 15 partidos con 0, 1 y varios vínculos pendientes, múltiples concesiones ajenas, duplicados, revocación, error de red, doble clic y cambio de resultado. Exigir que el trabajo crezca con los pendientes y no con el tamaño del club. Comparar claves de participación, puntos y orden de rating con la ruta actual. No cambiar contratos, migraciones, triggers, Rewards ni funciones de Vercel.

La implementación futura debe ir en un commit independiente. El guardado de telemetría no cambia cómo se resuelven las identidades.
