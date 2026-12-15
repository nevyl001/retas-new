-- =============================================================================
-- 0178: Rating unificado (Nivel de Juego) para TODAS las modalidades de Liga
-- =============================================================================
-- Regla: "En Riviera Open todo cuenta."
-- Cubre individual_rotativo, parejas_fijas, parejas_fijas_playoffs y flex_league.
--
-- Que incluye:
--   1. Resolucion canonica liga_jugadores -> riviera_jugadores (+ cedidos via
--      organizer_player_access hacia perfil origen del rating).
--   2. Nucleo compartido _aplicar_rating_partido_core() con soporte de p_fecha
--      historica e idempotencia/reconciliacion por partido_ref ('liga:<id>'),
--      invocado tanto por aplicar_rating_partido() (autenticado) como por
--      triggers y backfill de servidor.
--   3. Evaluacion uniforme de partidos decididos/finalizados de liga
--      (excluye pendientes, cancelados, empates y walkovers WO=true), con
--      modo_juego = 'flex_league' para Flex y 'liga' para las demas ligas.
--   4. Trigger automatico AFTER INSERT/UPDATE/DELETE en public.liga_partidos
--      para mantener rating_historial y riviera_jugadores sincronizados en cada
--      captura, correccion, reinicio o borrado sin depender de llamadas cliente.
--   5. Backfill 100% idempotente y cronologico de todos los encuentros de liga
--      cerrados previamente, re-encadenando en orden temporal real cualquier
--      linea de tiempo que reciba partidos historicos anteriores a registros
--      posteriores ya existentes en rating_historial.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._resolve_liga_rating_jugador_id(
  p_organizador_id uuid,
  p_liga_jugador_id uuid,
  p_nombre text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rj_id uuid;
  v_source_id uuid;
  v_liga_nombre text;
  v_liga_email text;
  v_target_name text;
  v_has_legacy_link boolean := false;
BEGIN
  IF p_organizador_id IS NULL OR p_liga_jugador_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- 1) Vínculo directo legacy_liga_jugador_id dentro del club anfitrión
  SELECT rj.id
    INTO v_rj_id
  FROM public.riviera_jugadores rj
  WHERE rj.organizador_id = p_organizador_id
    AND rj.legacy_liga_jugador_id = p_liga_jugador_id
    AND rj.estado = 'activo'
  ORDER BY rj.created_at ASC
  LIMIT 1;

  -- 2) Vínculo legacy_liga_jugador_id global si el club anfitrión aún no lo apunta
  IF v_rj_id IS NULL THEN
    SELECT rj.id
      INTO v_rj_id
    FROM public.riviera_jugadores rj
    WHERE rj.legacy_liga_jugador_id = p_liga_jugador_id
      AND rj.estado = 'activo'
    ORDER BY rj.created_at ASC
    LIMIT 1;
  END IF;

  IF v_rj_id IS NULL THEN
    SELECT lj.nombre, lj.email
      INTO v_liga_nombre, v_liga_email
    FROM public.liga_jugadores lj
    WHERE lj.id = p_liga_jugador_id;

    -- 3) Email real dentro del club anfitrión
    IF v_liga_email IS NOT NULL
       AND btrim(v_liga_email) <> ''
       AND lower(btrim(v_liga_email)) NOT LIKE '%@padel.local' THEN
      SELECT rj.id
        INTO v_rj_id
      FROM public.riviera_jugadores rj
      WHERE rj.organizador_id = p_organizador_id
        AND rj.estado = 'activo'
        AND rj.email IS NOT NULL
        AND lower(btrim(rj.email)) = lower(btrim(v_liga_email))
      ORDER BY rj.created_at ASC
      LIMIT 1;
    END IF;

    -- 4) Nombre normalizado dentro del club anfitrión (mismo criterio que 0177)
    v_target_name := lower(btrim(COALESCE(NULLIF(p_nombre, ''), v_liga_nombre, '')));
    IF v_rj_id IS NULL AND v_target_name <> '' THEN
      SELECT rj.id
        INTO v_rj_id
      FROM public.riviera_jugadores rj
      WHERE rj.organizador_id = p_organizador_id
        AND rj.estado = 'activo'
        AND lower(btrim(rj.nombre)) = v_target_name
      ORDER BY rj.created_at ASC
      LIMIT 1;
    END IF;

    -- Enlazar legacy_liga_jugador_id de forma segura si quedó libre
    IF v_rj_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.riviera_jugadores existing
        WHERE existing.legacy_liga_jugador_id = p_liga_jugador_id
          AND existing.estado = 'activo'
      )
      INTO v_has_legacy_link;

      IF NOT v_has_legacy_link THEN
        UPDATE public.riviera_jugadores
           SET legacy_liga_jugador_id = p_liga_jugador_id,
               updated_at = now()
         WHERE id = v_rj_id
           AND legacy_liga_jugador_id IS NULL;
      END IF;
    END IF;
  END IF;

  IF v_rj_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- 5) Cedidos / multiclub: el rating canónico vive en el perfil origen
  SELECT opa.jugador_id
    INTO v_source_id
  FROM public.organizer_player_access opa
  WHERE opa.is_active = true
    AND opa.grantee_organizer_id = p_organizador_id
    AND (opa.local_jugador_id = v_rj_id OR opa.jugador_id = v_rj_id)
  ORDER BY opa.updated_at DESC NULLS LAST
  LIMIT 1;

  RETURN COALESCE(v_source_id, v_rj_id);
