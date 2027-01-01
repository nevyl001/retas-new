-- Correcciones Flex. Instalación independiente de 0145/0146, sin reabrir la temporada.
BEGIN;

-- El servidor que carece de 0145 también permite sobrescribir una ronda
-- confirmada con Guardar. Reservar esa vía para la captura abierta.
CREATE OR REPLACE FUNCTION public.flex_guardar_marcador(
  p_partido_id uuid, p_score_a integer, p_score_b integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_partido record;
BEGIN
  SELECT j.id AS jornada_id, j.estado, l.estado AS temporada, p.ronda
    INTO v_partido
  FROM public.liga_partidos p
  JOIN public.liga_jornadas j ON j.id = p.jornada_id
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE p.id = p_partido_id AND public.flex_league_can_write(j.liga_id)
  FOR UPDATE OF j;
  IF NOT FOUND OR auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin permiso para este marcador.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('flex-jornada'), hashtext(v_partido.jornada_id::text));
  IF v_partido.estado = 'completed' OR v_partido.temporada = 'completed' OR EXISTS (
    SELECT 1 FROM public.liga_flex_auditoria a
    WHERE a.jornada_id = v_partido.jornada_id AND a.accion = 'confirmar_ronda'
      AND a.detalle->>'ronda' = v_partido.ronda::text
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Usa Editar para corregir el marcador con motivo.');
  END IF;
  IF p_score_a IS NULL OR p_score_b IS NULL OR p_score_a NOT BETWEEN 0 AND 99 OR p_score_b NOT BETWEEN 0 AND 99 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Usa marcadores enteros entre 0 y 99.');
  END IF;
  UPDATE public.liga_partidos SET score_pareja1 = p_score_a, score_pareja2 = p_score_b, estado = 'completed'
  WHERE id = p_partido_id AND jornada_id = v_partido.jornada_id;
  RETURN jsonb_build_object('ok', FOUND);
END;
$$;

-- Una sola transacción para el modal y la edición por lote. Un lote de un
-- partido también permite corregir una ronda confirmada antes del cierre.
CREATE OR REPLACE FUNCTION public.flex_corregir_jornada(
  p_jornada_id uuid,
  p_marcadores jsonb,
  p_motivo text,
  p_orden uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_liga uuid;
  v_cerrada boolean;
  v_temporada_cerrada boolean;
  v_motivo text := regexp_replace(p_motivo, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_cambios jsonb := '[]'::jsonb;
  v_partido record;
  v_rank jsonb;
  v_podio uuid[];
  v_total integer;
  v_leidos integer := 0;
  v_ref text;
  v_ganador text;
  v_posteriores jsonb;
BEGIN
  SELECT j.liga_id, j.estado = 'completed'
    INTO v_liga, v_cerrada
  FROM public.liga_jornadas j
  WHERE j.id = p_jornada_id AND public.flex_league_can_write(j.liga_id)
  FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin permiso para corregir este marcador.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('flex-jornada'), hashtext(p_jornada_id::text));
  -- Serializar los totales de jornadas distintas de la misma liga.
  SELECT l.estado = 'completed' INTO v_temporada_cerrada
  FROM public.ligas l WHERE l.id = v_liga FOR UPDATE;
  IF public.flex_league_can_write(v_liga) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin permiso para corregir este marcador.');
  END IF;
  IF v_motivo IS NULL OR char_length(v_motivo) NOT BETWEEN 4 AND 300 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Escribe un motivo de entre 4 y 300 caracteres.');
  END IF;
  IF jsonb_typeof(p_marcadores) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Faltan los marcadores corregidos.');
  END IF;
  v_total := jsonb_array_length(p_marcadores);
  IF v_total < 1 OR (NOT v_cerrada AND v_total <> 1) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Corrige un partido confirmado o una jornada finalizada.');
  END IF;

  FOR v_partido IN
    SELECT p.id, p.ronda, p.cancha, p.score_pareja1 AS prev_a, p.score_pareja2 AS prev_b,
           m.score_a, m.score_b
    FROM jsonb_to_recordset(p_marcadores) AS m(partido_id uuid, score_a int, score_b int)
    JOIN public.liga_partidos p ON p.id = m.partido_id AND p.jornada_id = p_jornada_id
    ORDER BY p.ronda, p.cancha, p.id
    FOR UPDATE OF p
  LOOP
    v_leidos := v_leidos + 1;
    IF v_partido.prev_a IS NULL OR v_partido.prev_b IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'El partido todavía no tiene marcador.');
    END IF;
    IF v_partido.score_a IS NULL OR v_partido.score_b IS NULL
       OR v_partido.score_a NOT BETWEEN 0 AND 99 OR v_partido.score_b NOT BETWEEN 0 AND 99 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Usa marcadores enteros entre 0 y 99.');
    END IF;
    IF NOT v_cerrada AND NOT EXISTS (
      SELECT 1 FROM public.liga_flex_auditoria a
      WHERE a.jornada_id = p_jornada_id AND a.accion = 'confirmar_ronda'
        AND a.detalle->>'ronda' = v_partido.ronda::text
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'La ronda sigue abierta. Usa Guardar.');
    END IF;
    IF (v_partido.prev_a, v_partido.prev_b) IS DISTINCT FROM (v_partido.score_a, v_partido.score_b) THEN
      v_cambios := v_cambios || jsonb_build_array(jsonb_build_object(
        'partido_id', v_partido.id, 'ronda', v_partido.ronda, 'cancha', v_partido.cancha,
        'anterior', jsonb_build_object('a', v_partido.prev_a, 'b', v_partido.prev_b),
        'nuevo', jsonb_build_object('a', v_partido.score_a, 'b', v_partido.score_b)
      ));
    END IF;
  END LOOP;
  IF v_leidos <> v_total OR v_total <> (
    SELECT count(DISTINCT (m->>'partido_id')::uuid) FROM jsonb_array_elements(p_marcadores) m
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hay un partido repetido o ajeno a la jornada.');
  END IF;
  IF v_cambios = '[]'::jsonb THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true);
  END IF;

  -- 0174 admite proyectar el resultado antes de tocar partidos y disparar 0178.
  IF v_cerrada THEN
    DROP TABLE IF EXISTS pg_temp.flex_score_override, pg_temp.flex_rank_acc, pg_temp.flex_rank_h2h;
    CREATE TEMP TABLE flex_score_override (
      partido_id uuid PRIMARY KEY, score_a integer NOT NULL, score_b integer NOT NULL
    ) ON COMMIT DROP;
    INSERT INTO pg_temp.flex_score_override
      SELECT m.partido_id, m.score_a, m.score_b
      FROM jsonb_to_recordset(p_marcadores) AS m(partido_id uuid, score_a int, score_b int);
    v_rank := public.flex_rank_scores(p_jornada_id, p_orden);
    DROP TABLE pg_temp.flex_score_override;
    IF (v_rank->>'ok')::boolean IS NOT TRUE THEN
      RETURN v_rank;
    END IF;
  END IF;

  FOR v_partido IN
    SELECT p.id, p.score_pareja1, p.score_pareja2, p.set_scores, m.score_a, m.score_b
    FROM jsonb_to_recordset(p_marcadores) AS m(partido_id uuid, score_a int, score_b int)
    JOIN public.liga_partidos p ON p.id = m.partido_id AND p.jornada_id = p_jornada_id
    WHERE (p.score_pareja1, p.score_pareja2) IS DISTINCT FROM (m.score_a, m.score_b)
    ORDER BY p.ronda, p.cancha, p.id
  LOOP
    v_ref := 'liga:' || v_partido.id::text;
    v_ganador := public._resolve_liga_partido_rating_outcome(
      v_partido.score_a, v_partido.score_b, v_partido.set_scores, 'flex_league', 'completed');

    -- La reversión de 0178 restaura rating_antes. Si ya hubo otros
    -- movimientos, conservar su aporte neto antes de aplicar el nuevo
    -- resultado. No se vuelven a jugar ni se reescriben partidos posteriores.
    IF v_ganador IS DISTINCT FROM public._resolve_liga_partido_rating_outcome(
      v_partido.score_pareja1, v_partido.score_pareja2, v_partido.set_scores, 'flex_league', 'completed')
    THEN
      SELECT jsonb_object_agg(t.id, t.cambio) FILTER (WHERE t.cambio <> 0)
        INTO v_posteriores
      FROM (
        SELECT r.id, r.rating - h.rating_despues AS cambio
        FROM public.rating_historial h JOIN public.riviera_jugadores r ON r.id = h.jugador_id
        WHERE h.partido_ref = v_ref
        ORDER BY r.id FOR UPDATE OF r
      ) t;
      IF v_posteriores IS NOT NULL THEN
        PERFORM public._revert_rating_for_partido_ref(v_ref);
        UPDATE public.riviera_jugadores r
           SET rating = greatest(1, least(7, r.rating + d.value::numeric))
          FROM jsonb_each_text(v_posteriores) d
         WHERE r.id = d.key::uuid;
      END IF;
    END IF;

    -- El trigger 0178 sigue siendo el único que aplica el nuevo resultado.
    UPDATE public.liga_partidos
       SET score_pareja1 = v_partido.score_a, score_pareja2 = v_partido.score_b, estado = 'completed'
     WHERE id = v_partido.id AND jornada_id = p_jornada_id;
    IF v_ganador IS NOT NULL AND
       (SELECT count(*) FROM public.rating_historial WHERE partido_ref = v_ref) <> 4 THEN
      RAISE SQLSTATE 'PFX01';
    END IF;
  END LOOP;

  IF v_cerrada THEN
    -- 0151 sustituye posiciones y suma de nuevo las inscripciones. 0177
    -- reconcilia cada participación y su asiento oficial si el club es emisor.
    PERFORM public.flex_escribir_posiciones(p_jornada_id, v_rank->'rows');

    IF v_temporada_cerrada THEN
      -- Mismo desempate de 0174. Conservar la fecha y la jornada del cierre.
      WITH resultados AS (
        SELECT p.jugador_id, sum(p.puntos) AS puntos, count(*) AS jj,
               array_agg(p.posicion) AS lugares
        FROM public.liga_flex_posiciones p
        JOIN public.liga_jornadas j ON j.id = p.jornada_id
        WHERE j.liga_id = v_liga AND j.estado = 'completed'
        GROUP BY p.jugador_id
      )
      SELECT ARRAY(
        SELECT r.jugador_id FROM resultados r
        ORDER BY r.puntos DESC,
          ARRAY(SELECT cardinality(array_positions(r.lugares, n)) FROM generate_series(1,16) n ORDER BY n) DESC,
          r.jj DESC, r.jugador_id
        LIMIT 3
      ) INTO v_podio;
      UPDATE public.liga_flex_honores
         SET campeon_id = v_podio[1], subcampeon_id = v_podio[2], tercer_id = v_podio[3]
       WHERE liga_id = v_liga;
    END IF;
  END IF;

  INSERT INTO public.liga_flex_auditoria (liga_id, jornada_id, actor_id, accion, detalle)
  VALUES (
    v_liga, p_jornada_id, auth.uid(),
    CASE WHEN v_total = 1 THEN 'corregir_marcador' ELSE 'corregir_jornada' END,
    jsonb_build_object('motivo', v_motivo, 'jornada_finalizada', v_cerrada) ||
    CASE WHEN v_total = 1 THEN v_cambios->0 ELSE jsonb_build_object('partidos', v_cambios) END
  );
  RETURN jsonb_build_object('ok', true, 'jornada_finalizada', v_cerrada);
EXCEPTION WHEN SQLSTATE 'PFX01' THEN
  -- La subtransacción ya revirtió marcador, rating y cualquier cambio del lote.
  RETURN jsonb_build_object('ok', false, 'error', 'No se pudo actualizar el nivel de los cuatro jugadores. Revisa sus fichas antes de reintentar.');
END;
$$;

-- Mantener el orden, nombres y tipos de 0145/0146. PostgREST pasa argumentos por nombre.
CREATE OR REPLACE FUNCTION public.flex_corregir_marcador(
  p_partido_id uuid,
  p_score_a integer,
  p_score_b integer,
  p_motivo text,
  p_orden uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT public.flex_corregir_jornada(
    (SELECT p.jornada_id FROM public.liga_partidos p WHERE p.id = p_partido_id),
    jsonb_build_array(jsonb_build_object(
      'partido_id', p_partido_id, 'score_a', p_score_a, 'score_b', p_score_b
    )),
    p_motivo, p_orden
  );
$$;

REVOKE ALL ON FUNCTION public.flex_guardar_marcador(uuid, integer, integer) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.flex_corregir_jornada(uuid, jsonb, text, uuid[]) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.flex_corregir_marcador(uuid, integer, integer, text, uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.flex_guardar_marcador(uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.flex_corregir_jornada(uuid, jsonb, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.flex_corregir_marcador(uuid, integer, integer, text, uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
