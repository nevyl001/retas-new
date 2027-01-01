# Cierre de Liga Flex y pendientes de operación

Base de la app `b93959aa`. El sitio oficial tiene su propia rama desde `bfaa8b07`. Estas ramas son locales. El informe recoge la auditoría previa de solo lectura de `padel-app` y el estado observado en GitHub. Hay que revalidarlos antes de cualquier operación remota.

## 1. Conciliación de 0229 y 0230

### Estado conciliado al 1 de enero de 2027

La auditoría de solo lectura de `padel-app` confirmó las versiones 0228, 0229 y 0230 en el historial. El corte anterior que terminaba en 0228 quedó superado. Este PR recupera [0229](../supabase/migrations/0229_flex_corregir_marcador.sql) para reproducir el esquema desde Git. **En padel-app no se debe volver a ejecutar 0229 ni reparar el historial.** La recuperación se verificó contra el informe local de la auditoría previa, sin nuevas consultas remotas.

Las tres funciones de 0229 coincidieron en firma y valores predeterminados, retorno `jsonb`, propietario `postgres`, `SECURITY DEFINER` y `search_path = pg_catalog, public, pg_temp`. De los roles revisados solo `authenticated` tenía EXECUTE. No tenían acceso directo `PUBLIC`, `anon` ni `service_role`.

| Firma | SHA-256 de prosrc |
| --- | --- |
| `flex_guardar_marcador(uuid,integer,integer)` | `d8bf16f0f4688912450b55747d14e8556b032c602ad36141de0a6e270ec0044b` |
| `flex_corregir_jornada(uuid,jsonb,text,uuid[])` | `6454cd3fea6bfe4e8d1e689fe36cf25e3f8038112b680a20d61370342841e69d` |
| `flex_corregir_marcador(uuid,integer,integer,text,uuid[])` | `30e37b9bd9f86ee2b720adff2e8295cd3d88aedd17f93213a8d2066fc684d240` |

Las huellas anteriores corresponden al cuerpo entre los delimitadores `AS $$` y `$$;`, incluidos los saltos de línea. Las siguientes corresponden a archivos completos.

| Versión | Fuente de referencia | SHA-256 del archivo |
| --- | --- | --- |
| 0229 | Recuperada sin cambios del commit local `6ff4268399933e47ad40df3d3ada24d02a040ea8`, archivo `supabase/migrations/0229_flex_corregir_marcador.sql` | `832c8b87419e4d6514bd8eb49d0ee01596db76ab5e676bec242ccc52e3db1581` |
| 0230 | En la base de la app, commit `c144bef2d7a0d1d0322766f5cbe610f93b4f840e`, archivo `supabase/migrations/0230_flex_costo_jornada.sql` | `da34b419ab6dadb56445730a4955389b2b2d715c114246c8ad8b0b2862f84968` |

### Checklist histórico para otros entornos con divergencias verificadas

- [ ] Confirmar proyecto, rama, versión de la CLI y responsable. Respaldar el historial de `supabase_migrations.schema_migrations`, las definiciones, propietarios, permisos y restricciones actuales. Guardar el respaldo fuera de Git y ensayar su restauración.
- [x] Se verificaron los bytes de 0229 contra el original de Git y las tres huellas de los cuerpos contra el inventario previo.
- [ ] Comparar en solo lectura los nombres de parámetros, tipos, valores predeterminados, retorno, cuerpo, propietario, modo de seguridad, `search_path`, sobrecargas y permisos efectivos de las cuatro RPC de `public`. Verificar la autorización de organizador por `flex_league_can_write` y el acceso directo de `authenticated`, sin concesiones a `PUBLIC`, `anon` ni `service_role` en estas firmas.
  - `flex_guardar_marcador(uuid,integer,integer)`
  - `flex_corregir_marcador(uuid,integer,integer,text,uuid[])`
  - `flex_corregir_jornada(uuid,jsonb,text,uuid[])`
  - `flex_programar_jornada_con_costo(uuid,date,time,time,integer,integer,integer,integer,numeric)`
