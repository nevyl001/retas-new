-- 0186: Baja publica por Riviera ID en convocatoria de Riviera League Flex.
-- Permite a un jugador confirmado cancelar su asistencia a una jornada proxima
-- (incluso cuando el cupo ya esta lleno) validando su Riviera ID, sin exponer
-- DELETE directo sobre public.liga_jornada_participantes.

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
  v_count int;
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
    RETURN jsonb_build_object('ok', false, 'error', 'not_in_club', 'riviera_id', v_identity.riviera_id);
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
        )
        AND (
          rj.id = p_target_jugador_id
          OR rj.legacy_liga_jugador_id = p_target_jugador_id
        )
    ) AND EXISTS (
      SELECT 1
      FROM public.liga_jornada_participantes p
      WHERE p.jornada_id = p_jornada_id
        AND p.jugador_id = p_target_jugador_id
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

  IF NOT EXISTS (
    SELECT 1
    FROM public.liga_jornada_participantes p
    WHERE p.jornada_id = p_jornada_id
      AND p.jugador_id = v_removed_jugador_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'not_registered',
      'riviera_id', v_identity.riviera_id,
      'jugador_id', v_removed_jugador_id,
      'nombre', v_player.nombre
    );
  END IF;

  DELETE FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id
    AND jugador_id = v_removed_jugador_id;

  SELECT count(*)::int INTO v_count
  FROM public.liga_jornada_participantes
  WHERE jornada_id = p_jornada_id;

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_identity.riviera_id,
    'jugador_id', v_removed_jugador_id,
    'nombre', v_player.nombre,
    'foto_url', v_player.foto_url,
    'rating', v_player.rating,
    'confirmados', v_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.flex_public_leave_convocatoria(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flex_public_leave_convocatoria(uuid, text, uuid)
  TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.flex_public_leave_convocatoria(uuid, text, uuid) IS
  'Permite cancelar la asistencia de un jugador confirmado en una convocatoria de Liga Flex verificando su Riviera ID.';
