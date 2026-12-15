-- 0179_duelo_2v2_career_participaciones_and_backfill.sql
-- Backfill idempotente para todos los Duelos 2 vs 2 (duelos_2v2) finalizados:
--   1. Acredita participaciones en public.jugador_participaciones (50 pts ganador / 20 pts perdedor)
--      con metadata completa (rival, sets_favor_duelo, sets_contra_duelo, club_name, partidos_detalle).
--   2. Acredita puntos en el ledger oficial ROMC vía public.try_write_riviera_official_ledger().
--   3. Sincroniza rating faltante vía public._aplicar_rating_partido_core() sin duplicar movimientos.
--   4. Actualiza public.jugador_stats para todos los jugadores tocados.

CREATE OR REPLACE FUNCTION public._resolve_duelo_slot_jugador_id(
  p_organizador_id uuid,
  p_jugador_id uuid,
  p_nombre text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_norm text;
BEGIN
  IF p_jugador_id IS NOT NULL THEN
    SELECT rj.id
      INTO v_id
    FROM public.riviera_jugadores rj
    WHERE rj.id = p_jugador_id
      AND rj.estado = 'activo'
    LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN v_id;
    END IF;
  END IF;

  v_norm := lower(btrim(COALESCE(p_nombre, '')));
  IF v_norm <> '' AND p_organizador_id IS NOT NULL THEN
    SELECT rj.id
      INTO v_id
    FROM public.riviera_jugadores rj
    WHERE rj.organizador_id = p_organizador_id
      AND rj.estado = 'activo'
      AND lower(btrim(rj.nombre)) = v_norm
    ORDER BY rj.created_at ASC
    LIMIT 1;
  END IF;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public._resolve_duelo_canonical_rating_id(
  p_organizador_id uuid,
  p_local_jugador_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source_id uuid;
BEGIN
  IF p_local_jugador_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT opa.jugador_id
    INTO v_source_id
  FROM public.organizer_player_access opa
  WHERE opa.is_active = true
    AND opa.grantee_organizer_id = p_organizador_id
    AND (opa.local_jugador_id = p_local_jugador_id OR opa.jugador_id = p_local_jugador_id)
  ORDER BY opa.updated_at DESC NULLS LAST
  LIMIT 1;

  RETURN COALESCE(v_source_id, p_local_jugador_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.backfill_duelo_2v2_career_and_rating()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_duelo record;
  v_a1 uuid;
  v_a2 uuid;
  v_b1 uuid;
  v_b2 uuid;
  v_r1 uuid;
  v_r2 uuid;
  v_r3 uuid;
  v_r4 uuid;
  v_club_name text;
  v_event_ts timestamptz;
  v_fecha date;
  v_sets_a integer;
  v_sets_b integer;
  v_games_a integer;
  v_games_b integer;
  v_set_elem jsonb;
  v_slot_idx integer;
  v_slot_id uuid;
  v_es_pareja_a boolean;
  v_es_ganador boolean;
  v_pareja_con text;
  v_rival text;
  v_sets_favor integer;
  v_sets_contra integer;
  v_games_favor integer;
  v_games_contra integer;
  v_puntos integer;
  v_resultado public.jugador_resultado;
  v_partidos_detalle jsonb;
  v_metadata jsonb;
  v_jp_id uuid;
  v_duelos_procesados integer := 0;
  v_jp_upserted integer := 0;
  v_ratings_applied integer := 0;
  v_touched_ids uuid[] := ARRAY[]::uuid[];
  v_tid uuid;
BEGIN
  FOR v_duelo IN
    SELECT d.*
    FROM public.duelos_2v2 d
    WHERE d.estado = 'finalizado'
      AND d.ganador IN ('a', 'b')
    ORDER BY COALESCE(d.finalizado_at, d.programado_en, d.updated_at, d.created_at) ASC, d.id ASC
  LOOP
    v_duelos_procesados := v_duelos_procesados + 1;
    v_event_ts := COALESCE(v_duelo.finalizado_at, v_duelo.programado_en, v_duelo.updated_at, v_duelo.created_at, now());
    v_fecha := (v_event_ts AT TIME ZONE 'America/Mexico_City')::date;

    SELECT COALESCE(NULLIF(btrim(u.name), ''), NULLIF(btrim(u.email), ''), NULLIF(btrim(v_duelo.lugar), ''), 'Club')
      INTO v_club_name
    FROM public.users u
    WHERE u.id = v_duelo.organizador_id;
    v_club_name := COALESCE(v_club_name, NULLIF(btrim(v_duelo.lugar), ''), 'Club');

    v_sets_a := COALESCE(v_duelo.sets_pareja_a, 0);
    v_sets_b := COALESCE(v_duelo.sets_pareja_b, 0);
    v_games_a := 0;
    v_games_b := 0;

    IF jsonb_typeof(v_duelo.detalle_sets) = 'array' AND jsonb_array_length(v_duelo.detalle_sets) > 0 THEN
      FOR v_set_elem IN SELECT value FROM jsonb_array_elements(v_duelo.detalle_sets)
      LOOP
        v_games_a := v_games_a + COALESCE((v_set_elem->>'a')::integer, 0);
        v_games_b := v_games_b + COALESCE((v_set_elem->>'b')::integer, 0);
      END LOOP;
    ELSE
      v_games_a := v_sets_a;
      v_games_b := v_sets_b;
    END IF;

    v_a1 := public._resolve_duelo_slot_jugador_id(v_duelo.organizador_id, v_duelo.pareja_a_j1_id, v_duelo.pareja_a_j1_nombre);
    v_a2 := public._resolve_duelo_slot_jugador_id(v_duelo.organizador_id, v_duelo.pareja_a_j2_id, v_duelo.pareja_a_j2_nombre);
    v_b1 := public._resolve_duelo_slot_jugador_id(v_duelo.organizador_id, v_duelo.pareja_b_j1_id, v_duelo.pareja_b_j1_nombre);
    v_b2 := public._resolve_duelo_slot_jugador_id(v_duelo.organizador_id, v_duelo.pareja_b_j2_id, v_duelo.pareja_b_j2_nombre);

    FOR v_slot_idx IN 1..4
    LOOP
      IF v_slot_idx = 1 THEN
        v_slot_id := v_a1;
        v_es_pareja_a := true;
        v_pareja_con := v_duelo.pareja_a_j2_nombre;
      ELSIF v_slot_idx = 2 THEN
        v_slot_id := v_a2;
        v_es_pareja_a := true;
        v_pareja_con := v_duelo.pareja_a_j1_nombre;
      ELSIF v_slot_idx = 3 THEN
        v_slot_id := v_b1;
        v_es_pareja_a := false;
        v_pareja_con := v_duelo.pareja_b_j2_nombre;
      ELSE
        v_slot_id := v_b2;
        v_es_pareja_a := false;
        v_pareja_con := v_duelo.pareja_b_j1_nombre;
      END IF;

      CONTINUE WHEN v_slot_id IS NULL;

      v_es_ganador := (v_es_pareja_a AND v_duelo.ganador = 'a')
                   OR (NOT v_es_pareja_a AND v_duelo.ganador = 'b');
      v_sets_favor := CASE WHEN v_es_pareja_a THEN v_sets_a ELSE v_sets_b END;
      v_sets_contra := CASE WHEN v_es_pareja_a THEN v_sets_b ELSE v_sets_a END;
      v_games_favor := CASE WHEN v_es_pareja_a THEN v_games_a ELSE v_games_b END;
      v_games_contra := CASE WHEN v_es_pareja_a THEN v_games_b ELSE v_games_a END;
      v_puntos := CASE WHEN v_es_ganador THEN 50 ELSE 20 END;
      v_resultado := CASE WHEN v_es_ganador THEN 'victoria'::public.jugador_resultado ELSE 'derrota'::public.jugador_resultado END;
      v_rival := CASE
        WHEN v_es_pareja_a THEN btrim(COALESCE(v_duelo.pareja_b_j1_nombre, '')) || ' / ' || btrim(COALESCE(v_duelo.pareja_b_j2_nombre, ''))
        ELSE btrim(COALESCE(v_duelo.pareja_a_j1_nombre, '')) || ' / ' || btrim(COALESCE(v_duelo.pareja_a_j2_nombre, ''))
      END;

      v_partidos_detalle := jsonb_build_array(
        jsonb_build_object(
          'id', v_duelo.id,
          'ronda', 1,
          'fase', 'Duelo',
          'rival', v_rival,
          'games_favor', v_games_favor,
          'games_contra', v_games_contra,
          'resultado', CASE WHEN v_es_ganador THEN 'win' ELSE 'loss' END,
          'fecha', to_char(v_event_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
      );

      v_metadata := jsonb_build_object(
        'subtipo', 'duelo_2v2_cierre',
        'modalidad', 'duelo_2v2',
        'modalidad_label', 'Duelo 2 vs 2',
        'organizador_id', v_duelo.organizador_id,
        'club_name', v_club_name,
        'rival', v_rival,
        'sets_favor_duelo', v_sets_favor,
        'sets_contra_duelo', v_sets_contra,
        'evento_en', to_char(v_event_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'fecha', to_char(v_fecha, 'YYYY-MM-DD'),
        'posicion', CASE WHEN v_es_ganador THEN 1 ELSE 2 END,
        'posicion_final', CASE WHEN v_es_ganador THEN 1 ELSE 2 END,
        'total_participantes', 4,
        'lugar', CASE WHEN v_es_ganador THEN 'Campeón' ELSE '2do lugar' END,
        'placement', CASE WHEN v_es_ganador THEN 'campeon' ELSE 'subcampeon' END,
        'campeon_torneo', v_es_ganador,
        'puntos_aplicados', true,
        'puntos_evento', v_puntos,
        'puntos_desglose', CASE
          WHEN v_es_ganador THEN jsonb_build_object('duelo_2v2_ganador', 50)
          ELSE jsonb_build_object('duelo_2v2_perdedor', 20)
        END,
        'ranking_puntos_esquema', 'riviera_open_v1',
        'partidos_ganados', CASE WHEN v_es_ganador THEN 1 ELSE 0 END,
        'partidos_perdidos', CASE WHEN v_es_ganador THEN 0 ELSE 1 END,
        'partidos_empatados', 0,
        'partidos_jugados', 1,
        'partidos_detalle', v_partidos_detalle
      );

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
      ) VALUES (
        v_slot_id,
        'duelo_2v2'::public.jugador_tipo_evento,
        v_duelo.id,
        COALESCE(NULLIF(btrim(v_duelo.nombre), ''), 'Duelo 2 vs 2'),
        v_fecha,
        NULLIF(btrim(v_pareja_con), ''),
        v_resultado,
        v_games_favor,
        v_games_contra,
        v_puntos,
        v_metadata
      )
      ON CONFLICT (jugador_id, tipo_evento, evento_id, resultado)
      DO UPDATE SET
        evento_nombre = EXCLUDED.evento_nombre,
        fecha = EXCLUDED.fecha,
        pareja_con = COALESCE(EXCLUDED.pareja_con, public.jugador_participaciones.pareja_con),
        sets_favor = EXCLUDED.sets_favor,
        sets_contra = EXCLUDED.sets_contra,
        puntos_obtenidos = EXCLUDED.puntos_obtenidos,
        metadata = EXCLUDED.metadata
      RETURNING id INTO v_jp_id;

      v_jp_upserted := v_jp_upserted + 1;
      PERFORM public.try_write_riviera_official_ledger(v_jp_id);

      IF NOT (v_slot_id = ANY(v_touched_ids)) THEN
        v_touched_ids := array_append(v_touched_ids, v_slot_id);
      END IF;
    END LOOP;

    -- Sincronizar rating faltante sin duplicar filas ya existentes
    IF (
      SELECT COUNT(*) FROM public.rating_historial rh
      WHERE rh.partido_ref = 'duelo2v2:' || v_duelo.id::text
    ) < 4 THEN
      v_r1 := public._resolve_duelo_canonical_rating_id(v_duelo.organizador_id, v_a1);
      v_r2 := public._resolve_duelo_canonical_rating_id(v_duelo.organizador_id, v_a2);
      v_r3 := public._resolve_duelo_canonical_rating_id(v_duelo.organizador_id, v_b1);
      v_r4 := public._resolve_duelo_canonical_rating_id(v_duelo.organizador_id, v_b2);

      IF v_r1 IS NOT NULL AND v_r2 IS NOT NULL AND v_r3 IS NOT NULL AND v_r4 IS NOT NULL
         AND (SELECT count(DISTINCT x) FROM unnest(ARRAY[v_r1, v_r2, v_r3, v_r4]) x) = 4 THEN
        PERFORM public._aplicar_rating_partido_core(
          v_r1, v_r2, v_r3, v_r4,
          v_duelo.ganador,
          'duelo_2v2',
          'duelo2v2:' || v_duelo.id::text,
          COALESCE(NULLIF(btrim(v_duelo.nombre), ''), 'Duelo 2 vs 2'),
          v_event_ts
        );
        v_ratings_applied := v_ratings_applied + 1;
      END IF;
    END IF;
  END LOOP;

  -- Actualizar puntos_totales y última actividad en jugador_stats para los jugadores afectados
  FOREACH v_tid IN ARRAY v_touched_ids
  LOOP
    INSERT INTO public.jugador_stats (
      jugador_id,
      puntos_totales,
      ultima_actividad,
      updated_at
    )
    SELECT
      v_tid,
      GREATEST(0, COALESCE(SUM(jp.puntos_obtenidos), 0))::integer,
      MAX(jp.fecha),
      now()
    FROM public.jugador_participaciones jp
    WHERE jp.jugador_id = v_tid
    ON CONFLICT (jugador_id) DO UPDATE SET
      puntos_totales = EXCLUDED.puntos_totales,
      ultima_actividad = GREATEST(public.jugador_stats.ultima_actividad, EXCLUDED.ultima_actividad),
      updated_at = now();
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'duelos_procesados', v_duelos_procesados,
    'participaciones_upserted', v_jp_upserted,
    'ratings_applied', v_ratings_applied,
    'jugadores_actualizados', COALESCE(array_length(v_touched_ids, 1), 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_duelo_slot_jugador_id(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._resolve_duelo_canonical_rating_id(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.backfill_duelo_2v2_career_and_rating() FROM PUBLIC, anon, authenticated;

DO $backfill$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.backfill_duelo_2v2_career_and_rating();
  RAISE NOTICE '0179 duelo_2v2 backfill: %', v_res;
END
$backfill$;
