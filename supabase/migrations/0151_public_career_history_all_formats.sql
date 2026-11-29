-- 0151_public_career_history_all_formats.sql
-- Corrige el historial público de carrera para TODOS los jugadores, clubes y formatos activos:
-- 1) Resuelve fichas cedidas (organizer_player_access) dentro de _riviera_official_jugador_ids_for_key.
-- 2) Respeta exclusiones en list_riviera_official_legacy_participaciones.
-- 3) Deduplica actividades repetidas entre perfiles vinculados en get_riviera_oficial_jugador_public_profile.
-- 4) Sincroniza automáticamente jornadas completadas y correcciones de marcador de Liga Flex
--    (con puntos_obtenidos = 0, sin tocar ledger, saldos, rating ni posiciones de ranking).
-- 5) Recupera de forma idempotente participaciones históricas faltantes en todos los formatos activos
--    (solo historial, puntos_obtenidos = 0, sin tocar ledger ni saldos).

-- ---------------------------------------------------------------------------
-- 1. Identidad oficial: incluir fichas cedidas activas (organizer_player_access)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._riviera_official_jugador_ids_for_key(p_official_player_key uuid)
RETURNS TABLE(riviera_jugador_id uuid)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH base_ids AS (
    SELECT pl.riviera_jugador_id
    FROM public.riviera_official_player_profile_link pl
    WHERE pl.official_player_key = p_official_player_key
    UNION
    SELECT i.canonical_riviera_jugador_id
    FROM public.riviera_official_player_identity i
    WHERE i.official_player_key = p_official_player_key
      AND i.canonical_riviera_jugador_id IS NOT NULL
  )
  SELECT b.riviera_jugador_id
  FROM base_ids b
  UNION
  SELECT opa.local_jugador_id
  FROM base_ids b
  JOIN public.organizer_player_access opa
    ON opa.jugador_id = b.riviera_jugador_id
   AND opa.is_active = true
  WHERE opa.local_jugador_id IS NOT NULL
  UNION
  SELECT opa.jugador_id
  FROM base_ids b
  JOIN public.organizer_player_access opa
    ON opa.local_jugador_id = b.riviera_jugador_id
   AND opa.is_active = true
  WHERE opa.jugador_id IS NOT NULL;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Participaciones legacy / sin ledger: respetar exclusiones
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_riviera_official_legacy_participaciones(
  p_riviera_jugador_id uuid,
  p_limit integer DEFAULT 5000
)
RETURNS SETOF public.jugador_participaciones
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jp.*
  FROM public.jugador_participaciones jp
  WHERE jp.jugador_id IN (
    SELECT ids.riviera_jugador_id
    FROM public._riviera_official_jugador_ids_for_key(
      public.resolve_official_player_key_for_jugador(p_riviera_jugador_id)
    ) ids
  )
    AND COALESCE(jp.metadata->>'subtipo', '') <> 'ajuste_manual'
    AND NOT public.is_jugador_participacion_excluded(
      jp.jugador_id,
      jp.tipo_evento::text,
      jp.evento_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.riviera_official_points_ledger l
      WHERE l.participacion_id = jp.id
    )
  ORDER BY jp.fecha DESC, jp.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 5000), 5000));
$function$;

