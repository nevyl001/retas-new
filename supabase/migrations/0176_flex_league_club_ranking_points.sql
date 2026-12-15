-- 0176_flex_league_club_ranking_points.sql
-- Acredita puntos de Ranking del Club por jornada de Riviera League Flex
-- (independiente de los pts de jornada internos de la liga).
-- Tabla: 1°=100, 2°=75, 3°=50, 4°+=25.
-- Idempotente: sync recalcula; backfill actualiza filas existentes sin duplicar.

CREATE OR REPLACE FUNCTION public.flex_league_club_ranking_points(p_posicion integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT CASE
    WHEN p_posicion IS NULL OR p_posicion < 1 THEN 0
    WHEN p_posicion = 1 THEN 100
    WHEN p_posicion = 2 THEN 75
    WHEN p_posicion = 3 THEN 50
    ELSE 25
  END;
$fn$;

COMMENT ON FUNCTION public.flex_league_club_ranking_points(integer) IS
  'Puntos de Ranking del Club por posición final en jornada Flex League (no altera pts de jornada).';

REVOKE ALL ON FUNCTION public.flex_league_club_ranking_points(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flex_league_club_ranking_points(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.flex_league_club_ranking_points(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.flex_league_club_ranking_points(integer) TO anon;

CREATE OR REPLACE FUNCTION public.sync_flex_jornada_career_participaciones(p_jornada_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_j record;
  v_pos record;
  v_total_participantes integer;
  v_rj_id uuid;
  v_existing_id uuid;
  v_club_label text;
  v_fecha date;
  v_evento_nombre text;
  v_resultado public.jugador_resultado;
  v_partidos_detalle jsonb;
  v_pg integer;
  v_pp integer;
  v_pe integer;
  v_pj integer;
  v_metadata jsonb;
  v_club_pts integer := 0;
  v_synced integer := 0;
  v_updated integer := 0;
  v_unresolved integer := 0;
  v_active_jp_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF p_jornada_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'p_jornada_id requerido');
  END IF;

  SELECT
    j.id AS jornada_id,
    j.liga_id,
    j.numero,
    j.fecha,
    j.estado AS jornada_estado,
    l.nombre AS liga_nombre,
    l.modalidad,
    l.organizador_id
  INTO v_j
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Jornada no encontrada');
  END IF;

  IF v_j.modalidad::text <> 'flex_league' THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'not_flex_league');
  END IF;

  -- Solo jornadas confirmadas/completadas generan participación en historial
  IF v_j.jornada_estado IS DISTINCT FROM 'completed' THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'jornada_not_completed');
  END IF;

  SELECT COUNT(*)::integer
  INTO v_total_participantes
  FROM public.liga_flex_posiciones fp
  WHERE fp.jornada_id = p_jornada_id
    AND COALESCE(fp.partidos, 0) > 0;

  IF COALESCE(v_total_participantes, 0) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_played_participants');
  END IF;

  v_club_label := public.riviera_public_club_label(ARRAY[]::text[], v_j.organizador_id::text);
  v_fecha := COALESCE(
    v_j.fecha,
    (
      SELECT MAX(lp.created_at)::date
      FROM public.liga_partidos lp
      WHERE lp.jornada_id = p_jornada_id
    ),
    CURRENT_DATE
  );
  v_evento_nombre := btrim(COALESCE(v_j.liga_nombre, 'Liga Flex')) || ' - Jornada ' || v_j.numero::text;

  FOR v_pos IN
    SELECT
      fp.jugador_id AS liga_jugador_id,
      fp.posicion,
      fp.puntos AS flex_puntos,
      fp.partidos,
      fp.games_favor,
      fp.games_contra,
      lj.nombre AS jugador_nombre
    FROM public.liga_flex_posiciones fp
    JOIN public.liga_jugadores lj ON lj.id = fp.jugador_id
    WHERE fp.jornada_id = p_jornada_id
      AND COALESCE(fp.partidos, 0) > 0
    ORDER BY fp.posicion ASC
  LOOP
    -- Resolver ficha local del club anfitrión (incluye cedidos cuyo registro local pertenece al club)
    SELECT rj.id
    INTO v_rj_id
    FROM public.riviera_jugadores rj
    WHERE rj.organizador_id = v_j.organizador_id
      AND lower(btrim(rj.nombre)) = lower(btrim(v_pos.jugador_nombre))
      AND rj.estado = 'activo'
    ORDER BY rj.created_at ASC
    LIMIT 1;

    IF v_rj_id IS NULL THEN
      v_unresolved := v_unresolved + 1;
      CONTINUE;
    END IF;

    -- Asegurar vínculo con identidad oficial Riviera sin tocar ledger ni publicación
    PERFORM public.ensure_official_profile_link_for_participacion(v_rj_id, v_j.organizador_id);

    -- Construir partidos_detalle desde liga_partidos (con ronda, cancha, pareja, rival y marcador)
    WITH player_matches AS (
      SELECT
        lp.id,
        COALESCE(lp.ronda, 1) AS ronda,
        lp.cancha,
        lp.created_at,
        CASE
          WHEN p1.jugador1_id = v_pos.liga_jugador_id THEN j1_2.nombre
          WHEN p1.jugador2_id = v_pos.liga_jugador_id THEN j1_1.nombre
          WHEN p2.jugador1_id = v_pos.liga_jugador_id THEN j2_2.nombre
          ELSE j2_1.nombre
        END AS pareja_nombre,
        CASE
          WHEN v_pos.liga_jugador_id IN (p1.jugador1_id, p1.jugador2_id)
            THEN COALESCE(j2_1.nombre, '?') || ' / ' || COALESCE(j2_2.nombre, '?')
          ELSE COALESCE(j1_1.nombre, '?') || ' / ' || COALESCE(j1_2.nombre, '?')
        END AS rival_nombre,
        CASE
          WHEN v_pos.liga_jugador_id IN (p1.jugador1_id, p1.jugador2_id)
            THEN COALESCE(lp.score_pareja1, 0)
          ELSE COALESCE(lp.score_pareja2, 0)
        END AS gf,
        CASE
          WHEN v_pos.liga_jugador_id IN (p1.jugador1_id, p1.jugador2_id)
            THEN COALESCE(lp.score_pareja2, 0)
          ELSE COALESCE(lp.score_pareja1, 0)
        END AS gc
      FROM public.liga_partidos lp
      JOIN public.liga_jornada_parejas p1 ON p1.id = lp.pareja1_id
      JOIN public.liga_jornada_parejas p2 ON p2.id = lp.pareja2_id
      LEFT JOIN public.liga_jugadores j1_1 ON j1_1.id = p1.jugador1_id
      LEFT JOIN public.liga_jugadores j1_2 ON j1_2.id = p1.jugador2_id
      LEFT JOIN public.liga_jugadores j2_1 ON j2_1.id = p2.jugador1_id
      LEFT JOIN public.liga_jugadores j2_2 ON j2_2.id = p2.jugador2_id
      WHERE lp.jornada_id = p_jornada_id
        AND lp.score_pareja1 IS NOT NULL
        AND lp.score_pareja2 IS NOT NULL
        AND v_pos.liga_jugador_id IN (
          p1.jugador1_id, p1.jugador2_id, p2.jugador1_id, p2.jugador2_id
        )
    )
    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', pm.id,
            'ronda', pm.ronda,
            'cancha', pm.cancha,
            'fase', 'Jornada ' || v_j.numero::text,
            'pareja', pm.pareja_nombre,
            'rival', pm.rival_nombre,
            'games_favor', pm.gf,
            'games_contra', pm.gc,
            'resultado', CASE
              WHEN pm.gf > pm.gc THEN 'win'
              WHEN pm.gf < pm.gc THEN 'loss'
              ELSE 'draw'
            END,
            'fecha', COALESCE(pm.created_at::text, v_fecha::text)
          )
          ORDER BY pm.ronda ASC, COALESCE(pm.cancha, 0) ASC, pm.created_at ASC
        ),
        '[]'::jsonb
      ),
      COUNT(*)::integer,
      COUNT(*) FILTER (WHERE pm.gf > pm.gc)::integer,
      COUNT(*) FILTER (WHERE pm.gf < pm.gc)::integer,
      COUNT(*) FILTER (WHERE pm.gf = pm.gc)::integer
    INTO v_partidos_detalle, v_pj, v_pg, v_pp, v_pe
    FROM player_matches pm;

    IF COALESCE(v_pj, 0) = 0 THEN
      CONTINUE;
    END IF;

    v_resultado := CASE
      WHEN v_pos.posicion = 1 THEN 'victoria'::public.jugador_resultado
      ELSE 'participación'::public.jugador_resultado
    END;

    v_club_pts := public.flex_league_club_ranking_points(v_pos.posicion);

    v_metadata := jsonb_build_object(
      'subtipo', 'liga_jornada',
      'modalidad', 'flex_league',
      'modalidad_label', 'Liga Flex',
      'liga_id', v_j.liga_id,
      'liga_nombre', v_j.liga_nombre,
      'jornada_numero', v_j.numero,
      'fecha', v_fecha::text,
      'evento_en', v_fecha::text,
      'organizador_id', v_j.organizador_id::text,
      'club_name', v_club_label,
      'posicion_jornada', v_pos.posicion,
      'total_participantes', v_total_participantes,
      'lugar', v_pos.posicion::text || 'º de ' || v_total_participantes::text,
      'jornada_ganada', (v_pos.posicion = 1),
      'flex_puntos_jornada', COALESCE(v_pos.flex_puntos, 0),
      'partidos_jugados', v_pj,
      'partidos_ganados', v_pg,
      'partidos_perdidos', v_pp,
      'partidos_empatados', v_pe,
      'puntos_evento', v_club_pts,
      'puntos_aplicados', true,
      'puntos_desglose', CASE
        WHEN v_pos.posicion = 1 THEN jsonb_build_object('flex_league_podio_1', v_club_pts)
        WHEN v_pos.posicion = 2 THEN jsonb_build_object('flex_league_podio_2', v_club_pts)
        WHEN v_pos.posicion = 3 THEN jsonb_build_object('flex_league_podio_3', v_club_pts)
        ELSE jsonb_build_object('flex_league_participacion', v_club_pts)
      END,
      'ranking_puntos_esquema', 'riviera_open_v1',
      'partidos_detalle', v_partidos_detalle
    );

    -- Buscar si ya existe participación para esta identidad + jornada (idempotente)
    SELECT jp.id
    INTO v_existing_id
    FROM public.jugador_participaciones jp
    WHERE jp.tipo_evento = 'liga'
      AND jp.evento_id = p_jornada_id
      AND jp.jugador_id IN (
        SELECT g.jugador_id
        FROM public.get_public_career_jugador_ids(v_rj_id) AS g(jugador_id)
      )
    ORDER BY jp.created_at ASC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.jugador_participaciones
      SET
        evento_nombre = v_evento_nombre,
        fecha = v_fecha,
        resultado = v_resultado,
        sets_favor = COALESCE(v_pos.games_favor, 0),
        sets_contra = COALESCE(v_pos.games_contra, 0),
        puntos_obtenidos = v_club_pts,
        metadata = v_metadata
      WHERE id = v_existing_id;

      v_active_jp_ids := array_append(v_active_jp_ids, v_existing_id);
      v_updated := v_updated + 1;
    ELSE
      INSERT INTO public.jugador_participaciones (
        jugador_id,
        tipo_evento,
        evento_id,
        evento_nombre,
        fecha,
        pareja_con,
        resultado,
        sets_favor,
        sets_contra,
        puntos_obtenidos,
        metadata
      )
      VALUES (
        v_rj_id,
        'liga'::public.jugador_tipo_evento,
        p_jornada_id,
        v_evento_nombre,
        v_fecha,
        NULL,
        v_resultado,
        COALESCE(v_pos.games_favor, 0),
        COALESCE(v_pos.games_contra, 0),
        v_club_pts,
        v_metadata
      )
      RETURNING id INTO v_existing_id;

      v_active_jp_ids := array_append(v_active_jp_ids, v_existing_id);
      v_synced := v_synced + 1;
    END IF;
  END LOOP;

  -- Limpiar participaciones obsoletas si alguien salió tras una corrección de la jornada Flex
  DELETE FROM public.jugador_participaciones jp
  WHERE jp.tipo_evento = 'liga'
    AND jp.evento_id = p_jornada_id
    AND jp.metadata->>'modalidad' = 'flex_league'
    AND NOT (jp.id = ANY(v_active_jp_ids));

  RETURN jsonb_build_object(
    'ok', true,
    'jornada_id', p_jornada_id,
    'inserted', v_synced,
    'updated', v_updated,
    'unresolved', v_unresolved
  );
