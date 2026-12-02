-- 0152 — Resumen público del ranking interno (podio + tabla) en 1 RPC.
-- Misma semántica de puntos que _riviera_ranking_interno_scored_roster /
-- riviera_ranking_posicion_jugador_por_organizador (carrera@host + grants).
-- Incluye identidad visual y Riviera ID para no disparar N+1 en el cliente.
-- Aditivo. Sin DROP/DELETE/UPDATE de datos de negocio.

CREATE OR REPLACE FUNCTION public.riviera_ranking_interno_resumen_por_organizador(
  p_organizador_id uuid,
  p_categoria text DEFAULT NULL,
  p_genero text DEFAULT 'M'
)
RETURNS TABLE (
  id uuid,
  organizador_id uuid,
  nombre text,
  slug text,
  foto_url text,
  categoria text,
  genero text,
  pais_codigo text,
  club text,
  estado text,
  visible_publico boolean,
  suma_ranking boolean,
  rating numeric,
  rating_partidos integer,
  rating_fiabilidad numeric,
  created_at timestamptz,
  updated_at timestamptz,
  puntos_totales integer,
  riviera_id text,
  source_jugador_id uuid,
  concedido boolean,
  posicion integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH scored AS (
    SELECT *
    FROM public._riviera_ranking_interno_scored_roster(
      p_organizador_id,
      p_categoria,
      p_genero
    )
  ),
  ranked AS (
    SELECT
      s.jugador_id,
      s.nombre AS scored_nombre,
      s.puntos,
      RANK() OVER (ORDER BY s.puntos DESC)::integer AS posicion
    FROM scored s
  ),
  grant_meta AS (
    SELECT
      opa.jugador_id AS source_jugador_id,
      opa.local_jugador_id,
      opa.local_display_name,
      opa.local_category
    FROM public.organizer_player_access opa
    WHERE opa.grantee_organizer_id = p_organizador_id
      AND opa.is_active = true
  )
  SELECT
    r.jugador_id AS id,
    COALESCE(rj.organizador_id, p_organizador_id) AS organizador_id,
    COALESCE(
      NULLIF(TRIM(gm.local_display_name), ''),
      NULLIF(TRIM(r.scored_nombre), ''),
      NULLIF(TRIM(rj.nombre), ''),
      'Jugador'
    ) AS nombre,
    COALESCE(rj.slug, r.jugador_id::text) AS slug,
    rj.foto_url,
    COALESCE(
      NULLIF(TRIM(gm.local_category), ''),
      rj.categoria,
      COALESCE(p_categoria, 'open')
    ) AS categoria,
    rj.genero,
    rj.pais_codigo,
    rj.club,
    COALESCE(rj.estado, 'activo') AS estado,
    COALESCE(rj.visible_publico, false) AS visible_publico,
    COALESCE(rj.suma_ranking, true) AS suma_ranking,
    rj.rating,
    COALESCE(rj.rating_partidos, 0)::integer AS rating_partidos,
    rj.rating_fiabilidad,
    COALESCE(rj.created_at, now()) AS created_at,
    COALESCE(rj.updated_at, now()) AS updated_at,
    r.puntos AS puntos_totales,
    COALESCE(ident.riviera_id, ident_link.riviera_id) AS riviera_id,
    COALESCE(gm.source_jugador_id, gm_by_source.source_jugador_id) AS source_jugador_id,
    (
      gm.source_jugador_id IS NOT NULL
      OR gm_by_source.source_jugador_id IS NOT NULL
      OR rj.organizador_id IS DISTINCT FROM p_organizador_id
    ) AS concedido,
    r.posicion
  FROM ranked r
  LEFT JOIN public.riviera_jugadores rj
    ON rj.id = r.jugador_id
  LEFT JOIN grant_meta gm
    ON gm.local_jugador_id = r.jugador_id
  LEFT JOIN grant_meta gm_by_source
    ON gm_by_source.source_jugador_id = r.jugador_id
   AND gm_by_source.local_jugador_id IS NULL
  LEFT JOIN public.riviera_official_player_identity ident
    ON ident.canonical_riviera_jugador_id = r.jugador_id
  LEFT JOIN LATERAL (
    SELECT i.riviera_id
    FROM public.riviera_official_player_profile_link l
    JOIN public.riviera_official_player_identity i
      ON i.official_player_key = l.official_player_key
    WHERE l.riviera_jugador_id = r.jugador_id
      AND i.riviera_id IS NOT NULL
    LIMIT 1
  ) ident_link ON true
  ORDER BY r.posicion ASC, nombre ASC;
$$;

COMMENT ON FUNCTION public.riviera_ranking_interno_resumen_por_organizador(uuid, text, text) IS
  'Resumen 1-RPC del ranking interno (carrera@host + grants + Riviera ID). Alimenta podio/tabla sin N+1.';

GRANT EXECUTE ON FUNCTION public.riviera_ranking_interno_resumen_por_organizador(uuid, text, text)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
