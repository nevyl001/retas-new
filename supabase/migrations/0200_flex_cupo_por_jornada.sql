-- 0200_flex_cupo_por_jornada.sql
-- Cupo de convocatoria independiente por jornada en Riviera League Flex.
-- Antes el cupo vivía solo en liga_flex_config.jugadores_max (uno por liga), por lo que
-- editar la J5 cambiaba el cupo de todas las jornadas.
-- Aditiva e idempotente: nueva columna nullable; si una jornada no tiene cupo propio
-- se sigue usando el de la liga. No toca puntos, ranking ni triggers 0178/0179.

ALTER TABLE public.liga_jornada_flex
  ADD COLUMN IF NOT EXISTS cupo_max integer;

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = $c$liga_jornada_flex_cupo_max_check$c$
      AND conrelid = $t$public.liga_jornada_flex$t$::regclass
  ) THEN
    ALTER TABLE public.liga_jornada_flex
      ADD CONSTRAINT liga_jornada_flex_cupo_max_check
      CHECK (cupo_max IS NULL OR cupo_max BETWEEN 4 AND 16);
  END IF;
END
$chk$;

COMMENT ON COLUMN public.liga_jornada_flex.cupo_max IS
  $d$Cupo de convocatoria de esta jornada (4–16). NULL = usa liga_flex_config.jugadores_max.$d$;

-- Conserva el cupo vigente en las jornadas que ya existen para que nada cambie al migrar.
UPDATE public.liga_jornada_flex f
   SET cupo_max = c.jugadores_max
  FROM public.liga_flex_config c
 WHERE c.liga_id = f.liga_id
   AND f.cupo_max IS NULL
   AND c.jugadores_max BETWEEN 4 AND 16;