-- ---------------------------------------------------------------------------
-- 3. Perfil público oficial: deduplicar por (event_type, event_id, subtipo)
--    para evitar duplicados cuando la misma identidad tuvo dos perfiles vinculados
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_riviera_oficial_jugador_public_profile(p_jugador_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jugador record;
  v_puntos integer;
  v_pos integer;
  v_historial jsonb;
BEGIN
  IF p_jugador_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT public.is_jugador_visible_sitio_oficial(p_jugador_id) THEN
    RETURN NULL;
  END IF;

  SELECT rj.*
  INTO v_jugador
  FROM public.riviera_jugadores rj
  WHERE rj.id = p_jugador_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_puntos := public.riviera_official_display_puntos_for_jugador(p_jugador_id);
  v_pos := public.riviera_official_ranking_posicion_for_jugador(
    p_jugador_id,
    v_jugador.organizador_id,
    v_jugador.categoria,
    COALESCE(v_jugador.genero, 'M')
  );

  SELECT COALESCE(
    (
      SELECT jsonb_agg(dedup.entry ORDER BY dedup.sort_at DESC)
      FROM (
        SELECT DISTINCT ON (
          raw_row.event_type,
          raw_row.event_id,
          COALESCE(raw_row.subtipo, '')
        )
          raw_row.entry,
          raw_row.sort_at
        FROM (
          SELECT
            row.event_type AS event_type,
            row.event_id::text AS event_id,
            COALESCE(
              NULLIF(jp.metadata->>'subtipo', ''),
              NULLIF(row.metadata->>'subtipo', ''),
              ''
            ) AS subtipo,
            1 AS source_rank,
            CASE
              WHEN jsonb_typeof(COALESCE(jp.metadata->'partidos_detalle', row.metadata->'partidos_detalle')) = 'array'
               AND jsonb_array_length(COALESCE(jp.metadata->'partidos_detalle', row.metadata->'partidos_detalle')) > 0
              THEN 1 ELSE 0
            END AS has_detail,
            jsonb_build_object(
              'participacion_id', row.participacion_id,
              'event_type', row.event_type,
              'event_id', row.event_id,
              'event_name', row.event_name,
              'points', row.points,
              'source_club_name', public.riviera_public_club_label(
                ARRAY[
                  row.source_club_name,
                  jp.metadata->>'club_name',
                  jp.metadata->>'source_club_name'
                ],
                COALESCE(
                  row.source_organizador_id::text,
                  jp.metadata->>'organizador_id'
                )
              ),
              'activity_at', row.activity_at,
              'metadata', CASE
                WHEN jp.metadata IS NULL THEN row.metadata
                ELSE (
                  COALESCE(jp.metadata, '{}'::jsonb)
                  || COALESCE(row.metadata, '{}'::jsonb)
                ) || CASE
                  WHEN jsonb_typeof(jp.metadata->'partidos_detalle') = 'array'
                   AND jsonb_array_length(jp.metadata->'partidos_detalle') > 0
                   AND (
                     jsonb_typeof(COALESCE(row.metadata->'partidos_detalle', 'null'::jsonb))
                       IS DISTINCT FROM 'array'
                     OR jsonb_array_length(
                       COALESCE(row.metadata->'partidos_detalle', '[]'::jsonb)
                     ) = 0
                   )
                  THEN jsonb_build_object(
                    'partidos_detalle',
                    jp.metadata->'partidos_detalle'
                  )
                  ELSE '{}'::jsonb
                END
              END
            ) AS entry,
            row.activity_at AS sort_at
          FROM public.list_riviera_official_player_activity(p_jugador_id, 5000) row
          LEFT JOIN public.jugador_participaciones jp
            ON jp.id = row.participacion_id

          UNION ALL

          SELECT
            jp.tipo_evento::text AS event_type,
            jp.evento_id::text AS event_id,
            COALESCE(NULLIF(jp.metadata->>'subtipo', ''), '') AS subtipo,
            2 AS source_rank,
            CASE
              WHEN jsonb_typeof(jp.metadata->'partidos_detalle') = 'array'
               AND jsonb_array_length(jp.metadata->'partidos_detalle') > 0
              THEN 1 ELSE 0
            END AS has_detail,
            jsonb_build_object(
              'participacion_id', jp.id,
              'event_type', jp.tipo_evento::text,
              'event_id', jp.evento_id,
              'event_name', jp.evento_nombre,
              'points', jp.puntos_obtenidos,
              'source_club_name', public.riviera_public_club_label(
                ARRAY[
                  jp.metadata->>'club_name',
                  jp.metadata->>'source_club_name'
                ],
                COALESCE(
                  jp.metadata->>'organizador_id',
                  (
                    SELECT rj.organizador_id::text
                    FROM public.riviera_jugadores rj
                    WHERE rj.id = jp.jugador_id
                  )
                )
              ),
              'activity_at', COALESCE(jp.fecha::timestamptz, jp.created_at),
              'metadata', jp.metadata
            ) AS entry,
            COALESCE(jp.fecha::timestamptz, jp.created_at) AS sort_at
          FROM public.list_riviera_official_legacy_participaciones(p_jugador_id, 5000) jp
        ) raw_row
        ORDER BY
          raw_row.event_type,
          raw_row.event_id,
          COALESCE(raw_row.subtipo, ''),
          raw_row.source_rank ASC,
          raw_row.has_detail DESC,
          raw_row.sort_at DESC
      ) dedup
    ),
    '[]'::jsonb
  )
  INTO v_historial;

  RETURN jsonb_build_object(
    'jugador_id', p_jugador_id,
    'organizador_id', v_jugador.organizador_id,
    'puntos_totales', v_puntos,
    'ranking_posicion', v_pos,
    'historial', v_historial
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Sincronización idempotente de historial de carrera para Liga Flex
--    (puntos_obtenidos = 0; nunca toca ledger, saldos, rating ni ranking)
-- ---------------------------------------------------------------------------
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
      'puntos_evento', 0,
      'puntos_aplicados', true,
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
        puntos_obtenidos = 0,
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
        0,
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

GRANT EXECUTE ON FUNCTION public.sync_flex_jornada_career_participaciones(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sync_flex_jornada_career_participaciones(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Conectar cierre y corrección de Flex League al sync automático de historial
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.flex_escribir_posiciones(p_jornada_id uuid, p_rows jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row jsonb;
  v_liga uuid;
BEGIN
  SELECT liga_id INTO v_liga FROM public.liga_jornadas WHERE id = p_jornada_id;
  DELETE FROM public.liga_flex_posiciones WHERE jornada_id = p_jornada_id;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    INSERT INTO public.liga_flex_posiciones (
      jornada_id, jugador_id, posicion, puntos, partidos,
      games_favor, games_contra, promedio_gf, promedio_dif
    ) VALUES (
      p_jornada_id,
      (v_row->>'jugador_id')::uuid,
      (v_row->>'posicion')::int,
      (v_row->>'puntos')::int,
      (v_row->>'partidos')::int,
      (v_row->>'games_favor')::int,
      (v_row->>'games_contra')::int,
      (v_row->>'promedio_gf')::numeric,
      (v_row->>'promedio_dif')::numeric
    );
  END LOOP;
  UPDATE public.liga_jornadas
     SET estado = 'completed', puntos_aplicados = true
   WHERE id = p_jornada_id;
  UPDATE public.ligas
     SET estado = 'in_progress'
   WHERE id = v_liga AND estado = 'upcoming';
  PERFORM public.flex_recalcular_puntos_inscripcion(v_liga);
  PERFORM public.sync_flex_jornada_career_participaciones(p_jornada_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.flex_reiniciar_jornada(p_jornada_id uuid, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_liga uuid;
  v_estado text;
  v_liga_estado text;
  v_partidos int;
  v_con_resultado int;
  v_posiciones int;
  v_copia jsonb;
BEGIN
  SELECT j.liga_id, j.estado, l.estado
    INTO v_liga, v_estado, v_liga_estado
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id
  FOR UPDATE OF j;

  IF v_liga IS NULL OR NOT public.flex_league_can_write(v_liga) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin permiso para reiniciar esta jornada.');
  END IF;
  IF v_liga_estado = 'completed' OR EXISTS (
    SELECT 1 FROM public.liga_flex_honores h
    WHERE h.liga_id = v_liga AND h.jornada_final_id = p_jornada_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'La temporada ya tiene campeón. Reábrela antes de reiniciar esta jornada.'
    );
  END IF;
  IF length(btrim(COALESCE(p_motivo, ''))) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Falta el motivo del reinicio.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('flex-jornada'), hashtext(p_jornada_id::text));

  SELECT COUNT(*), COUNT(*) FILTER (
    WHERE score_pareja1 IS NOT NULL OR score_pareja2 IS NOT NULL
  )
  INTO v_partidos, v_con_resultado
  FROM public.liga_partidos
  WHERE jornada_id = p_jornada_id;

  SELECT COUNT(*) INTO v_posiciones
  FROM public.liga_flex_posiciones
  WHERE jornada_id = p_jornada_id;

  SELECT jsonb_build_object(
    'estado', v_estado,
    'partidos', v_partidos,
    'con_resultado', v_con_resultado,
    'posiciones', v_posiciones,
    'rondas', (
      SELECT COALESCE(jsonb_agg(DISTINCT ronda), '[]'::jsonb)
      FROM public.liga_partidos WHERE jornada_id = p_jornada_id
    ),
    'marcadores', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'ronda', p.ronda,
        'cancha', p.cancha,
        'score_a', p.score_pareja1,
        'score_b', p.score_pareja2,
        'a1', pa.jugador1_id,
        'a2', pa.jugador2_id,
        'b1', pb.jugador1_id,
        'b2', pb.jugador2_id
      ))
      FROM public.liga_partidos p
      JOIN public.liga_jornada_parejas pa ON pa.id = p.pareja1_id
      JOIN public.liga_jornada_parejas pb ON pb.id = p.pareja2_id
      WHERE p.jornada_id = p_jornada_id
    ), '[]'::jsonb),
    'puntos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'jugador_id', jugador_id,
        'posicion', posicion,
        'puntos', puntos
      ))
      FROM public.liga_flex_posiciones
      WHERE jornada_id = p_jornada_id
    ), '[]'::jsonb)
  ) INTO v_copia;

  DELETE FROM public.jugador_participaciones
  WHERE tipo_evento = 'liga'
    AND evento_id = p_jornada_id
    AND metadata->>'modalidad' = 'flex_league';

  DELETE FROM public.liga_flex_posiciones WHERE jornada_id = p_jornada_id;
  DELETE FROM public.liga_partidos WHERE jornada_id = p_jornada_id;
  DELETE FROM public.liga_jornada_parejas WHERE jornada_id = p_jornada_id;
  DELETE FROM public.liga_flex_auditoria
  WHERE jornada_id = p_jornada_id
    AND accion = 'confirmar_ronda';

  UPDATE public.liga_jornadas
     SET estado = 'upcoming'
   WHERE id = p_jornada_id;

  UPDATE public.liga_jornada_flex
     SET programacion_estado = 'vacia',
         seed = NULL,
         calidad = NULL,
         advertencia = NULL,
         updated_at = now()
   WHERE jornada_id = p_jornada_id;

  INSERT INTO public.liga_flex_auditoria (liga_id, jornada_id, actor_id, accion, detalle)
  VALUES (
    v_liga, p_jornada_id, auth.uid(), 'reiniciar_jornada',
    jsonb_build_object('motivo', left(btrim(p_motivo), 240), 'anterior', v_copia)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'partidos', v_partidos,
    'con_resultado', v_con_resultado,
    'posiciones', v_posiciones
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Recuperación histórica idempotente para TODOS los formatos activos
--    (solo historial de carrera con puntos_obtenidos = 0; cero cambios en ledger/saldos)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.backfill_public_career_history_all_formats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_j record;
  v_res jsonb;
  v_flex_inserted integer := 0;
  v_flex_updated integer := 0;
  v_liga_inserted integer := 0;
  v_tourn_inserted integer := 0;
  v_te_inserted integer := 0;
  v_duelo_inserted integer := 0;
  v_rec record;
BEGIN
  -- A. Liga Flex (todas las jornadas completadas)
  FOR v_j IN
    SELECT j.id
    FROM public.liga_jornadas j
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE l.modalidad = 'flex_league'
      AND j.estado = 'completed'
    ORDER BY j.fecha ASC NULLS LAST, j.numero ASC
  LOOP
    v_res := public.sync_flex_jornada_career_participaciones(v_j.id);
    v_flex_inserted := v_flex_inserted + COALESCE((v_res->>'inserted')::int, 0);
    v_flex_updated := v_flex_updated + COALESCE((v_res->>'updated')::int, 0);
  END LOOP;

  -- B. Ligas individuales y parejas fijas: participaciones faltantes de jornadas completadas
  FOR v_rec IN
    WITH liga_played AS (
      SELECT DISTINCT
        l.id AS liga_id,
        l.nombre AS liga_nombre,
        l.modalidad::text AS modalidad,
        l.organizador_id,
        j.id AS evento_id,
        j.numero AS jornada_numero,
        COALESCE(j.fecha, MAX(lp.created_at)::date, CURRENT_DATE) AS fecha,
        lj.id AS liga_jugador_id,
        lj.nombre AS jugador_nombre,
        COUNT(DISTINCT lp.id)::int AS pj,
        COUNT(DISTINCT lp.id) FILTER (
          WHERE (lj.id IN (p1.jugador1_id, p1.jugador2_id) AND lp.score_pareja1 > lp.score_pareja2)
             OR (lj.id IN (p2.jugador1_id, p2.jugador2_id) AND lp.score_pareja2 > lp.score_pareja1)
        )::int AS pg,
        COUNT(DISTINCT lp.id) FILTER (
          WHERE (lj.id IN (p1.jugador1_id, p1.jugador2_id) AND lp.score_pareja1 < lp.score_pareja2)
             OR (lj.id IN (p2.jugador1_id, p2.jugador2_id) AND lp.score_pareja2 < lp.score_pareja1)
        )::int AS pp,
        COUNT(DISTINCT lp.id) FILTER (
          WHERE lp.score_pareja1 = lp.score_pareja2
        )::int AS pe,
        COALESCE(SUM(CASE WHEN lj.id IN (p1.jugador1_id, p1.jugador2_id) THEN lp.score_pareja1 ELSE lp.score_pareja2 END), 0)::int AS gf,
        COALESCE(SUM(CASE WHEN lj.id IN (p1.jugador1_id, p1.jugador2_id) THEN lp.score_pareja2 ELSE lp.score_pareja1 END), 0)::int AS gc
      FROM public.liga_jornadas j
      JOIN public.ligas l ON l.id = j.liga_id
      JOIN public.liga_partidos lp ON lp.jornada_id = j.id
      JOIN public.liga_jornada_parejas p1 ON p1.id = lp.pareja1_id
      JOIN public.liga_jornada_parejas p2 ON p2.id = lp.pareja2_id
      JOIN public.liga_jugadores lj ON lj.id IN (p1.jugador1_id, p1.jugador2_id, p2.jugador1_id, p2.jugador2_id)
      WHERE j.estado = 'completed'
        AND l.modalidad::text <> 'flex_league'
        AND (lp.estado = 'completed' OR (lp.score_pareja1 IS NOT NULL AND lp.score_pareja2 IS NOT NULL))
      GROUP BY l.id, l.nombre, l.modalidad, l.organizador_id, j.id, j.numero, j.fecha, lj.id, lj.nombre
    )
    SELECT p.*, rj.id AS rj_id
    FROM liga_played p
    JOIN LATERAL (
      SELECT r.id
      FROM public.riviera_jugadores r
      WHERE r.organizador_id = p.organizador_id
        AND lower(btrim(r.nombre)) = lower(btrim(p.jugador_nombre))
        AND r.estado = 'activo'
      ORDER BY r.created_at ASC
      LIMIT 1
    ) rj ON true
    WHERE NOT public.is_jugador_participacion_excluded(rj.id, 'liga', p.evento_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.jugador_participaciones jp
        WHERE jp.tipo_evento = 'liga'
          AND jp.evento_id = p.evento_id
          AND jp.jugador_id IN (
            SELECT g.jugador_id
            FROM public.get_public_career_jugador_ids(rj.id) AS g(jugador_id)
          )
      )
  LOOP
    PERFORM public.ensure_official_profile_link_for_participacion(v_rec.rj_id, v_rec.organizador_id);
    INSERT INTO public.jugador_participaciones (
      jugador_id, tipo_evento, evento_id, evento_nombre, fecha,
      resultado, sets_favor, sets_contra, puntos_obtenidos, metadata
    )
    VALUES (
      v_rec.rj_id,
      'liga'::public.jugador_tipo_evento,
      v_rec.evento_id,
      'Liga ' || btrim(v_rec.liga_nombre) || ' - Jornada ' || v_rec.jornada_numero::text,
      v_rec.fecha,
      'participación'::public.jugador_resultado,
      v_rec.gf,
      v_rec.gc,
      0,
      jsonb_build_object(
        'subtipo', 'liga_jornada',
        'modalidad', v_rec.modalidad,
        'modalidad_label', 'Liga',
        'liga_id', v_rec.liga_id,
        'liga_nombre', v_rec.liga_nombre,
        'jornada_numero', v_rec.jornada_numero,
        'fecha', v_rec.fecha::text,
        'organizador_id', v_rec.organizador_id::text,
        'club_name', public.riviera_public_club_label(ARRAY[]::text[], v_rec.organizador_id::text),
        'partidos_jugados', v_rec.pj,
        'partidos_ganados', v_rec.pg,
        'partidos_perdidos', v_rec.pp,
        'partidos_empatados', v_rec.pe,
        'puntos_evento', 0,
        'history_backfill', true
      )
    )
    ON CONFLICT DO NOTHING;
    v_liga_inserted := v_liga_inserted + 1;
  END LOOP;

  -- C. Retas / Americanos / Equipos (tournaments finalizados con partidos jugados)
  FOR v_rec IN
    WITH t_played AS (
      SELECT
        t.id AS evento_id,
        t.name AS evento_nombre,
        t.format,
        t.user_id AS organizador_id,
        COALESCE(t.programado_en::date, MAX(m.created_at)::date, t.created_at::date) AS fecha,
        pl.id AS legacy_player_id,
        pl.name AS player_name,
        COUNT(DISTINCT m.id)::int AS pj,
        COUNT(DISTINCT m.id) FILTER (
          WHERE (pl.id IN (pr1.player1_id, pr1.player2_id) AND m.pair1_score > m.pair2_score)
             OR (pl.id IN (pr2.player1_id, pr2.player2_id) AND m.pair2_score > m.pair1_score)
        )::int AS pg,
        COUNT(DISTINCT m.id) FILTER (
          WHERE (pl.id IN (pr1.player1_id, pr1.player2_id) AND m.pair1_score < m.pair2_score)
             OR (pl.id IN (pr2.player1_id, pr2.player2_id) AND m.pair2_score < m.pair1_score)
        )::int AS pp,
        COUNT(DISTINCT m.id) FILTER (WHERE m.pair1_score = m.pair2_score)::int AS pe,
        COALESCE(SUM(CASE WHEN pl.id IN (pr1.player1_id, pr1.player2_id) THEN m.pair1_score ELSE m.pair2_score END), 0)::int AS gf,
        COALESCE(SUM(CASE WHEN pl.id IN (pr1.player1_id, pr1.player2_id) THEN m.pair2_score ELSE m.pair1_score END), 0)::int AS gc
      FROM public.tournaments t
      JOIN public.matches m ON m.tournament_id = t.id
      JOIN public.pairs pr1 ON pr1.id = m.pair1_id
      JOIN public.pairs pr2 ON pr2.id = m.pair2_id
      JOIN public.players pl ON pl.id IN (pr1.player1_id, pr1.player2_id, pr2.player1_id, pr2.player2_id)
      WHERE t.is_finished = true
        AND (m.status = 'completed' OR (m.pair1_score IS NOT NULL AND m.pair2_score IS NOT NULL))
      GROUP BY t.id, t.name, t.format, t.user_id, t.programado_en, t.created_at, pl.id, pl.name
    )
    SELECT p.*, rj.id AS rj_id
    FROM t_played p
    JOIN LATERAL (
      SELECT r.id
      FROM public.riviera_jugadores r
      WHERE r.organizador_id = p.organizador_id
        AND lower(btrim(r.nombre)) = lower(btrim(p.player_name))
        AND r.estado = 'activo'
      ORDER BY r.created_at ASC
      LIMIT 1
    ) rj ON true
    WHERE NOT public.is_jugador_participacion_excluded(rj.id, CASE WHEN p.format = 'americano_dinamico' THEN 'americano' ELSE 'reta' END, p.evento_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.jugador_participaciones jp
        WHERE jp.tipo_evento IN ('reta', 'americano')
          AND jp.evento_id = p.evento_id
          AND jp.jugador_id IN (
            SELECT g.jugador_id
            FROM public.get_public_career_jugador_ids(rj.id) AS g(jugador_id)
          )
      )
  LOOP
    PERFORM public.ensure_official_profile_link_for_participacion(v_rec.rj_id, v_rec.organizador_id);
    INSERT INTO public.jugador_participaciones (
      jugador_id, tipo_evento, evento_id, evento_nombre, fecha,
      resultado, sets_favor, sets_contra, puntos_obtenidos, metadata
    )
    VALUES (
      v_rec.rj_id,
      CASE WHEN v_rec.format = 'americano_dinamico' THEN 'americano'::public.jugador_tipo_evento ELSE 'reta'::public.jugador_tipo_evento END,
      v_rec.evento_id,
      v_rec.evento_nombre,
      v_rec.fecha,
      'participación'::public.jugador_resultado,
      v_rec.gf,
      v_rec.gc,
      0,
      jsonb_build_object(
        'organizador_id', v_rec.organizador_id::text,
        'club_name', public.riviera_public_club_label(ARRAY[]::text[], v_rec.organizador_id::text),
        'fecha', v_rec.fecha::text,
        'partidos_jugados', v_rec.pj,
        'partidos_ganados', v_rec.pg,
        'partidos_perdidos', v_rec.pp,
        'partidos_empatados', v_rec.pe,
        'puntos_evento', 0,
        'history_backfill', true
      )
    )
    ON CONFLICT DO NOTHING;
    v_tourn_inserted := v_tourn_inserted + 1;
  END LOOP;

  -- D. Torneo Express (finalizados con partidos jugados)
  FOR v_rec IN
    WITH te_played AS (
      SELECT DISTINCT
        te.id AS evento_id,
        te.nombre AS evento_nombre,
        te.organizador_id,
        COALESCE(te.fase_grupos_finalizada_at::date, te.created_at::date) AS fecha,
        pl.name AS player_name
      FROM public.torneo_express te
      JOIN (
        SELECT g.torneo_id, p.pareja_local_id AS pid
        FROM public.torneo_express_partidos p
        JOIN public.torneo_express_grupos g ON g.id = p.grupo_id
        WHERE p.estado = 'jugado'
        UNION
        SELECT g.torneo_id, p.pareja_visitante_id
        FROM public.torneo_express_partidos p
        JOIN public.torneo_express_grupos g ON g.id = p.grupo_id
        WHERE p.estado = 'jugado'
        UNION
        SELECT ep.torneo_id, ep.pareja_local_id
        FROM public.torneo_express_eliminatoria_partidos ep
        WHERE ep.estado = 'jugado' AND NOT COALESCE(ep.es_bye, false)
        UNION
        SELECT ep.torneo_id, ep.pareja_visitante_id
        FROM public.torneo_express_eliminatoria_partidos ep
        WHERE ep.estado = 'jugado' AND NOT COALESCE(ep.es_bye, false)
      ) m ON m.torneo_id = te.id
      JOIN public.pairs pr ON pr.id = m.pid
      JOIN public.players pl ON pl.id IN (pr.player1_id, pr.player2_id)
      WHERE te.estado = 'finalizado'
    )
    SELECT p.*, rj.id AS rj_id
    FROM te_played p
    JOIN LATERAL (
      SELECT r.id
      FROM public.riviera_jugadores r
      WHERE r.organizador_id = p.organizador_id
        AND lower(btrim(r.nombre)) = lower(btrim(p.player_name))
        AND r.estado = 'activo'
      ORDER BY r.created_at ASC
      LIMIT 1
    ) rj ON true
    WHERE NOT public.is_jugador_participacion_excluded(rj.id, 'torneo_express', p.evento_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.jugador_participaciones jp
        WHERE jp.tipo_evento = 'torneo_express'
          AND jp.evento_id = p.evento_id
          AND jp.jugador_id IN (
            SELECT g.jugador_id
            FROM public.get_public_career_jugador_ids(rj.id) AS g(jugador_id)
          )
      )
  LOOP
    PERFORM public.ensure_official_profile_link_for_participacion(v_rec.rj_id, v_rec.organizador_id);
    INSERT INTO public.jugador_participaciones (
      jugador_id, tipo_evento, evento_id, evento_nombre, fecha,
      resultado, sets_favor, sets_contra, puntos_obtenidos, metadata
    )
    VALUES (
      v_rec.rj_id,
      'torneo_express'::public.jugador_tipo_evento,
      v_rec.evento_id,
      v_rec.evento_nombre,
      v_rec.fecha,
      'participación'::public.jugador_resultado,
      0,
      0,
      0,
      jsonb_build_object(
        'organizador_id', v_rec.organizador_id::text,
        'club_name', public.riviera_public_club_label(ARRAY[]::text[], v_rec.organizador_id::text),
        'fecha', v_rec.fecha::text,
        'puntos_evento', 0,
        'history_backfill', true
      )
    )
    ON CONFLICT DO NOTHING;
    v_te_inserted := v_te_inserted + 1;
  END LOOP;

  -- E. Duelos 2v2 finalizados
  FOR v_rec IN
    SELECT
      d.id AS evento_id,
      d.nombre AS evento_nombre,
      d.organizador_id,
      COALESCE(d.finalizado_at::date, d.created_at::date) AS fecha,
      d.ganador,
      d.sets_pareja_a,
      d.sets_pareja_b,
      x.slot,
      x.jid AS rj_id
    FROM public.duelos_2v2 d
    CROSS JOIN LATERAL (
      VALUES
        ('A', d.pareja_a_j1_id),
        ('A', d.pareja_a_j2_id),
        ('B', d.pareja_b_j1_id),
        ('B', d.pareja_b_j2_id)
    ) AS x(slot, jid)
    JOIN public.riviera_jugadores rj ON rj.id = x.jid AND rj.estado = 'activo'
    WHERE d.estado = 'finalizado'
      AND x.jid IS NOT NULL
      AND NOT public.is_jugador_participacion_excluded(x.jid, 'duelo_2v2', d.id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.jugador_participaciones jp
        WHERE jp.tipo_evento = 'duelo_2v2'
          AND jp.evento_id = d.id
          AND jp.jugador_id IN (
            SELECT g.jugador_id
            FROM public.get_public_career_jugador_ids(x.jid) AS g(jugador_id)
          )
      )
  LOOP
    PERFORM public.ensure_official_profile_link_for_participacion(v_rec.rj_id, v_rec.organizador_id);
    INSERT INTO public.jugador_participaciones (
      jugador_id, tipo_evento, evento_id, evento_nombre, fecha,
      resultado, sets_favor, sets_contra, puntos_obtenidos, metadata
    )
    VALUES (
      v_rec.rj_id,
      'duelo_2v2'::public.jugador_tipo_evento,
      v_rec.evento_id,
      v_rec.evento_nombre,
      v_rec.fecha,
      CASE
        WHEN (v_rec.slot = 'A' AND v_rec.ganador = 'pareja_a')
          OR (v_rec.slot = 'B' AND v_rec.ganador = 'pareja_b')
          THEN 'victoria'::public.jugador_resultado
        WHEN v_rec.ganador IS NOT NULL AND v_rec.ganador <> ''
          THEN 'derrota'::public.jugador_resultado
        ELSE 'participación'::public.jugador_resultado
      END,
      CASE WHEN v_rec.slot = 'A' THEN COALESCE(v_rec.sets_pareja_a, 0) ELSE COALESCE(v_rec.sets_pareja_b, 0) END,
      CASE WHEN v_rec.slot = 'A' THEN COALESCE(v_rec.sets_pareja_b, 0) ELSE COALESCE(v_rec.sets_pareja_a, 0) END,
      0,
      jsonb_build_object(
        'subtipo', 'duelo_2v2_cierre',
        'organizador_id', v_rec.organizador_id::text,
        'club_name', public.riviera_public_club_label(ARRAY[]::text[], v_rec.organizador_id::text),
        'fecha', v_rec.fecha::text,
        'puntos_evento', 0,
        'history_backfill', true
      )
    )
    ON CONFLICT DO NOTHING;
    v_duelo_inserted := v_duelo_inserted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'flex_inserted', v_flex_inserted,
    'flex_updated', v_flex_updated,
    'liga_inserted', v_liga_inserted,
    'tournaments_inserted', v_tourn_inserted,
    'torneo_express_inserted', v_te_inserted,
    'duelo_2v2_inserted', v_duelo_inserted
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.backfill_public_career_history_all_formats() TO service_role;

-- Ejecutar la recuperación histórica idempotente al aplicar la migración
SELECT public.backfill_public_career_history_all_formats();
