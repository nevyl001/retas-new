-- Convocatoria pública de Riviera League Flex.
-- Reutiliza la normalización, el límite y la resolución de Riviera ID
-- de las convocatorias de Retas. No aplica puntos ni rating.
-- El roster de Flex usa liga_jugadores.id, no riviera_jugadores.id.
-- Idempotente. No se ejecuta en remoto desde la app.

CREATE OR REPLACE FUNCTION public._flex_public_club_player(
  p_org uuid,
  p_official_key uuid,
  p_canonical uuid
)
RETURNS TABLE (
  liga_jugador_id uuid,
  nombre text,
  foto_url text,
  rating numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rj public.riviera_jugadores%ROWTYPE;
  v_liga uuid;
  v_matches int;
BEGIN
  SELECT rj.*
    INTO v_rj
  FROM public.riviera_jugadores rj
  WHERE rj.organizador_id IS NOT DISTINCT FROM p_org
    AND rj.estado = 'activo'
    AND (
      rj.id = p_canonical
      OR EXISTS (
        SELECT 1
        FROM public.riviera_official_player_profile_link l
        WHERE l.riviera_jugador_id = rj.id
          AND l.official_player_key = p_official_key
          AND l.organizer_id IS NOT DISTINCT FROM p_org
      )
    )
  ORDER BY (rj.id = p_canonical) DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_rj.legacy_liga_jugador_id IS NOT NULL THEN
    SELECT lj.id INTO v_liga
    FROM public.liga_jugadores lj
    WHERE lj.id = v_rj.legacy_liga_jugador_id
      AND lj.organizador_id IS NOT DISTINCT FROM p_org;
  END IF;

  IF v_liga IS NULL THEN
    SELECT lj.id INTO v_liga
    FROM public.liga_jugadores lj
    WHERE lj.id = v_rj.id
      AND lj.organizador_id IS NOT DISTINCT FROM p_org;
  END IF;

  IF v_liga IS NULL THEN
    SELECT count(*)::int INTO v_matches
    FROM public.liga_jugadores lj
    WHERE lj.organizador_id IS NOT DISTINCT FROM p_org
      AND lower(trim(lj.nombre)) = lower(trim(v_rj.nombre));
    IF v_matches = 1 THEN
      SELECT lj.id INTO v_liga
      FROM public.liga_jugadores lj
      WHERE lj.organizador_id IS NOT DISTINCT FROM p_org
        AND lower(trim(lj.nombre)) = lower(trim(v_rj.nombre));
    END IF;
  END IF;

  IF v_liga IS NULL THEN
    RETURN;
  END IF;

  liga_jugador_id := v_liga;
  nombre := v_rj.nombre;
  foto_url := NULLIF(trim(v_rj.foto_url), '');
  rating := v_rj.rating;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public._flex_public_club_player(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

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
  FROM public._flex_public_club_player(
    v_org,
    v_identity.official_player_key,
    v_identity.canonical_riviera_jugador_id
  );
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_in_club', 'riviera_id', v_identity.riviera_id);
  END IF;

  SELECT COALESCE(jugadores_max, 16) INTO v_max
  FROM public.liga_flex_config WHERE liga_id = v_liga;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  IF v_estado IS DISTINCT FROM 'upcoming'
     OR v_liga_estado = 'completed'
     OR EXISTS (
       SELECT 1 FROM public.liga_partidos WHERE jornada_id = p_jornada_id
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'closed');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.liga_jornada_participantes
    WHERE jornada_id = p_jornada_id
      AND jugador_id = v_player.liga_jugador_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'already_registered',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_player.liga_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  IF v_count >= COALESCE(v_max, 16) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'full');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_identity.riviera_id,
    'jugador_id', v_player.liga_jugador_id,
    'nombre', v_player.nombre,
    'foto_url', v_player.foto_url,
    'rating', v_player.rating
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
  FROM public._flex_public_club_player(
    v_org,
    v_identity.official_player_key,
    v_identity.canonical_riviera_jugador_id
  );
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_in_club', 'riviera_id', v_identity.riviera_id);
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

  SELECT COALESCE(jugadores_max, 16) INTO v_max
  FROM public.liga_flex_config WHERE liga_id = v_liga;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  IF v_count >= COALESCE(v_max, 16) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'full');
  END IF;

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
    'confirmados', v_count + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.flex_public_preview_riviera_id(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.flex_public_join_convocatoria(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flex_public_preview_riviera_id(uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.flex_public_join_convocatoria(uuid, text) TO anon, authenticated, service_role;