END;
$$;

CREATE OR REPLACE FUNCTION public._resolve_liga_partido_rating_outcome(
  p_score1 integer,
  p_score2 integer,
  p_set_scores jsonb,
  p_modalidad text,
  p_estado text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sets jsonb;
  v_set jsonb;
  v_s1 integer;
  v_s2 integer;
  v_sets_p1 integer := 0;
  v_sets_p2 integer := 0;
  v_stb jsonb;
  v_stb1 integer;
  v_stb2 integer;
BEGIN
  -- Excluir partidos pendientes o cancelados
  IF p_estado IS DISTINCT FROM 'completed' THEN
    RETURN NULL;
  END IF;

  -- Excluir walkovers administrativos
  IF p_set_scores IS NOT NULL
     AND lower(COALESCE(p_set_scores->>'wo', 'false')) = 'true' THEN
    RETURN NULL;
  END IF;

  -- Parejas fijas / playoffs con desglose por sets
  v_sets := CASE
    WHEN p_set_scores IS NOT NULL
         AND jsonb_typeof(p_set_scores->'sets') = 'array'
         AND jsonb_array_length(p_set_scores->'sets') > 0
      THEN p_set_scores->'sets'
    ELSE NULL
  END;

  IF v_sets IS NOT NULL THEN
    FOR v_set IN SELECT value FROM jsonb_array_elements(v_sets)
    LOOP
      v_s1 := NULLIF(btrim(COALESCE(v_set->>'p1', '')), '')::integer;
      v_s2 := NULLIF(btrim(COALESCE(v_set->>'p2', '')), '')::integer;
      IF v_s1 IS NOT NULL AND v_s2 IS NOT NULL THEN
        IF v_s1 > v_s2 THEN
          v_sets_p1 := v_sets_p1 + 1;
        ELSIF v_s2 > v_s1 THEN
          v_sets_p2 := v_sets_p2 + 1;
        END IF;
      END IF;
    END LOOP;

    IF v_sets_p1 > v_sets_p2 THEN
      RETURN 'a';
    ELSIF v_sets_p2 > v_sets_p1 THEN
      RETURN 'b';
    END IF;

    -- Playoffs: desempate en Súper Tie-Break manual si empataron en sets
    IF COALESCE(p_modalidad, '') = 'parejas_fijas_playoffs'
       AND jsonb_typeof(p_set_scores->'stb') = 'object' THEN
      v_stb := p_set_scores->'stb';
      v_stb1 := NULLIF(btrim(COALESCE(v_stb->>'p1', '')), '')::integer;
      v_stb2 := NULLIF(btrim(COALESCE(v_stb->>'p2', '')), '')::integer;
      IF v_stb1 IS NOT NULL AND v_stb2 IS NOT NULL AND v_stb1 <> v_stb2 THEN
        RETURN CASE WHEN v_stb1 > v_stb2 THEN 'a' ELSE 'b' END;
      END IF;
    END IF;
  END IF;

  -- Marcador simple por games / rounds (individual_rotativo, flex_league, fallback)
  IF p_score1 IS NULL OR p_score2 IS NULL OR p_score1 = p_score2 THEN
    RETURN NULL;
  END IF;

  RETURN CASE WHEN p_score1 > p_score2 THEN 'a' ELSE 'b' END;
END;
$$;

CREATE OR REPLACE FUNCTION public._aplicar_rating_partido_core(
  p_j1 uuid,
  p_j2 uuid,
  p_j3 uuid,
  p_j4 uuid,
  p_ganador text,
  p_modo_juego text,
  p_partido_ref text DEFAULT NULL,
  p_descripcion text DEFAULT NULL,
  p_fecha timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ids uuid[] := ARRAY[p_j1, p_j2, p_j3, p_j4];
  r record;
  ra numeric;
  rb numeric;
  ea numeric;
  eb numeric;
  sa numeric;
  sb numeric;
  k numeric;
  delta_a numeric;
  delta_b numeric;
  antes numeric;
  despues numeric;
  partidos int;
  fiab numeric;
  d numeric := 0.4;
  v_prev_row record;
  v_prev_ganador text;
  v_same_players boolean := false;
  v_hist_count int := 0;
  v_fecha timestamptz := COALESCE(p_fecha, now());
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(ids) u(id) WHERE id IS NULL) THEN
    RAISE EXCEPTION 'Los cuatro jugador_id son obligatorios';
  END IF;

  IF (SELECT count(DISTINCT x) FROM unnest(ids) x) <> 4 THEN
    RETURN;
  END IF;

  IF p_ganador IS NULL OR p_ganador NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'p_ganador debe ser ''a'' o ''b''';
  END IF;

  -- Idempotencia y reconciliación por partido_ref
  IF p_partido_ref IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_hist_count
    FROM public.rating_historial
    WHERE partido_ref = p_partido_ref;

    IF v_hist_count > 0 THEN
      SELECT delta, rating_antes, rating_despues
        INTO v_prev_row
      FROM public.rating_historial
      WHERE partido_ref = p_partido_ref
        AND jugador_id = p_j1
      LIMIT 1;

      SELECT (
        v_hist_count = 4
        AND NOT EXISTS (
          SELECT 1
          FROM public.rating_historial rh
          WHERE rh.partido_ref = p_partido_ref
            AND NOT (rh.jugador_id = ANY(ids))
        )
      )
      INTO v_same_players;

      IF FOUND AND v_same_players THEN
        v_prev_ganador := CASE
          WHEN v_prev_row.delta > 0 OR v_prev_row.rating_despues > v_prev_row.rating_antes THEN 'a'
          WHEN v_prev_row.delta < 0 OR v_prev_row.rating_despues < v_prev_row.rating_antes THEN 'b'
          ELSE NULL
        END;

        IF v_prev_ganador = p_ganador THEN
          RETURN;
        END IF;
      END IF;

      -- Resultado o integrantes cambiaron: revertir y recalcular
      PERFORM public._revert_rating_for_partido_ref(p_partido_ref);
    END IF;
  END IF;

  SELECT
    COALESCE(AVG(CASE WHEN id IN (p_j1, p_j2) THEN COALESCE(rating, 3.0) END), 3.0),
    COALESCE(AVG(CASE WHEN id IN (p_j3, p_j4) THEN COALESCE(rating, 3.0) END), 3.0)
  INTO ra, rb
  FROM public.riviera_jugadores
  WHERE id = ANY(ids);

  ea := 1.0 / (1.0 + power(10.0, (rb - ra) / d));
  eb := 1.0 - ea;

  IF p_ganador = 'a' THEN
    sa := 1.0;
    sb := 0.0;
  ELSE
    sa := 0.0;
    sb := 1.0;
  END IF;

  k := 0.10;
  delta_a := k * (sa - ea);
  delta_b := k * (sb - eb);

  FOR r IN
    SELECT id,
      COALESCE(rating, 3.0) AS rating,
      COALESCE(rating_partidos, 0) AS rating_partidos,
      COALESCE(rating_fiabilidad, 0.2) AS rating_fiabilidad
    FROM public.riviera_jugadores
    WHERE id = ANY(ids)
    ORDER BY array_position(ids, id)
  LOOP
    antes := r.rating;
    IF r.id IN (p_j1, p_j2) THEN
      despues := GREATEST(1.0, LEAST(7.0, antes + delta_a));
    ELSE
      despues := GREATEST(1.0, LEAST(7.0, antes + delta_b));
    END IF;

    partidos := r.rating_partidos + 1;
    fiab := LEAST(1.0, 0.2 + partidos * 0.04);

    UPDATE public.riviera_jugadores
    SET
      rating = ROUND(despues::numeric, 2),
      rating_partidos = partidos,
      rating_fiabilidad = ROUND(fiab::numeric, 2),
      updated_at = now()
    WHERE id = r.id;

    INSERT INTO public.rating_historial (
      jugador_id, fecha, rating_antes, rating_despues, delta,
      modo_juego, descripcion, partido_ref
    ) VALUES (
      r.id,
      v_fecha,
      ROUND(antes::numeric, 2),
      ROUND(despues::numeric, 2),
      ROUND((despues - antes)::numeric, 2),
      p_modo_juego,
      p_descripcion,
      p_partido_ref
    )
    ON CONFLICT (jugador_id, partido_ref) WHERE partido_ref IS NOT NULL DO NOTHING;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.aplicar_rating_partido(
  p_j1 uuid,
  p_j2 uuid,
  p_j3 uuid,
  p_j4 uuid,
  p_ganador text,
  p_modo_juego text,
  p_partido_ref text DEFAULT NULL,
  p_descripcion text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ids uuid[] := ARRAY[p_j1, p_j2, p_j3, p_j4];
  v_org uuid;
BEGIN
  PERFORM public._assert_rating_rpc_authenticated();

  IF EXISTS (SELECT 1 FROM unnest(ids) u(id) WHERE id IS NULL) THEN
    RAISE EXCEPTION 'Los cuatro jugador_id son obligatorios';
  END IF;

  FOR v_org IN
    SELECT DISTINCT organizador_id
    FROM public.riviera_jugadores
    WHERE id = ANY(ids)
  LOOP
    PERFORM public._assert_rating_rpc_organizador_caller(v_org);
  END LOOP;

  PERFORM public._aplicar_rating_partido_core(
    p_j1,
    p_j2,
    p_j3,
    p_j4,
    p_ganador,
    p_modo_juego,
    p_partido_ref,
    p_descripcion,
    NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_rating_for_liga_partido(
  p_partido_id uuid,
  p_use_match_fecha boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
  v_ganador text;
  v_j1 uuid;
  v_j2 uuid;
  v_j3 uuid;
  v_j4 uuid;
  v_modo text;
  v_desc text;
  v_fecha timestamptz;
BEGIN
  IF p_partido_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    lp.id,
    lp.estado,
    lp.ronda,
    lp.cancha,
    lp.hora_inicio,
    lp.score_pareja1,
    lp.score_pareja2,
    lp.set_scores,
    lp.created_at,
    lj.numero AS jornada_numero,
    lj.fecha AS jornada_fecha,
    l.id AS liga_id,
    l.nombre AS liga_nombre,
    l.modalidad::text AS modalidad,
    l.organizador_id,
    p1.jugador1_id AS p1_j1_id,
    p1.jugador2_id AS p1_j2_id,
    p2.jugador1_id AS p2_j1_id,
    p2.jugador2_id AS p2_j2_id,
    lj1.nombre AS p1_j1_nombre,
    lj2.nombre AS p1_j2_nombre,
    lj3.nombre AS p2_j1_nombre,
    lj4.nombre AS p2_j2_nombre
  INTO v_row
  FROM public.liga_partidos lp
  LEFT JOIN public.liga_jornadas lj ON lj.id = lp.jornada_id
  JOIN public.ligas l ON l.id = COALESCE(lj.liga_id, lp.liga_id)
  JOIN public.liga_jornada_parejas p1 ON p1.id = lp.pareja1_id
  JOIN public.liga_jornada_parejas p2 ON p2.id = lp.pareja2_id
  LEFT JOIN public.liga_jugadores lj1 ON lj1.id = p1.jugador1_id
  LEFT JOIN public.liga_jugadores lj2 ON lj2.id = p1.jugador2_id
  LEFT JOIN public.liga_jugadores lj3 ON lj3.id = p2.jugador1_id
  LEFT JOIN public.liga_jugadores lj4 ON lj4.id = p2.jugador2_id
  WHERE lp.id = p_partido_id;

  IF NOT FOUND OR v_row.organizador_id IS NULL THEN
    RETURN false;
  END IF;

  v_ganador := public._resolve_liga_partido_rating_outcome(
    v_row.score_pareja1,
    v_row.score_pareja2,
    v_row.set_scores,
    v_row.modalidad,
    v_row.estado
  );

  IF v_ganador IS NULL THEN
    PERFORM public._revert_rating_for_partido_ref('liga:' || p_partido_id::text);
    RETURN false;
  END IF;

  v_j1 := public._resolve_liga_rating_jugador_id(v_row.organizador_id, v_row.p1_j1_id, v_row.p1_j1_nombre);
  v_j2 := public._resolve_liga_rating_jugador_id(v_row.organizador_id, v_row.p1_j2_id, v_row.p1_j2_nombre);
  v_j3 := public._resolve_liga_rating_jugador_id(v_row.organizador_id, v_row.p2_j1_id, v_row.p2_j1_nombre);
  v_j4 := public._resolve_liga_rating_jugador_id(v_row.organizador_id, v_row.p2_j2_id, v_row.p2_j2_nombre);

  IF v_j1 IS NULL OR v_j2 IS NULL OR v_j3 IS NULL OR v_j4 IS NULL THEN
    RETURN false;
  END IF;

  IF (SELECT count(DISTINCT x) FROM unnest(ARRAY[v_j1, v_j2, v_j3, v_j4]) x) <> 4 THEN
    RETURN false;
  END IF;

  v_modo := CASE WHEN v_row.modalidad = 'flex_league' THEN 'flex_league' ELSE 'liga' END;
  v_desc := btrim(COALESCE(v_row.liga_nombre, 'Liga'))
    || CASE WHEN v_row.jornada_numero IS NOT NULL THEN ' · Jornada ' || v_row.jornada_numero::text ELSE '' END;

  IF p_use_match_fecha THEN
    v_fecha := COALESCE(
      (
        (v_row.jornada_fecha::timestamp
          + COALESCE(v_row.hora_inicio, time '19:00')
          + make_interval(mins => GREATEST(COALESCE(v_row.ronda, 1) - 1, 0) * 20))
        AT TIME ZONE 'America/Mexico_City'
      ),
      v_row.created_at,
      now()
    );
  ELSE
    v_fecha := now();
  END IF;

  PERFORM public._aplicar_rating_partido_core(
    v_j1,
    v_j2,
    v_j3,
    v_j4,
    v_ganador,
    v_modo,
    'liga:' || p_partido_id::text,
    v_desc,
    v_fecha
  );

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public._trg_liga_partidos_sync_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public._revert_rating_for_partido_ref('liga:' || OLD.id::text);
    RETURN OLD;
  END IF;

  PERFORM public._sync_rating_for_liga_partido(NEW.id, false);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_liga_partidos_sync_rating ON public.liga_partidos;
CREATE TRIGGER trg_liga_partidos_sync_rating
  AFTER INSERT OR UPDATE OF estado, score_pareja1, score_pareja2, set_scores OR DELETE
  ON public.liga_partidos
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_liga_partidos_sync_rating();

-- -----------------------------------------------------------------------------
-- Backfill cronologico 100% idempotente de encuentros de Liga ya finalizados
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.backfill_liga_ratings_chronological()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m record;
  v_reverted integer := 0;
  v_applied integer := 0;
  v_replayed_events integer := 0;
  v_replayed_players integer := 0;
  v_min_out_of_order_ts timestamptz := NULL;
  v_match_ts timestamptz;
  v_j1 uuid;
  v_j2 uuid;
  v_j3 uuid;
  v_j4 uuid;
  v_player_id uuid;
  v_base_rating numeric;
  v_base_partidos integer;
  v_base_fiab numeric;
  v_ev record;
  v_curr_rating numeric;
  v_curr_partidos integer;
  v_despues numeric;
  v_fiab numeric;
BEGIN
  -- 1) Limpiar cualquier liga:<id> que ya no sea elegible (p. ej. WO o reiniciado)
  FOR v_m IN
    SELECT lp.id
    FROM public.liga_partidos lp
    LEFT JOIN public.liga_jornadas lj ON lj.id = lp.jornada_id
    LEFT JOIN public.ligas l ON l.id = COALESCE(lj.liga_id, lp.liga_id)
    WHERE EXISTS (
      SELECT 1 FROM public.rating_historial rh
      WHERE rh.partido_ref = 'liga:' || lp.id::text
    )
    AND public._resolve_liga_partido_rating_outcome(
      lp.score_pareja1,
      lp.score_pareja2,
      lp.set_scores,
      l.modalidad::text,
      lp.estado
    ) IS NULL
  LOOP
    PERFORM public._revert_rating_for_partido_ref('liga:' || v_m.id::text);
    v_reverted := v_reverted + 1;
  END LOOP;

  CREATE TEMP TABLE IF NOT EXISTS _tmp_missing_liga_matches (
    partido_id uuid PRIMARY KEY,
    match_ts timestamptz NOT NULL,
    jornada_num integer NOT NULL,
    ronda integer NOT NULL,
    cancha integer NOT NULL,
    created_at timestamptz NOT NULL
  ) ON COMMIT DROP;
  TRUNCATE _tmp_missing_liga_matches;

  -- 2) Detectar partidos decididos de cualquier modalidad de Liga que aún faltan en rating_historial
  INSERT INTO _tmp_missing_liga_matches (partido_id, match_ts, jornada_num, ronda, cancha, created_at)
  SELECT
    lp.id,
    COALESCE(
      (
        (lj.fecha::timestamp
          + COALESCE(lp.hora_inicio, time '19:00')
          + make_interval(mins => GREATEST(COALESCE(lp.ronda, 1) - 1, 0) * 20))
        AT TIME ZONE 'America/Mexico_City'
      ),
      lp.created_at,
      now()
    ) AS match_ts,
    COALESCE(lj.numero, 0),
    COALESCE(lp.ronda, 0),
    COALESCE(lp.cancha, 0),
    lp.created_at
  FROM public.liga_partidos lp
  LEFT JOIN public.liga_jornadas lj ON lj.id = lp.jornada_id
  JOIN public.ligas l ON l.id = COALESCE(lj.liga_id, lp.liga_id)
  WHERE public._resolve_liga_partido_rating_outcome(
      lp.score_pareja1,
      lp.score_pareja2,
      lp.set_scores,
      l.modalidad::text,
      lp.estado
    ) IS NOT NULL
    AND (
      SELECT COUNT(*) FROM public.rating_historial rh
      WHERE rh.partido_ref = 'liga:' || lp.id::text
    ) < 4
  ORDER BY match_ts ASC, COALESCE(lj.numero, 0) ASC, COALESCE(lp.ronda, 0) ASC, COALESCE(lp.cancha, 0) ASC, lp.created_at ASC, lp.id ASC;

  IF NOT EXISTS (SELECT 1 FROM _tmp_missing_liga_matches) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'applied', 0,
      'reverted', v_reverted,
      'replayed_events', 0,
      'replayed_players', 0
    );
  END IF;

  -- 3) Snapshot pre-backfill de jugadores sin historial previo para preservar rating semilla
  CREATE TEMP TABLE IF NOT EXISTS _tmp_pre_backfill_players (
    jugador_id uuid PRIMARY KEY,
    pre_rating numeric NOT NULL,
    pre_partidos integer NOT NULL,
    had_hist boolean NOT NULL
  ) ON COMMIT DROP;
  TRUNCATE _tmp_pre_backfill_players;

  INSERT INTO _tmp_pre_backfill_players (jugador_id, pre_rating, pre_partidos, had_hist)
  SELECT
    rj.id,
    COALESCE(rj.rating, 3.0),
    COALESCE(rj.rating_partidos, 0),
    EXISTS (SELECT 1 FROM public.rating_historial rh WHERE rh.jugador_id = rj.id)
  FROM public.riviera_jugadores rj;

  -- 4) Verificar si algún partido faltante es anterior a entradas ya existentes de sus jugadores
  FOR v_m IN
    SELECT
      m.partido_id,
      m.match_ts,
      l.organizador_id,
      p1.jugador1_id AS p1_j1_id,
      p1.jugador2_id AS p1_j2_id,
      p2.jugador1_id AS p2_j1_id,
      p2.jugador2_id AS p2_j2_id,
      lj1.nombre AS p1_j1_nombre,
      lj2.nombre AS p1_j2_nombre,
      lj3.nombre AS p2_j1_nombre,
      lj4.nombre AS p2_j2_nombre
    FROM _tmp_missing_liga_matches m
    JOIN public.liga_partidos lp ON lp.id = m.partido_id
    LEFT JOIN public.liga_jornadas lj ON lj.id = lp.jornada_id
    JOIN public.ligas l ON l.id = COALESCE(lj.liga_id, lp.liga_id)
    JOIN public.liga_jornada_parejas p1 ON p1.id = lp.pareja1_id
    JOIN public.liga_jornada_parejas p2 ON p2.id = lp.pareja2_id
    LEFT JOIN public.liga_jugadores lj1 ON lj1.id = p1.jugador1_id
    LEFT JOIN public.liga_jugadores lj2 ON lj2.id = p1.jugador2_id
    LEFT JOIN public.liga_jugadores lj3 ON lj3.id = p2.jugador1_id
    LEFT JOIN public.liga_jugadores lj4 ON lj4.id = p2.jugador2_id
    ORDER BY m.match_ts ASC, m.jornada_num ASC, m.ronda ASC, m.cancha ASC, m.created_at ASC, m.partido_id ASC
  LOOP
    v_match_ts := v_m.match_ts;
    v_j1 := public._resolve_liga_rating_jugador_id(v_m.organizador_id, v_m.p1_j1_id, v_m.p1_j1_nombre);
    v_j2 := public._resolve_liga_rating_jugador_id(v_m.organizador_id, v_m.p1_j2_id, v_m.p1_j2_nombre);
    v_j3 := public._resolve_liga_rating_jugador_id(v_m.organizador_id, v_m.p2_j1_id, v_m.p2_j1_nombre);
    v_j4 := public._resolve_liga_rating_jugador_id(v_m.organizador_id, v_m.p2_j2_id, v_m.p2_j2_nombre);

    IF v_j1 IS NOT NULL AND v_j2 IS NOT NULL AND v_j3 IS NOT NULL AND v_j4 IS NOT NULL THEN
      IF EXISTS (
        SELECT 1
        FROM public.rating_historial rh
        WHERE rh.jugador_id = ANY(ARRAY[v_j1, v_j2, v_j3, v_j4])
          AND rh.fecha > v_match_ts
      ) THEN
        IF v_min_out_of_order_ts IS NULL OR v_match_ts < v_min_out_of_order_ts THEN
          v_min_out_of_order_ts := v_match_ts;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- 4) Insertar/aplicar en orden cronológico todos los partidos de liga faltantes
  FOR v_m IN
    SELECT partido_id
    FROM _tmp_missing_liga_matches
    ORDER BY match_ts ASC, jornada_num ASC, ronda ASC, cancha ASC, created_at ASC, partido_id ASC
  LOOP
    IF public._sync_rating_for_liga_partido(v_m.partido_id, true) THEN
      v_applied := v_applied + 1;
    END IF;
  END LOOP;

  -- 5) Si hubo partidos de liga anteriores a eventos ya existentes en rating_historial,
  --    re-simular en orden cronológico exacto a partir de v_min_out_of_order_ts.
  IF v_min_out_of_order_ts IS NOT NULL AND v_applied > 0 THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_replay_players (
      jugador_id uuid PRIMARY KEY,
      base_rating numeric NOT NULL,
      base_partidos integer NOT NULL
    ) ON COMMIT DROP;
    TRUNCATE _tmp_replay_players;

    CREATE TEMP TABLE IF NOT EXISTS _tmp_replay_events (
      seq bigserial PRIMARY KEY,
      event_ts timestamptz NOT NULL,
      partido_ref text,
      single_row_id uuid,
      jugador_id uuid,
      j1 uuid,
      j2 uuid,
      j3 uuid,
      j4 uuid,
      ganador text,
      modo_juego text NOT NULL,
      descripcion text,
      manual_delta numeric
    ) ON COMMIT DROP;
    TRUNCATE _tmp_replay_events;

    INSERT INTO _tmp_replay_players (jugador_id, base_rating, base_partidos)
    SELECT DISTINCT
      rh.jugador_id,
      3.0,
      0
    FROM public.rating_historial rh
    WHERE rh.fecha >= v_min_out_of_order_ts;

    SELECT COUNT(*)::int INTO v_replayed_players FROM _tmp_replay_players;

    -- Baseline exacto previo a v_min_out_of_order_ts para cada jugador involucrado
    FOR v_player_id IN SELECT jugador_id FROM _tmp_replay_players
    LOOP
      SELECT COUNT(*)::int
        INTO v_base_partidos
      FROM public.rating_historial rh
      WHERE rh.jugador_id = v_player_id
        AND rh.fecha < v_min_out_of_order_ts;

      IF v_base_partidos > 0 THEN
        SELECT COALESCE(rh.rating_despues, 3.0)
          INTO v_base_rating
        FROM public.rating_historial rh
        WHERE rh.jugador_id = v_player_id
          AND rh.fecha < v_min_out_of_order_ts
        ORDER BY rh.fecha DESC, rh.id DESC
        LIMIT 1;
      ELSE
        SELECT CASE
          WHEN pre.had_hist THEN COALESCE(
            (
              SELECT rh.rating_antes
              FROM public.rating_historial rh
              WHERE rh.jugador_id = v_player_id
                AND rh.fecha >= v_min_out_of_order_ts
                AND COALESCE(rh.partido_ref, '') NOT IN (
                  SELECT 'liga:' || m.partido_id::text FROM _tmp_missing_liga_matches m
                )
              ORDER BY rh.fecha ASC, rh.id ASC
              LIMIT 1
            ),
            pre.pre_rating,
            3.0
          )
          ELSE COALESCE(pre.pre_rating, 3.0)
        END,
        CASE WHEN pre.had_hist THEN 0 ELSE COALESCE(pre.pre_partidos, 0) END
        INTO v_base_rating, v_base_partidos
        FROM _tmp_pre_backfill_players pre
        WHERE pre.jugador_id = v_player_id;

        v_base_rating := COALESCE(v_base_rating, 3.0);
        v_base_partidos := COALESCE(v_base_partidos, 0);
      END IF;

      UPDATE _tmp_replay_players
         SET base_rating = COALESCE(v_base_rating, 3.0),
             base_partidos = v_base_partidos
       WHERE jugador_id = v_player_id;
    END LOOP;

    -- Capturar partidos completos (4 jugadores con ganador claro) para re-simular ELO
    WITH grouped_refs AS (
      SELECT
        rh.partido_ref,
        MIN(rh.fecha) AS event_ts,
        MAX(rh.modo_juego) AS modo_juego,
        MAX(rh.descripcion) AS descripcion,
        ARRAY_AGG(rh.jugador_id ORDER BY rh.id) FILTER (
          WHERE rh.delta > 0 OR rh.rating_despues > rh.rating_antes
        ) AS winners,
        ARRAY_AGG(rh.jugador_id ORDER BY rh.id) FILTER (
          WHERE rh.delta < 0 OR rh.rating_despues < rh.rating_antes
        ) AS losers,
        COUNT(*) AS cnt
      FROM public.rating_historial rh
      WHERE rh.fecha >= v_min_out_of_order_ts
        AND rh.partido_ref IS NOT NULL
      GROUP BY rh.partido_ref
    )
    INSERT INTO _tmp_replay_events (
      event_ts, partido_ref, j1, j2, j3, j4, ganador, modo_juego, descripcion
    )
    SELECT
      g.event_ts,
      g.partido_ref,
      g.winners[1],
      g.winners[2],
      g.losers[1],
      g.losers[2],
      'a',
      g.modo_juego,
      g.descripcion
    FROM grouped_refs g
    WHERE g.cnt = 4
      AND array_length(g.winners, 1) = 2
      AND array_length(g.losers, 1) = 2
    ORDER BY g.event_ts ASC, g.partido_ref ASC;

    -- Capturar filas sueltas / manuales / parciales que no pertenecen a un grupo de 4
    INSERT INTO _tmp_replay_events (
      event_ts, partido_ref, single_row_id, jugador_id, modo_juego, descripcion, manual_delta
    )
    SELECT
      rh.fecha,
      rh.partido_ref,
      rh.id,
      rh.jugador_id,
      rh.modo_juego,
      rh.descripcion,
      rh.delta
    FROM public.rating_historial rh
    WHERE rh.fecha >= v_min_out_of_order_ts
      AND (
        rh.partido_ref IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM _tmp_replay_events e WHERE e.partido_ref = rh.partido_ref
        )
      )
    ORDER BY rh.fecha ASC, rh.id ASC;

    -- Borrar filas del rango a re-simular y restablecer jugadores a su baseline
    DELETE FROM public.rating_historial rh
    WHERE rh.fecha >= v_min_out_of_order_ts
       OR rh.partido_ref IN (
         SELECT e.partido_ref FROM _tmp_replay_events e WHERE e.partido_ref IS NOT NULL
       );

    FOR v_player_id, v_base_rating, v_base_partidos IN
      SELECT jugador_id, base_rating, base_partidos FROM _tmp_replay_players
    LOOP
      v_base_fiab := LEAST(1.0, 0.2 + v_base_partidos * 0.04);
      UPDATE public.riviera_jugadores
         SET rating = ROUND(v_base_rating::numeric, 2),
             rating_partidos = v_base_partidos,
             rating_fiabilidad = ROUND(v_base_fiab::numeric, 2),
             updated_at = now()
       WHERE id = v_player_id;
    END LOOP;

    -- Re-aplicar cada evento en orden cronológico estricto
    FOR v_ev IN
      SELECT *
      FROM _tmp_replay_events
      ORDER BY event_ts ASC, COALESCE(partido_ref, single_row_id::text) ASC, seq ASC
    LOOP
      IF v_ev.j1 IS NOT NULL THEN
        PERFORM public._aplicar_rating_partido_core(
          v_ev.j1,
          v_ev.j2,
          v_ev.j3,
          v_ev.j4,
          v_ev.ganador,
          v_ev.modo_juego,
          v_ev.partido_ref,
          v_ev.descripcion,
          v_ev.event_ts
        );
      ELSIF v_ev.jugador_id IS NOT NULL THEN
        SELECT COALESCE(rating, 3.0), COALESCE(rating_partidos, 0)
          INTO v_curr_rating, v_curr_partidos
        FROM public.riviera_jugadores
        WHERE id = v_ev.jugador_id;

        v_despues := GREATEST(1.0, LEAST(7.0, v_curr_rating + COALESCE(v_ev.manual_delta, 0)));
        v_curr_partidos := v_curr_partidos + 1;
        v_fiab := LEAST(1.0, 0.2 + v_curr_partidos * 0.04);

        UPDATE public.riviera_jugadores
           SET rating = ROUND(v_despues::numeric, 2),
               rating_partidos = v_curr_partidos,
               rating_fiabilidad = ROUND(v_fiab::numeric, 2),
               updated_at = now()
         WHERE id = v_ev.jugador_id;

        INSERT INTO public.rating_historial (
          jugador_id, fecha, rating_antes, rating_despues, delta,
          modo_juego, descripcion, partido_ref
        ) VALUES (
          v_ev.jugador_id,
          v_ev.event_ts,
          ROUND(v_curr_rating::numeric, 2),
          ROUND(v_despues::numeric, 2),
          ROUND((v_despues - v_curr_rating)::numeric, 2),
          v_ev.modo_juego,
          v_ev.descripcion,
          v_ev.partido_ref
        )
        ON CONFLICT (jugador_id, partido_ref) WHERE partido_ref IS NOT NULL DO NOTHING;
      END IF;
      v_replayed_events := v_replayed_events + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'applied', v_applied,
    'reverted', v_reverted,
    'replayed_events', v_replayed_events,
    'replayed_players', v_replayed_players
  );
END;
$$;

-- Permisos estrictos (el backfill / helpers son solo internos o service_role;
-- aplicar_rating_partido conserva GRANT EXECUTE TO authenticated con guards).
REVOKE ALL ON FUNCTION public._resolve_liga_rating_jugador_id(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._resolve_liga_partido_rating_outcome(integer, integer, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._aplicar_rating_partido_core(uuid, uuid, uuid, uuid, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._sync_rating_for_liga_partido(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._trg_liga_partidos_sync_rating() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.backfill_liga_ratings_chronological() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.aplicar_rating_partido(uuid, uuid, uuid, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aplicar_rating_partido(uuid, uuid, uuid, uuid, text, text, text, text) TO authenticated;

-- Ejecutar backfill retroactivo idempotente al aplicar la migración
DO $backfill$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.backfill_liga_ratings_chronological();
  RAISE NOTICE '0178 backfill liga ratings: %', v_res;
END;
$backfill$;

NOTIFY pgrst, 'reload schema';
