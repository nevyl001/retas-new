-- Permite hasta 2 jugadores en reserva (lista de espera) cuando el cupo titular
-- de una jornada Flex llega al máximo configurado, con promoción automática FIFO
-- si un titular cancela su asistencia.

CREATE TABLE IF NOT EXISTS public.liga_flex_reservas (
  jornada_id uuid NOT NULL REFERENCES public.liga_jornadas(id) ON DELETE CASCADE,
  jugador_id uuid NOT NULL REFERENCES public.liga_jugadores(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jornada_id, jugador_id)
);

CREATE INDEX IF NOT EXISTS liga_flex_reservas_jornada_created_idx
  ON public.liga_flex_reservas (jornada_id, created_at ASC);

ALTER TABLE public.liga_flex_reservas ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.liga_flex_reservas FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.liga_flex_reservas TO anon, authenticated;
GRANT INSERT, DELETE ON TABLE public.liga_flex_reservas TO authenticated;

DROP POLICY IF EXISTS liga_flex_reservas_read_anon ON public.liga_flex_reservas;
CREATE POLICY liga_flex_reservas_read_anon ON public.liga_flex_reservas
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.liga_jornadas j
      WHERE j.id = jornada_id
        AND public.is_liga_public(j.liga_id)
    )
  );

DROP POLICY IF EXISTS liga_flex_reservas_read_auth ON public.liga_flex_reservas;
CREATE POLICY liga_flex_reservas_read_auth ON public.liga_flex_reservas
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.liga_jornadas j
      WHERE j.id = jornada_id
        AND (
          public.is_liga_public(j.liga_id)
          OR public.flex_league_can_write(j.liga_id)
        )
    )
  );

DROP POLICY IF EXISTS liga_flex_reservas_write ON public.liga_flex_reservas;
CREATE POLICY liga_flex_reservas_write ON public.liga_flex_reservas
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.liga_jornadas j
      WHERE j.id = jornada_id
        AND public.flex_league_can_write(j.liga_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.liga_jornadas j
      WHERE j.id = jornada_id
        AND public.flex_league_can_write(j.liga_id)
    )
  );

CREATE OR REPLACE FUNCTION public.flex_public_preview_riviera_id(
  p_jornada_id uuid,
  p_riviera_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  SELECT COALESCE(jugadores_max, 16) INTO v_max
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
$$;

CREATE OR REPLACE FUNCTION public.flex_public_join_convocatoria(
  p_jornada_id uuid,
  p_riviera_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  SELECT COALESCE(jugadores_max, 16) INTO v_max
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
$$;

CREATE OR REPLACE FUNCTION public.flex_public_leave_convocatoria(
  p_jornada_id uuid,
  p_riviera_id text,
  p_target_jugador_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

    SELECT COALESCE(jugadores_max, 16) INTO v_max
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
$$;

REVOKE ALL ON FUNCTION public.flex_public_preview_riviera_id(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.flex_public_join_convocatoria(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.flex_public_leave_convocatoria(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flex_public_preview_riviera_id(uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.flex_public_join_convocatoria(uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.flex_public_leave_convocatoria(uuid, text, uuid) TO anon, authenticated, service_role;
