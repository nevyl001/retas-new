# Cierre operativo 2.9 — tickets separados (fuera de este cierre)

## T1 · Ranking interno: −570 PTS vs 0 pts
- Dónde: `riviera_ranking_interno_resumen_por_organizador`.
- Síntoma: un jugador muestra −570 PTS en el resumen interno mientras su ficha muestra 0 pts.
- Hipótesis: el resumen suma ajustes manuales negativos que la ficha filtra (`subtipo = ajuste_manual`).
- Aceptación: resumen y ficha coinciden para el mismo organizador; sin tocar triggers `0178`/`0179`.

## T2 · Desglose de puntos: 3 vs 5 clubes
- Dónde: `src/lib/rivieraJugadores/playerPointsBreakdown.ts`.
- Síntoma: el desglose lista 3 clubes cuando el jugador tiene participaciones en 5.
- Aceptación: el desglose incluye todos los clubes con puntos (excluyendo cuentas de prueba como Club Test).

## T3 · Fixtures con fecha fija
- Dónde: `rewards0061` y `rewardsScripts`.
- Síntoma: tests dependientes de fechas absolutas que caducan con el calendario.
- Aceptación: fixtures relativas a `Date.now()` o con reloj simulado (`jest.useFakeTimers`).

## T4 · 9 tests omitidos
- Síntoma: la suite Jest reporta 9 tests `skipped`.
- Aceptación: cada uno se reactiva o se elimina con justificación; baseline sin `skip`.

## T5 · Sitio oficial duplicado: `0203` vs `WebPublications` (`0199`)
- Estado (2026-12-25): `0199_riviera_web` registrada en producción con `migration repair` (sus objetos ya existían). `0203` **no** aplicada; vive solo en `chore/cierre-operativo-29` (`7b35666c`, `a19ba7af`) junto con `SitioOficialPanel`.
- Mecanismo en `main` (`0199`): tabla `riviera_web_publications` (una fila por torneo o marca, `visible` en `false` por defecto, RLS solo `admin_users`) + `riviera_web_events()`/`riviera_web_catalog()`, administrado desde `src/components/admin/WebPublications.tsx`.
- Mecanismo en la rama (`0203`): columna `torneo_express.publicar_sitio_oficial` (por defecto `false`) + `admin_set_torneo_express_sitio_oficial()` restringida a `is_master_admin()`, administrado desde `SitioOficialPanel`.
- Riesgo: dos fuentes de verdad para "publicado en rivieraopen.com"; un torneo podría quedar visible en una y oculto en la otra.
- Decisión pendiente: conservar solo `WebPublications` (descartar `0203` y el panel) o migrar a la columna (y retirar la tabla). Hasta decidir: no aplicar `0203` ni integrar `SitioOficialPanel`.
