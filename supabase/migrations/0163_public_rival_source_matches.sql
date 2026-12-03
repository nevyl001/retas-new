-- Lectura pública de cruces desde tablas de origen (bypass RLS con SECURITY DEFINER).

CREATE OR REPLACE FUNCTION public.list_public_rival_source_matches(p_jugador_id uuid)
RETURNS TABLE(
  match_key text,
  rival_jugador_id uuid,
  outcome text,
  match_date text,
  event_name text,
  event_type text,
  score text,
  round_label text,
  club_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_my_jugador uuid[];
  v_my_legacy uuid[];
  v_my_liga uuid[];
BEGIN
  IF p_jugador_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    array_agg(DISTINCT lp.jugador_id),
    array_agg(DISTINCT lp.legacy_player_id) FILTER (WHERE lp.legacy_player_id IS NOT NULL),
    array_agg(DISTINCT lp.legacy_liga_jugador_id) FILTER (WHERE lp.legacy_liga_jugador_id IS NOT NULL)
  INTO v_my_jugador, v_my_legacy, v_my_liga
  FROM public.list_linked_riviera_jugador_profiles(p_jugador_id) lp;

  v_my_jugador := COALESCE(v_my_jugador, ARRAY[p_jugador_id]);
  v_my_legacy := COALESCE(v_my_legacy, ARRAY[]::uuid[]);
  v_my_liga := COALESCE(v_my_liga, ARRAY[]::uuid[]);

  -- Liga
  RETURN QUERY
  WITH my_parejas AS (
    SELECT p.id, p.jugador1_id, p.jugador2_id, p.jornada_id
    FROM public.liga_jornada_parejas p
    WHERE p.jugador1_id = ANY (v_my_liga) OR p.jugador2_id = ANY (v_my_liga)
  ),
  partidos AS (
    SELECT
      lp.id AS partido_id,
      lp.pareja1_id,
      lp.pareja2_id,
      lp.score_pareja1,
      lp.score_pareja2,
      lp.ronda,
      lp.jornada_id,
      j.fecha,
      j.numero AS jornada_numero
    FROM public.liga_partidos lp
    LEFT JOIN public.liga_jornadas j ON j.id = lp.jornada_id
    WHERE lp.estado = 'completed'
      AND (lp.pareja1_id IN (SELECT id FROM my_parejas)
        OR lp.pareja2_id IN (SELECT id FROM my_parejas))
  ),
  sides AS (
    SELECT
      pt.*,
      p1.jugador1_id AS p1j1,
      p1.jugador2_id AS p1j2,
      p2.jugador1_id AS p2j1,
      p2.jugador2_id AS p2j2,
      (p1.jugador1_id = ANY (v_my_liga) OR p1.jugador2_id = ANY (v_my_liga)) AS in1,
      (p2.jugador1_id = ANY (v_my_liga) OR p2.jugador2_id = ANY (v_my_liga)) AS in2
    FROM partidos pt
    JOIN public.liga_jornada_parejas p1 ON p1.id = pt.pareja1_id
    JOIN public.liga_jornada_parejas p2 ON p2.id = pt.pareja2_id
  ),
  expanded AS (
    SELECT
      s.partido_id,
      s.fecha,
      s.jornada_numero,
      s.ronda,
      CASE
        WHEN s.in1 AND NOT s.in2 THEN s.score_pareja1
        WHEN s.in2 AND NOT s.in1 THEN s.score_pareja2
        ELSE NULL
      END AS my_score,
      CASE
        WHEN s.in1 AND NOT s.in2 THEN s.score_pareja2
        WHEN s.in2 AND NOT s.in1 THEN s.score_pareja1
        ELSE NULL
      END AS opp_score,
      CASE
        WHEN s.in1 AND NOT s.in2 THEN ARRAY[s.p2j1, s.p2j2]
        WHEN s.in2 AND NOT s.in1 THEN ARRAY[s.p1j1, s.p1j2]
        ELSE ARRAY[]::uuid[]
      END AS opp_liga_ids
    FROM sides s
    WHERE (s.in1 AND NOT s.in2) OR (s.in2 AND NOT s.in1)
  )
  SELECT
    'liga:' || e.partido_id::text || ':' || rj.id::text,
    rj.id,
    CASE
      WHEN e.my_score > e.opp_score THEN 'win'
      WHEN e.my_score < e.opp_score THEN 'loss'
      ELSE 'draw'
    END,
    COALESCE(e.fecha::text, NULL),
    COALESCE('Liga · Jornada ' || e.jornada_numero::text, 'Liga'),
    'liga',
    COALESCE(e.my_score::text, '0') || '-' || COALESCE(e.opp_score::text, '0'),
    CASE WHEN e.ronda IS NOT NULL THEN 'Ronda ' || e.ronda::text ELSE NULL END,
    NULL::text
  FROM expanded e
  CROSS JOIN LATERAL unnest(e.opp_liga_ids) AS opp(liga_id)
  JOIN public.riviera_jugadores rj
    ON rj.legacy_liga_jugador_id = opp.liga_id
  WHERE e.my_score IS NOT NULL
    AND NOT (COALESCE(e.my_score, 0) = 0 AND COALESCE(e.opp_score, 0) = 0)
    AND rj.id IS NOT NULL
    AND NOT (rj.id = ANY (v_my_jugador));

  -- Matches / reta
  RETURN QUERY
  WITH my_pairs AS (
    SELECT p.id
    FROM public.pairs p
    WHERE p.player1_id = ANY (v_my_legacy) OR p.player2_id = ANY (v_my_legacy)
  ),
  finished AS (
    SELECT m.*
    FROM public.matches m
    WHERE m.status = 'finished'
      AND (m.pair1_id IN (SELECT id FROM my_pairs) OR m.pair2_id IN (SELECT id FROM my_pairs))
  ),
  scored AS (
    SELECT
      f.id AS match_id,
      f.pair1_id,
      f.pair2_id,
      f.created_at,
      (f.pair1_id IN (SELECT id FROM my_pairs)) AS in1,
      COALESCE(
        (
          SELECT SUM(CASE WHEN f.pair1_id IN (SELECT id FROM my_pairs) THEN g.pair1_games ELSE g.pair2_games END)
          FROM public.games g WHERE g.match_id = f.id
        ),
        CASE WHEN f.pair1_id IN (SELECT id FROM my_pairs) THEN f.pair1_score ELSE f.pair2_score END
      ) AS my_score,
      COALESCE(
        (
          SELECT SUM(CASE WHEN f.pair1_id IN (SELECT id FROM my_pairs) THEN g.pair2_games ELSE g.pair1_games END)
          FROM public.games g WHERE g.match_id = f.id
        ),
        CASE WHEN f.pair1_id IN (SELECT id FROM my_pairs) THEN f.pair2_score ELSE f.pair1_score END
      ) AS opp_score
    FROM finished f
  )
  SELECT
    'match:' || s.match_id::text || ':' || rj.id::text,
    rj.id,
    CASE
      WHEN s.my_score > s.opp_score THEN 'win'
      WHEN s.my_score < s.opp_score THEN 'loss'
      ELSE 'draw'
    END,
    LEFT(s.created_at::text, 10),
    'Reta / Torneo',
    'reta',
    COALESCE(s.my_score::text, '0') || '-' || COALESCE(s.opp_score::text, '0'),
    NULL::text,
    NULL::text
  FROM scored s
  JOIN public.pairs opp
    ON opp.id = CASE WHEN s.in1 THEN s.pair2_id ELSE s.pair1_id END
  JOIN public.riviera_jugadores rj
    ON rj.legacy_player_id IN (opp.player1_id, opp.player2_id)
  WHERE NOT (COALESCE(s.my_score, 0) = 0 AND COALESCE(s.opp_score, 0) = 0)
    AND NOT (rj.id = ANY (v_my_jugador));

  -- Duelo 2v2
  RETURN QUERY
  SELECT
    'duelo:' || d.id::text || ':' || opp_id::text,
    opp_id,
    CASE
      WHEN d.ganador IN ('a', 'b') THEN
        CASE
          WHEN (d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador))
            THEN CASE WHEN d.ganador = 'a' THEN 'win' ELSE 'loss' END
          ELSE CASE WHEN d.ganador = 'b' THEN 'win' ELSE 'loss' END
        END
      ELSE
        CASE
          WHEN (
            CASE
              WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
              THEN d.sets_pareja_a ELSE d.sets_pareja_b
            END
          ) > (
            CASE
              WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
              THEN d.sets_pareja_b ELSE d.sets_pareja_a
            END
          ) THEN 'win'
          WHEN (
            CASE
              WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
              THEN d.sets_pareja_a ELSE d.sets_pareja_b
            END
          ) < (
            CASE
              WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
              THEN d.sets_pareja_b ELSE d.sets_pareja_a
            END
          ) THEN 'loss'
          ELSE 'draw'
        END
    END,
    LEFT(COALESCE(d.finalizado_at, d.created_at)::text, 10),
    COALESCE(d.nombre, 'Duelo 2v2'),
    'duelo_2v2',
    (
      CASE
        WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
        THEN d.sets_pareja_a ELSE d.sets_pareja_b
      END
    )::text
    || '-' ||
    (
      CASE
        WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
        THEN d.sets_pareja_b ELSE d.sets_pareja_a
      END
    )::text,
    'Duelo',
    d.lugar
  FROM public.duelos_2v2 d
  CROSS JOIN LATERAL (
    SELECT unnest(
      CASE
        WHEN d.pareja_a_j1_id = ANY (v_my_jugador) OR d.pareja_a_j2_id = ANY (v_my_jugador)
        THEN ARRAY[d.pareja_b_j1_id, d.pareja_b_j2_id]
        WHEN d.pareja_b_j1_id = ANY (v_my_jugador) OR d.pareja_b_j2_id = ANY (v_my_jugador)
        THEN ARRAY[d.pareja_a_j1_id, d.pareja_a_j2_id]
        ELSE ARRAY[]::uuid[]
      END
    ) AS opp_id
  ) opp
  WHERE d.estado = 'finalizado'
    AND opp.opp_id IS NOT NULL
    AND NOT (opp.opp_id = ANY (v_my_jugador));
END;
$function$;

REVOKE ALL ON FUNCTION public.list_public_rival_source_matches(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_public_rival_source_matches(uuid) TO anon, authenticated;

COMMENT ON FUNCTION public.list_public_rival_source_matches(uuid) IS
  'Cruces individuales desde liga/reta/duelo para la ficha pública, sin exponer tablas con RLS.';