CREATE OR REPLACE FUNCTION public.flex_set_participantes(p_jornada_id uuid, p_jugadores uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_liga uuid;
  v_estado text;
  v_org uuid;
  v_max int;
  v_id uuid;
BEGIN
  SELECT j.liga_id, j.estado, l.organizador_id
    INTO v_liga, v_estado, v_org
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id;
  IF v_liga IS NULL OR NOT public.flex_league_can_write(v_liga) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin permiso para esta jornada.');
  END IF;
  IF v_estado <> 'upcoming' OR EXISTS (
    SELECT 1 FROM public.liga_partidos
    WHERE jornada_id = p_jornada_id
      AND (score_pareja1 IS NOT NULL OR score_pareja2 IS NOT NULL)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No se cambia el roster de una jornada con resultados.');
  END IF;

  SELECT COALESCE(
    (SELECT f.cupo_max FROM public.liga_jornada_flex f WHERE f.jornada_id = p_jornada_id),
    jugadores_max,
    16
  ) INTO v_max
  FROM public.liga_flex_config WHERE liga_id = v_liga;
  IF COALESCE(array_length(p_jugadores, 1), 0) > COALESCE(v_max, 16) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Hay más jugadores que el máximo de la jornada.');
  END IF;
  IF (
    SELECT COUNT(DISTINCT x) FROM unnest(COALESCE(p_jugadores, ARRAY[]::uuid[])) x
  ) IS DISTINCT FROM COALESCE(array_length(p_jugadores, 1), 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Un jugador está repetido en la jornada.');
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(COALESCE(p_jugadores, ARRAY[]::uuid[])) x(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.liga_jugadores lj
      WHERE lj.id = x.id
        AND lj.organizador_id IS NOT DISTINCT FROM v_org
    )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Un jugador no pertenece a este club.');
  END IF;

  DELETE FROM public.liga_partidos WHERE jornada_id = p_jornada_id;
  DELETE FROM public.liga_jornada_parejas WHERE jornada_id = p_jornada_id;
  DELETE FROM public.liga_jornada_participantes WHERE jornada_id = p_jornada_id;

  FOREACH v_id IN ARRAY COALESCE(p_jugadores, ARRAY[]::uuid[])
  LOOP
    INSERT INTO public.liga_jornada_participantes (jornada_id, jugador_id)
    VALUES (p_jornada_id, v_id);
    INSERT INTO public.liga_inscripciones (liga_id, jugador_id, puntos)
    SELECT v_liga, v_id, 0
    WHERE NOT EXISTS (
      SELECT 1 FROM public.liga_inscripciones
      WHERE liga_id = v_liga AND jugador_id = v_id
    );
  END LOOP;

  UPDATE public.liga_jornada_flex
     SET programacion_estado = 'vacia',
         seed = NULL,
         calidad = NULL,
         advertencia = NULL,
         updated_at = now()
   WHERE jornada_id = p_jornada_id;

  RETURN jsonb_build_object('ok', true, 'participantes', COALESCE(array_length(p_jugadores, 1), 0));
END;
$function$;

CREATE OR REPLACE FUNCTION public.flex_public_preview_riviera_id(p_jornada_id uuid, p_riviera_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reserve_max CONSTANT int := 2;
  v_liga uuid;
  v_org uuid;
  v_estado text;
  v_modalidad text;
  v_liga_estado text;
  v_norm text;
  v_identity record;
  v_player record;
  v_max int;
  v_count int;
  v_reserva_count int;
BEGIN
  IF public._riviera_id_lookup_rate_limited('flex_preview', 30, interval '10 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT j.liga_id, j.estado, l.organizador_id, l.modalidad, l.estado
    INTO v_liga, v_estado, v_org, v_modalidad, v_liga_estado
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id;

  IF v_liga IS NULL OR v_modalidad IS DISTINCT FROM 'flex_league' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_norm := public._normalize_riviera_id_loose(p_riviera_id);
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_riviera_id');
  END IF;

  SELECT * INTO v_identity FROM public._resolve_identity_by_riviera_id(v_norm);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'riviera_id_not_found', 'riviera_id', v_norm);
  END IF;

  SELECT * INTO v_player
  FROM public._flex_public_identity_card(
    v_org,
    v_identity.official_player_key,
    v_identity.canonical_riviera_jugador_id
  );
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'riviera_id_not_found', 'riviera_id', v_identity.riviera_id);
  END IF;

  SELECT COALESCE(
    (SELECT f.cupo_max FROM public.liga_jornada_flex f WHERE f.jornada_id = p_jornada_id),
    jugadores_max,
    16
  ) INTO v_max
  FROM public.liga_flex_config WHERE liga_id = v_liga;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  SELECT count(*)::int INTO v_reserva_count
  FROM public.liga_flex_reservas
  WHERE jornada_id = p_jornada_id;

  IF v_estado IS DISTINCT FROM 'upcoming'
     OR v_liga_estado = 'completed'
     OR EXISTS (
       SELECT 1 FROM public.liga_partidos WHERE jornada_id = p_jornada_id
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'closed');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public._flex_public_club_player(
      v_org,
      v_identity.official_player_key,
      v_identity.canonical_riviera_jugador_id
    ) club
    JOIN public.liga_jornada_participantes p
      ON p.jugador_id = club.liga_jugador_id
    WHERE p.jornada_id = p_jornada_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'already_registered',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public._flex_public_club_player(
      v_org,
      v_identity.official_player_key,
      v_identity.canonical_riviera_jugador_id
    ) club
    JOIN public.liga_flex_reservas r
      ON r.jugador_id = club.liga_jugador_id
    WHERE r.jornada_id = p_jornada_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'already_in_reserve',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  IF v_count >= COALESCE(v_max, 16) THEN
    IF v_reserva_count >= v_reserve_max THEN
      RETURN jsonb_build_object('ok', false, 'error', 'full');
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre,
      'foto_url', v_player.foto_url,
      'rating', v_player.rating,
      'slot', 'reserve',
      'reserve_position', v_reserva_count + 1
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_identity.riviera_id,
    'jugador_id', v_player.liga_jugador_id,
    'nombre', v_player.nombre,
    'foto_url', v_player.foto_url,
    'rating', v_player.rating,
    'slot', 'confirmed'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.flex_public_leave_convocatoria(p_jornada_id uuid, p_riviera_id text, p_target_jugador_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_liga uuid;
  v_org uuid;
  v_estado text;
  v_modalidad text;
  v_liga_estado text;
  v_norm text;
  v_identity record;
  v_player record;
  v_removed_jugador_id uuid;
  v_was_confirmed boolean := false;
  v_was_reserve boolean := false;
  v_max int;
  v_count int;
  v_reserva_count int;
  v_promoted_id uuid;
  v_promoted_card jsonb := NULL;
  v_promoted_rec record;
BEGIN
  IF public._riviera_id_lookup_rate_limited('flex_leave', 20, interval '10 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT j.liga_id, j.estado, l.organizador_id, l.modalidad, l.estado
    INTO v_liga, v_estado, v_org, v_modalidad, v_liga_estado
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id
  FOR UPDATE OF j;

  IF v_liga IS NULL OR v_modalidad IS DISTINCT FROM 'flex_league' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_estado IS DISTINCT FROM 'upcoming'
     OR v_liga_estado = 'completed'
     OR EXISTS (
       SELECT 1 FROM public.liga_partidos WHERE jornada_id = p_jornada_id
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'closed');
  END IF;

  v_norm := public._normalize_riviera_id_loose(p_riviera_id);
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_riviera_id');
  END IF;

  SELECT * INTO v_identity FROM public._resolve_identity_by_riviera_id(v_norm);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'riviera_id_not_found', 'riviera_id', v_norm);
  END IF;

  SELECT * INTO v_player
  FROM public._flex_public_club_player(
    v_org,
    v_identity.official_player_key,
    v_identity.canonical_riviera_jugador_id
  );
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_registered', 'riviera_id', v_identity.riviera_id);
  END IF;

  v_removed_jugador_id := v_player.liga_jugador_id;

  IF p_target_jugador_id IS NOT NULL AND p_target_jugador_id IS DISTINCT FROM v_removed_jugador_id THEN
    IF EXISTS (
      SELECT 1
      FROM public.riviera_jugadores rj
      WHERE rj.organizador_id IS NOT DISTINCT FROM v_org
        AND rj.estado = 'activo'
        AND (
          rj.id = v_identity.canonical_riviera_jugador_id
          OR EXISTS (
            SELECT 1
            FROM public.riviera_official_player_profile_link l
            WHERE l.riviera_jugador_id = rj.id
              AND l.official_player_key = v_identity.official_player_key
              AND l.organizer_id IS NOT DISTINCT FROM v_org
          )
          OR EXISTS (
            SELECT 1
            FROM public.organizer_player_access opa
            WHERE opa.local_jugador_id = rj.id
              AND opa.jugador_id = v_identity.canonical_riviera_jugador_id
              AND opa.grantee_organizer_id IS NOT DISTINCT FROM v_org
              AND opa.is_active = true
          )
        )
        AND (
          rj.id = p_target_jugador_id
          OR rj.legacy_liga_jugador_id = p_target_jugador_id
        )
    ) AND (
      EXISTS (
        SELECT 1
        FROM public.liga_jornada_participantes p
        WHERE p.jornada_id = p_jornada_id
          AND p.jugador_id = p_target_jugador_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.liga_flex_reservas r
        WHERE r.jornada_id = p_jornada_id
          AND r.jugador_id = p_target_jugador_id
      )
    ) THEN
      v_removed_jugador_id := p_target_jugador_id;
    ELSE
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'riviera_id_mismatch',
        'riviera_id', v_identity.riviera_id
      );
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.liga_jornada_participantes p
    WHERE p.jornada_id = p_jornada_id
      AND p.jugador_id = v_removed_jugador_id
  ) INTO v_was_confirmed;

  SELECT EXISTS (
    SELECT 1
    FROM public.liga_flex_reservas r
    WHERE r.jornada_id = p_jornada_id
      AND r.jugador_id = v_removed_jugador_id
  ) INTO v_was_reserve;

  IF NOT v_was_confirmed AND NOT v_was_reserve THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'not_registered',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_removed_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  IF v_was_confirmed THEN
    DELETE FROM public.liga_jornada_participantes
    WHERE jornada_id = p_jornada_id
      AND jugador_id = v_removed_jugador_id;

    SELECT COALESCE(
      (SELECT f.cupo_max FROM public.liga_jornada_flex f WHERE f.jornada_id = p_jornada_id),
      jugadores_max,
      16
    ) INTO v_max
    FROM public.liga_flex_config WHERE liga_id = v_liga;

    SELECT count(*)::int INTO v_count
    FROM public.liga_jornada_participantes
    WHERE jornada_id = p_jornada_id;

    IF v_count < COALESCE(v_max, 16) THEN
      SELECT r.jugador_id INTO v_promoted_id
      FROM public.liga_flex_reservas r
      WHERE r.jornada_id = p_jornada_id
      ORDER BY r.created_at ASC
      LIMIT 1
      FOR UPDATE;

      IF v_promoted_id IS NOT NULL THEN
        DELETE FROM public.liga_flex_reservas
        WHERE jornada_id = p_jornada_id
          AND jugador_id = v_promoted_id;

        INSERT INTO public.liga_jornada_participantes (jornada_id, jugador_id)
        VALUES (p_jornada_id, v_promoted_id)
        ON CONFLICT DO NOTHING;

        SELECT j.id AS jugador_id,
               COALESCE(NULLIF(trim(rj.riviera_id), ''), '') AS riviera_id,
               COALESCE(NULLIF(trim(rj.nombre), ''), j.nombre, 'Jugador') AS nombre,
               NULLIF(trim(rj.foto_url), '') AS foto_url,
               rj.rating
          INTO v_promoted_rec
        FROM public.liga_jugadores j
        LEFT JOIN public.riviera_jugadores rj
          ON (rj.legacy_liga_jugador_id = j.id OR rj.id = j.id)
         AND rj.estado = 'activo'
        WHERE j.id = v_promoted_id
        ORDER BY (rj.organizador_id IS NOT DISTINCT FROM v_org) DESC, rj.created_at ASC NULLS LAST
        LIMIT 1;

        IF FOUND THEN
          v_promoted_card := jsonb_build_object(
            'jugador_id', v_promoted_rec.jugador_id,
            'riviera_id', v_promoted_rec.riviera_id,
            'nombre', v_promoted_rec.nombre,
            'foto_url', v_promoted_rec.foto_url,
            'rating', v_promoted_rec.rating
          );
        END IF;
      END IF;
    END IF;
  ELSE
    DELETE FROM public.liga_flex_reservas
    WHERE jornada_id = p_jornada_id
      AND jugador_id = v_removed_jugador_id;
  END IF;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  SELECT count(*)::int INTO v_reserva_count
  FROM public.liga_flex_reservas
  WHERE jornada_id = p_jornada_id;

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_identity.riviera_id,
    'jugador_id', v_removed_jugador_id,
    'nombre', v_player.nombre,
    'foto_url', v_player.foto_url,
    'rating', v_player.rating,
    'slot', CASE WHEN v_was_reserve THEN 'reserve' ELSE 'confirmed' END,
    'promoted_card', v_promoted_card,
    'confirmados', v_count,
    'reservas', v_reserva_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.flex_public_join_convocatoria(p_jornada_id uuid, p_riviera_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reserve_max CONSTANT int := 2;
  v_liga uuid;
  v_org uuid;
  v_estado text;
  v_modalidad text;
  v_liga_estado text;
  v_norm text;
  v_identity record;
  v_player record;
  v_max int;
  v_count int;
  v_reserva_count int;
BEGIN
  IF public._riviera_id_lookup_rate_limited('flex_join', 20, interval '10 minutes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT j.liga_id, j.estado, l.organizador_id, l.modalidad, l.estado
    INTO v_liga, v_estado, v_org, v_modalidad, v_liga_estado
  FROM public.liga_jornadas j
  JOIN public.ligas l ON l.id = j.liga_id
  WHERE j.id = p_jornada_id
  FOR UPDATE OF j;

  IF v_liga IS NULL OR v_modalidad IS DISTINCT FROM 'flex_league' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_estado IS DISTINCT FROM 'upcoming'
     OR v_liga_estado = 'completed'
     OR EXISTS (
       SELECT 1 FROM public.liga_partidos WHERE jornada_id = p_jornada_id
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'closed');
  END IF;

  v_norm := public._normalize_riviera_id_loose(p_riviera_id);
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_riviera_id');
  END IF;

  SELECT * INTO v_identity FROM public._resolve_identity_by_riviera_id(v_norm);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'riviera_id_not_found', 'riviera_id', v_norm);
  END IF;

  SELECT * INTO v_player
  FROM public._flex_public_ensure_club_player(
    v_org,
    v_identity.official_player_key,
    v_identity.canonical_riviera_jugador_id
  );
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'riviera_id_not_found', 'riviera_id', v_identity.riviera_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.liga_jornada_participantes
    WHERE jornada_id = p_jornada_id AND jugador_id = v_player.liga_jugador_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'already_registered',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.liga_flex_reservas
    WHERE jornada_id = p_jornada_id AND jugador_id = v_player.liga_jugador_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'already_in_reserve',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  SELECT COALESCE(
    (SELECT f.cupo_max FROM public.liga_jornada_flex f WHERE f.jornada_id = p_jornada_id),
    jugadores_max,
    16
  ) INTO v_max
  FROM public.liga_flex_config WHERE liga_id = v_liga;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  SELECT count(*)::int INTO v_reserva_count
  FROM public.liga_flex_reservas
  WHERE jornada_id = p_jornada_id;

  IF v_count < COALESCE(v_max, 16) THEN
    INSERT INTO public.liga_jornada_participantes (jornada_id, jugador_id)
    VALUES (p_jornada_id, v_player.liga_jugador_id);

    INSERT INTO public.liga_inscripciones (liga_id, jugador_id, puntos)
    SELECT v_liga, v_player.liga_jugador_id, 0
    WHERE NOT EXISTS (
      SELECT 1 FROM public.liga_inscripciones
      WHERE liga_id = v_liga AND jugador_id = v_player.liga_jugador_id
    );

    RETURN jsonb_build_object(
      'ok', true,
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre,
      'foto_url', v_player.foto_url,
      'rating', v_player.rating,
      'slot', 'confirmed',
      'confirmados', v_count + 1,
      'reservas', v_reserva_count
    );
  END IF;

  IF v_reserva_count >= v_reserve_max THEN
    RETURN jsonb_build_object('ok', false, 'error', 'full');
  END IF;

  INSERT INTO public.liga_flex_reservas (jornada_id, jugador_id)
  VALUES (p_jornada_id, v_player.liga_jugador_id);

  INSERT INTO public.liga_inscripciones (liga_id, jugador_id, puntos)
  SELECT v_liga, v_player.liga_jugador_id, 0
  WHERE NOT EXISTS (
    SELECT 1 FROM public.liga_inscripciones
    WHERE liga_id = v_liga AND jugador_id = v_player.liga_jugador_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_identity.riviera_id,
    'jugador_id', v_player.liga_jugador_id,
    'nombre', v_player.nombre,
    'foto_url', v_player.foto_url,
    'rating', v_player.rating,
    'slot', 'reserve',
    'reserve_position', v_reserva_count + 1,
    'confirmados', v_count,
    'reservas', v_reserva_count + 1
  );
END;
$function$;