- [ ] Confirmar que `trg_liga_partidos_sync_rating` sigue activo, sin alterarlo. Comparar la restricción de `public.liga_jornada_flex.costo_mxn` y su tipo `numeric(10,2)`. Una jornada con NULL hereda la tarifa, cero indica gratis y el máximo es 99 999 999.99 MXN.
- [ ] Reconstruir en una base desechable desde 0228. Probar denegación anónima y de otro organizador. Con un organizador autorizado, corregir R05 · C4 de 6–0 a 0–6 en temporada cerrada. Verificar en `liga_flex_auditoria` actor, motivo de 4 a 300 caracteres, partido, valor anterior y nuevo. Comprobar clasificación, desempate, podio, sustitución de puntos y rating. Repetir el mismo resultado y confirmar `unchanged`, sin duplicados ni reapertura. Verificar que una captura nueva siga bloqueada.
- [ ] Comprobar que abrir Convocatoria con un borrador antiguo no escribe en la base. Cambiar el horario explícitamente y comprobar que se conserva el costo. Ensayar la tarifa heredada, gratis, importe propio y rechazo de negativos.

### Decisión y reversión

- [ ] Si falta algún objeto, existe una diferencia o el historial cambió, detenerse y revisar la discrepancia por separado. No ejecutar las migraciones en bloque.
- [ ] Solo con coincidencia completa y autorización explícita, conciliar exclusivamente los metadatos de las versiones ausentes como aplicadas. Revisar el historial y comparar de nuevo esquema y permisos. Registrar evidencia de cada versión y el responsable.
- [ ] Ante un error, detener la segunda operación y solicitar la restauración de los metadatos previos según el respaldo. No eliminar funciones, columnas ni datos. La conciliación no incluye los lotes ACL A/B.

## 2. GitHub · revisión humana de production-audit

El flujo [de auditoría diaria](../.github/workflows/audit-career-integrity-daily.yml) comparte el grupo `audit-career-integrity` y conserva las ejecuciones activas. El CI de publicación y la auditoría de producción son controles independientes.

- [ ] El revisor autorizado del entorno debe verificar el SHA, el origen y los cambios del workflow, `scripts/run-audit-suite-ci.mjs` y los scripts invocados. Comprobar que los secretos estén configurados sin imprimir valores.
- [ ] La [ejecución del 26 de diciembre](https://github.com/nevyl001/retas-new/actions/runs/51985684163) esperaba aprobación de un revisor. Si sigue retenida, aprobar solo una revisión confiable y vigente o cancelar la obsoleta. Revisar después la [del 31 de diciembre](https://github.com/nevyl001/retas-new/actions/runs/53032487324), que estaba en cola, o la última que la sustituya. Conservar la protección del entorno.
- [ ] Exigir una corrida completa en verde de integridad, aislamiento público y paridad de carrera. Adjuntar el enlace y SHA. No se aprobaron ni cancelaron ejecuciones desde estas ramas.
- [ ] Revisar por separado los cambios de la app y del sitio. Su publicación queda pendiente de autorización. No vincular el despliegue con una reparación de historial.

## 3. Riviera Cam · información que debe confirmar el club

El inventario previo detectó una asignación publicada con DVR y sin fin, un endpoint con `connector_id` nulo y un conector sin revocar que no coincidía con la referencia de origen. La firma de `rivieracam_player_playback` recibe asignación y hora. No se encontró `rivieracam_player_recording_access` en el esquema consultado. Una sesión válida por sí sola no acredita una reserva.

- [ ] **Operación del club** debe identificar la fuente oficial de reservas, identificador de turno, club, sede y cancha física, zona horaria, inicio, fin, estado, cancelación y cambios de cancha. Solicitar ejemplos sintéticos de turno válido y cancelado.
- [ ] **Responsable de reservas** debe confirmar cómo se relacionan titular e invitados con el jugador interno y su Riviera ID verificado, cuándo se revoca la autorización y cómo se notifica. No enviar datos personales, claves, enlaces firmados ni grabaciones.
- [ ] **Técnico de la sede** debe conciliar club, cancha, cámara, asignación, endpoint, conector activo, alias, canal y prefijo R2. Contrastar `source_ref` con el identificador real. Respaldar el mapeo y definir cómo revertirlo antes de solicitar cambios. No deducir el conector por ser el único disponible.
- [ ] **Equipo de producto y backend** debe validar en un entorno aislado que `playback.js`, `coverage.js` y `clips.js` exigen el mismo permiso de servidor. Rechazar pertenencia ambigua, otro club, invitado revocado, turno cancelado y segmentos que salgan de la ventana reservada. Denegar exactamente al cumplir 48 h desde el fin, sin tolerancia. Alinear el límite actual de MP4 de 40 h, retención y caducidad de enlaces antes de habilitar la ventana completa.
- [ ] Confirmar 401 sin sesión para solicitudes válidas, 403/404 sin detalles internos y `private, no-store`. Mantener bloqueada la habilitación hasta validar la fuente y obtener autorización separada. Este cierre no modifica Cam ni sus permisos.
