-- 0159: un solo commit para marcador + acumulado individual_rotativo.
-- Extiende update_liga_partido_score para, en la misma transacción:
--   1) persistir el marcador (con conflicto si ya hay otro completed),
--   2) activar ronda+1 solo si aún hay upcoming,
--   3) reconstruir liga_inscripciones.puntos cuando la jornada está completa
--      o ya consolidó puntos (edición de ronda intermedia tras cierre).
-- Así, si el admin cierra la pestaña tras el RPC, tabla/podio ya coinciden.

CREATE OR REPLACE FUNCTION public.liga_rebuild_individual_inscripciones_puntos(
  p_liga_id uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_modalidad text;
  v_updated integer := 0;
BEGIN
  SELECT coalesce(modalidad, 'individual_rotativo')
    INTO v_modalidad
  FROM public.ligas
  WHERE id = p_liga_id;

  IF v_modalidad IS NULL THEN
    RETURN 0;
  END IF;

  IF v_modalidad IS DISTINCT FROM 'individual_rotativo' THEN
    RETURN 0;
  END IF;

  -- Marcar jornadas completas / incompletas (misma semántica que el cliente).
  UPDATE public.liga_jornadas j
  SET estado = 'completed',
      puntos_aplicados = true
  WHERE j.liga_id = p_liga_id
    AND EXISTS (
      SELECT 1 FROM public.liga_partidos p WHERE p.jornada_id = j.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.liga_partidos p
      WHERE p.jornada_id = j.id
        AND p.estado <> 'completed'
    );

  UPDATE public.liga_jornadas j
  SET puntos_aplicados = false
  WHERE j.liga_id = p_liga_id
    AND EXISTS (
      SELECT 1
      FROM public.liga_partidos p
      WHERE p.jornada_id = j.id
        AND p.estado <> 'completed'
    );

  WITH aportes AS (
    SELECT j.liga_id, par.jugador1_id AS jugador_id, coalesce(p.score_pareja1, 0) AS pts
      FROM public.liga_partidos p
      JOIN public.liga_jornadas j ON j.id = p.jornada_id
      JOIN public.liga_jornada_parejas par ON par.id = p.pareja1_id
     WHERE j.liga_id = p_liga_id
       AND p.estado = 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM public.liga_partidos x
         WHERE x.jornada_id = p.jornada_id AND x.estado <> 'completed'
       )
    UNION ALL
    SELECT j.liga_id, par.jugador2_id, coalesce(p.score_pareja1, 0)
      FROM public.liga_partidos p
      JOIN public.liga_jornadas j ON j.id = p.jornada_id
      JOIN public.liga_jornada_parejas par ON par.id = p.pareja1_id
     WHERE j.liga_id = p_liga_id
       AND p.estado = 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM public.liga_partidos x
         WHERE x.jornada_id = p.jornada_id AND x.estado <> 'completed'
       )
    UNION ALL
    SELECT j.liga_id, par.jugador1_id, coalesce(p.score_pareja2, 0)
      FROM public.liga_partidos p
      JOIN public.liga_jornadas j ON j.id = p.jornada_id
      JOIN public.liga_jornada_parejas par ON par.id = p.pareja2_id
     WHERE j.liga_id = p_liga_id
       AND p.estado = 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM public.liga_partidos x
         WHERE x.jornada_id = p.jornada_id AND x.estado <> 'completed'
       )
    UNION ALL
    SELECT j.liga_id, par.jugador2_id, coalesce(p.score_pareja2, 0)
      FROM public.liga_partidos p
      JOIN public.liga_jornadas j ON j.id = p.jornada_id
      JOIN public.liga_jornada_parejas par ON par.id = p.pareja2_id
     WHERE j.liga_id = p_liga_id
       AND p.estado = 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM public.liga_partidos x
         WHERE x.jornada_id = p.jornada_id AND x.estado <> 'completed'
       )
  ),
  computed AS (
    SELECT jugador_id, sum(pts)::integer AS puntos_partidos
    FROM aportes
    GROUP BY jugador_id
  )
  UPDATE public.liga_inscripciones i
  SET puntos = greatest(
    0,
    coalesce(c.puntos_partidos, 0)
      + coalesce(i.puntos_heredados, 0)
      + coalesce(i.puntos_ajuste_delta, 0)
  )
  FROM computed c
  WHERE i.liga_id = p_liga_id
    AND i.jugador_id = c.jugador_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Plazas sin partidos en jornadas cerradas: solo herencia + delta.
  UPDATE public.liga_inscripciones i
  SET puntos = greatest(
    0,
    coalesce(i.puntos_heredados, 0) + coalesce(i.puntos_ajuste_delta, 0)
  )
  WHERE i.liga_id = p_liga_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.liga_jornadas j
      JOIN public.liga_jornada_parejas par ON par.jornada_id = j.id
      JOIN public.liga_partidos p ON p.jornada_id = j.id
      WHERE j.liga_id = i.liga_id
        AND p.estado = 'completed'
        AND (par.jugador1_id = i.jugador_id OR par.jugador2_id = i.jugador_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.liga_partidos x
          WHERE x.jornada_id = j.id AND x.estado <> 'completed'
        )
    );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.liga_rebuild_individual_inscripciones_puntos(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.liga_rebuild_individual_inscripciones_puntos(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.update_liga_partido_score(
  p_partido_id uuid,
  p_score1 integer,
  p_score2 integer,
  p_force boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_partido record;
  v_organizador uuid;
  v_liga_id uuid;
  v_modalidad text;
  v_jornada_estado text;
  v_puntos_aplicados boolean;
  v_ronda_completa boolean;
  v_jornada_completa boolean;
  v_jornada_ya_consolidada boolean;
  v_hay_siguiente boolean;
  v_activado integer := 0;
  v_rebuilt integer := 0;
  v_should_rebuild boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesión requerida';
  END IF;

  IF p_score1 IS NULL OR p_score2 IS NULL OR p_score1 < 0 OR p_score2 < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_score');
  END IF;

  SELECT id, jornada_id, ronda, estado, score_pareja1, score_pareja2
    INTO v_partido
    FROM public.liga_partidos
    WHERE id = p_partido_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  SELECT l.organizador_id, l.id, coalesce(l.modalidad, 'individual_rotativo'),
         j.estado, coalesce(j.puntos_aplicados, false)
    INTO v_organizador, v_liga_id, v_modalidad, v_jornada_estado, v_puntos_aplicados
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = v_partido.jornada_id;

  IF v_organizador IS NULL OR v_organizador IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Sin permiso sobre este partido';
  END IF;

  -- Idempotente: mismo marcador ya guardado → éxito sin re-disparar cascada.
  IF v_partido.estado = 'completed'
     AND v_partido.score_pareja1 = p_score1
     AND v_partido.score_pareja2 = p_score2
  THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'unchanged',
      'partido_id', p_partido_id,
      'jornada_id', v_partido.jornada_id,
      'ronda', v_partido.ronda,
      'puntos_rebuilt', false,
      'liga_id', v_liga_id
    );
  END IF;

  -- Dos admins / misma versión: el primero confirma; el segundo choca sin force.
  IF v_partido.estado = 'completed' AND NOT p_force THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'conflict',
      'score_pareja1', v_partido.score_pareja1,
      'score_pareja2', v_partido.score_pareja2
    );
  END IF;

  UPDATE public.liga_partidos
  SET score_pareja1 = p_score1,
      score_pareja2 = p_score2,
      estado = 'completed'
  WHERE id = p_partido_id;

  SELECT NOT EXISTS (
           SELECT 1
           FROM public.liga_partidos p
           WHERE p.jornada_id = v_partido.jornada_id
             AND p.ronda = v_partido.ronda
             AND p.estado <> 'completed'
         )
    INTO v_ronda_completa;

  SELECT EXISTS (
           SELECT 1
           FROM public.liga_partidos p
           WHERE p.jornada_id = v_partido.jornada_id
             AND p.ronda = v_partido.ronda + 1
         )
    INTO v_hay_siguiente;

  IF v_ronda_completa AND v_hay_siguiente THEN
    UPDATE public.liga_partidos
    SET estado = 'in_progress'
    WHERE jornada_id = v_partido.jornada_id
      AND ronda = v_partido.ronda + 1
      AND estado = 'upcoming';
    GET DIAGNOSTICS v_activado = ROW_COUNT;
  END IF;

  SELECT
    EXISTS (SELECT 1 FROM public.liga_partidos p WHERE p.jornada_id = v_partido.jornada_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.liga_partidos p
      WHERE p.jornada_id = v_partido.jornada_id
        AND p.estado <> 'completed'
    )
  INTO v_jornada_completa;

  v_jornada_ya_consolidada :=
    v_jornada_estado = 'completed' OR v_puntos_aplicados IS TRUE;

  -- Misma decisión que shouldRecalcularPuntosTrasMarcador / planPostScoreCascade.
  IF v_modalidad = 'individual_rotativo' THEN
    IF NOT v_ronda_completa THEN
      v_should_rebuild := v_jornada_ya_consolidada;
    ELSE
      v_should_rebuild := v_jornada_completa OR v_jornada_ya_consolidada;
    END IF;
  END IF;

  IF v_should_rebuild THEN
    v_rebuilt := public.liga_rebuild_individual_inscripciones_puntos(v_liga_id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'updated',
    'partido_id', p_partido_id,
    'jornada_id', v_partido.jornada_id,
    'ronda', v_partido.ronda,
    'liga_id', v_liga_id,
    'puntos_rebuilt', v_should_rebuild,
    'puntos_updated_rows', coalesce(v_rebuilt, 0),
    'ronda_siguiente_activada', v_activado > 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_liga_partido_score(uuid, integer, integer, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_liga_partido_score(uuid, integer, integer, boolean)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.liga_rebuild_individual_inscripciones_puntos(uuid) IS
  'Reconstruye liga_inscripciones.puntos (individual_rotativo) desde jornadas cerradas + herencia + delta.';

COMMENT ON FUNCTION public.update_liga_partido_score(uuid, integer, integer, boolean) IS
  'Guarda marcador individual; en la misma TX activa ronda+1 (upcoming) y reconstruye acumulados si aplica.';