END;
$function$;

COMMENT ON FUNCTION public.sync_flex_jornada_career_participaciones(uuid) IS
  'Sincroniza historial de carrera de jornadas Flex completadas; acredita Ranking del Club (100/75/50/25) sin alterar flex_puntos_jornada.';

-- Backfill idempotente: recalcula puntos_obtenidos y metadata de ranking
-- para todas las participaciones Flex ya sincronizadas. No toca flex_puntos_jornada.
WITH flex_rows AS (
  SELECT
    jp.id,
    public.flex_league_club_ranking_points(
      NULLIF(jp.metadata->>'posicion_jornada', '')::integer
    ) AS club_pts,
    COALESCE(NULLIF(jp.metadata->>'posicion_jornada', '')::integer, 0) AS posicion
  FROM public.jugador_participaciones jp
  WHERE jp.tipo_evento = 'liga'
    AND jp.metadata->>'modalidad' = 'flex_league'
    AND jp.metadata ? 'posicion_jornada'
),
to_update AS (
  SELECT
    fr.id,
    fr.club_pts,
    fr.posicion,
    CASE
      WHEN fr.posicion = 1 THEN jsonb_build_object('flex_league_podio_1', fr.club_pts)
      WHEN fr.posicion = 2 THEN jsonb_build_object('flex_league_podio_2', fr.club_pts)
      WHEN fr.posicion = 3 THEN jsonb_build_object('flex_league_podio_3', fr.club_pts)
      ELSE jsonb_build_object('flex_league_participacion', fr.club_pts)
    END AS desglose
  FROM flex_rows fr
  WHERE fr.club_pts > 0
)
UPDATE public.jugador_participaciones jp
SET
  puntos_obtenidos = tu.club_pts,
  metadata = jp.metadata
    || jsonb_build_object(
      'puntos_evento', tu.club_pts,
      'puntos_aplicados', true,
      'puntos_desglose', tu.desglose,
      'ranking_puntos_esquema', 'riviera_open_v1'
    )
FROM to_update tu
WHERE jp.id = tu.id
  AND (
    jp.puntos_obtenidos IS DISTINCT FROM tu.club_pts
    OR COALESCE((jp.metadata->>'puntos_evento')::integer, 0) IS DISTINCT FROM tu.club_pts
  );

-- Re-sincroniza jornadas completadas (idempotente; refuerza filas faltantes).
DO $backfill$
DECLARE
  v_j record;
  v_res jsonb;
BEGIN
  FOR v_j IN
    SELECT j.id
    FROM public.liga_jornadas j
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE l.modalidad::text = 'flex_league'
      AND j.estado = 'completed'
  LOOP
    v_res := public.sync_flex_jornada_career_participaciones(v_j.id);
  END LOOP;
END;
$backfill$;
