-- Fechas civiles en el historial público (legacy) y mapa de identidad para rivalidades.
-- jp.fecha::timestamptz convierte YYYY-MM-DD a medianoche UTC y en México se ve el día anterior.
-- Las jornadas ya usan liga_jornadas.fecha; este cambio alinea el resto de actividades date-only.

CREATE OR REPLACE FUNCTION public.riviera_public_activity_at(
  p_fecha date,
  p_created_at timestamptz,
  p_metadata jsonb DEFAULT NULL
)
RETURNS text
LANGUAGE sql
STABLE
AS $function$
  -- Preferir el día civil persistido. evento_en solo si no hay fecha date
  -- (un instante real con hora). No usar medianoche UTC de un YYYY-MM-DD.
  SELECT COALESCE(
    CASE WHEN p_fecha IS NOT NULL THEN p_fecha::text ELSE NULL END,
    CASE
      WHEN COALESCE(p_metadata->>'evento_en', '') ~ '^\d{4}-\d{2}-\d{2}$'
      THEN btrim(p_metadata->>'evento_en')
      WHEN COALESCE(p_metadata->>'evento_en', '') ~ 'T'
      THEN btrim(p_metadata->>'evento_en')
      ELSE NULL
    END,
    p_created_at::text
  );
$function$;

COMMENT ON FUNCTION public.riviera_public_activity_at(date, timestamptz, jsonb) IS
  'Día o instante de actividad pública. Una fecha date se entrega como YYYY-MM-DD sin pasar por UTC.';

CREATE OR REPLACE FUNCTION public.list_public_rival_identity_map(p_jugador_ids uuid[])
RETURNS TABLE(
  jugador_id uuid,
  official_player_key uuid,
  public_riviera_id text,
  canonical_jugador_id uuid,
  is_public_visible boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    rj.id AS jugador_id,
    public.resolve_official_player_key_for_jugador(rj.id) AS official_player_key,
    public.get_public_riviera_id_for_jugador(rj.id) AS public_riviera_id,
    COALESCE(
      (
        SELECT ids.riviera_jugador_id
        FROM public._riviera_official_jugador_ids_for_key(
          public.resolve_official_player_key_for_jugador(rj.id)
        ) AS ids
        WHERE public.is_jugador_visible_sitio_oficial(ids.riviera_jugador_id)
        ORDER BY
          (ids.riviera_jugador_id = rj.id) DESC,
          ids.riviera_jugador_id
        LIMIT 1
      ),
      CASE
        WHEN public.is_jugador_visible_sitio_oficial(rj.id) THEN rj.id
        ELSE (
          SELECT ids.riviera_jugador_id
          FROM public._riviera_official_jugador_ids_for_key(
            public.resolve_official_player_key_for_jugador(rj.id)
          ) AS ids
          ORDER BY ids.riviera_jugador_id
          LIMIT 1
        )
      END
    ) AS canonical_jugador_id,
    public.is_jugador_visible_sitio_oficial(rj.id) AS is_public_visible
  FROM public.riviera_jugadores rj
  WHERE rj.id = ANY(p_jugador_ids);
$function$;

REVOKE ALL ON FUNCTION public.list_public_rival_identity_map(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_public_rival_identity_map(uuid[]) TO anon, authenticated;

COMMENT ON FUNCTION public.list_public_rival_identity_map(uuid[]) IS
  'Resuelve la identidad oficial de rivales para consolidar homónimos en la ficha pública.';

-- Parche del perfil público: fechas civiles en rama legacy (jp.fecha).
CREATE OR REPLACE FUNCTION public.get_riviera_oficial_jugador_public_profile(p_jugador_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_jugador record;
  v_puntos integer;
  v_pos integer;
  v_historial jsonb;
BEGIN
  IF p_jugador_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT public.is_jugador_visible_sitio_oficial(p_jugador_id) THEN
    RETURN NULL;
  END IF;

  SELECT rj.*
  INTO v_jugador
  FROM public.riviera_jugadores rj
  WHERE rj.id = p_jugador_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_puntos := public.riviera_official_display_puntos_for_jugador(p_jugador_id);
  v_pos := public.riviera_official_ranking_posicion_for_jugador(
    p_jugador_id,
    v_jugador.organizador_id,
    v_jugador.categoria,
    COALESCE(v_jugador.genero, 'M')
  );

  SELECT COALESCE(
    (
      SELECT jsonb_agg(dedup.entry ORDER BY dedup.sort_at DESC)
      FROM (
        SELECT DISTINCT ON (
          raw_row.event_type,
          raw_row.event_id,
          COALESCE(raw_row.subtipo, '')
        )
          raw_row.entry,
          raw_row.sort_at
        FROM (
          SELECT
            row.event_type AS event_type,
            row.event_id::text AS event_id,
            COALESCE(
              NULLIF(jp.metadata->>'subtipo', ''),
              NULLIF(row.metadata->>'subtipo', ''),
              ''
            ) AS subtipo,
            1 AS source_rank,
            CASE
              WHEN jsonb_typeof(COALESCE(jp.metadata->'partidos_detalle', row.metadata->'partidos_detalle')) = 'array'
               AND jsonb_array_length(COALESCE(jp.metadata->'partidos_detalle', row.metadata->'partidos_detalle')) > 0
              THEN 1 ELSE 0
            END AS has_detail,
            jsonb_build_object(
              'participacion_id', row.participacion_id,
              'event_type', row.event_type,
              'event_id', row.event_id,
              'event_name', row.event_name,
              'points', row.points,
              'source_club_name', public.riviera_public_club_label(
                ARRAY[
                  row.source_club_name,
                  jp.metadata->>'club_name',
                  jp.metadata->>'source_club_name'
                ],
                COALESCE(
                  row.source_organizador_id::text,
                  jp.metadata->>'organizador_id'
                )
              ),
              'activity_at', row.activity_at,
              'metadata', CASE
                WHEN jp.metadata IS NULL THEN row.metadata
                ELSE (
                  COALESCE(jp.metadata, '{}'::jsonb)
                  || COALESCE(row.metadata, '{}'::jsonb)
                ) || CASE
                  WHEN jsonb_typeof(jp.metadata->'partidos_detalle') = 'array'
                   AND jsonb_array_length(jp.metadata->'partidos_detalle') > 0
                   AND (
                     jsonb_typeof(COALESCE(row.metadata->'partidos_detalle', 'null'::jsonb))
                       IS DISTINCT FROM 'array'
                     OR jsonb_array_length(
                       COALESCE(row.metadata->'partidos_detalle', '[]'::jsonb)
                     ) = 0
                   )
                  THEN jsonb_build_object(
                    'partidos_detalle',
                    jp.metadata->'partidos_detalle'
                  )
                  ELSE '{}'::jsonb
                END
              END
            ) AS entry,
            row.activity_at AS sort_at
          FROM public.list_riviera_official_player_activity(p_jugador_id, 5000) row
          LEFT JOIN public.jugador_participaciones jp
            ON jp.id = row.participacion_id

          UNION ALL

          SELECT
            jp.tipo_evento::text AS event_type,
            jp.evento_id::text AS event_id,
            COALESCE(NULLIF(jp.metadata->>'subtipo', ''), '') AS subtipo,
            2 AS source_rank,
            CASE
              WHEN jsonb_typeof(jp.metadata->'partidos_detalle') = 'array'
               AND jsonb_array_length(jp.metadata->'partidos_detalle') > 0
              THEN 1 ELSE 0
            END AS has_detail,
            jsonb_build_object(
              'participacion_id', jp.id,
              'event_type', jp.tipo_evento::text,
              'event_id', jp.evento_id,
              'event_name', jp.evento_nombre,
              'points', jp.puntos_obtenidos,
              'source_club_name', public.riviera_public_club_label(
                ARRAY[
                  jp.metadata->>'club_name',
                  jp.metadata->>'source_club_name'
                ],
                COALESCE(
                  jp.metadata->>'organizador_id',
                  (
                    SELECT rj.organizador_id::text
                    FROM public.riviera_jugadores rj
                    WHERE rj.id = jp.jugador_id
                  )
                )
              ),
              'activity_at', public.riviera_public_activity_at(
                jp.fecha,
                jp.created_at,
                jp.metadata
              ),
              'metadata', jp.metadata
            ) AS entry,
            CASE
              WHEN jp.fecha IS NOT NULL THEN
                (jp.fecha::timestamp AT TIME ZONE 'America/Mexico_City')
              ELSE jp.created_at
            END AS sort_at
          FROM public.list_riviera_official_legacy_participaciones(p_jugador_id, 5000) jp
        ) raw_row
        ORDER BY
          raw_row.event_type,
          raw_row.event_id,
          COALESCE(raw_row.subtipo, ''),
          raw_row.source_rank ASC,
          raw_row.has_detail DESC,
          raw_row.sort_at DESC
      ) dedup
    ),
    '[]'::jsonb
  )
  INTO v_historial;

  SELECT COALESCE(
    (
      SELECT jsonb_agg(
        CASE
          WHEN j.fecha IS NOT NULL THEN
            elem || jsonb_build_object('activity_at', j.fecha::text)
          ELSE elem
        END
        ORDER BY COALESCE(
          (j.fecha::timestamp AT TIME ZONE 'America/Mexico_City'),
          CASE
            WHEN elem->>'activity_at' ~ '^\d{4}-\d{2}-\d{2}$'
            THEN (elem->>'activity_at')::date::timestamp AT TIME ZONE 'America/Mexico_City'
            WHEN elem->>'activity_at' ~ '^\d{4}-\d{2}-\d{2}'
            THEN (elem->>'activity_at')::timestamptz
            ELSE NULL
          END
        ) DESC NULLS LAST
      )
      FROM jsonb_array_elements(COALESCE(v_historial, '[]'::jsonb)) elem
      LEFT JOIN public.liga_jornadas j
        ON elem->>'event_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND j.id = (elem->>'event_id')::uuid
    ),
    '[]'::jsonb
  )
  INTO v_historial;

  RETURN jsonb_build_object(
    'jugador_id', p_jugador_id,
    'organizador_id', v_jugador.organizador_id,
    'puntos_totales', v_puntos,
    'ranking_posicion', v_pos,
    'historial', v_historial
  );
END;
$function$;