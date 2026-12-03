-- Perfiles ligados + backfill de rival_legacy_ids desde origen (liga / duelo / matches).

CREATE OR REPLACE FUNCTION public.list_linked_riviera_jugador_profiles(p_jugador_id uuid)
RETURNS TABLE(
  jugador_id uuid,
  legacy_player_id uuid,
  legacy_liga_jugador_id uuid,
  official_player_key uuid,
  public_riviera_id text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH key_row AS (
    SELECT public.resolve_official_player_key_for_jugador(p_jugador_id) AS k
  )
  SELECT
    rj.id AS jugador_id,
    rj.legacy_player_id,
    rj.legacy_liga_jugador_id,
    key_row.k AS official_player_key,
    public.get_public_riviera_id_for_jugador(rj.id) AS public_riviera_id
  FROM key_row
  JOIN public._riviera_official_jugador_ids_for_key(key_row.k) ids
    ON true
  JOIN public.riviera_jugadores rj
    ON rj.id = ids.riviera_jugador_id;
$function$;

REVOKE ALL ON FUNCTION public.list_linked_riviera_jugador_profiles(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_linked_riviera_jugador_profiles(uuid) TO anon, authenticated;

COMMENT ON FUNCTION public.list_linked_riviera_jugador_profiles(uuid) IS
  'Perfiles locales (legacy / liga) de la misma official_player_key para rivalidades.';

-- Backfill rival_legacy_ids en partidos_detalle de liga cuando el partido origen existe.
DO $$
DECLARE
  r record;
  detalle jsonb;
  updated jsonb;
  item jsonb;
  new_items jsonb;
  partido_id text;
  rival_ids text[];
  partner_ids text[];
  my_liga_id uuid;
  p1 uuid;
  p2 uuid;
  j1a uuid;
  j1b uuid;
  j2a uuid;
  j2b uuid;
  in1 boolean;
  in2 boolean;
  changed boolean;
BEGIN
  FOR r IN
    SELECT p.id, p.jugador_id, p.metadata, rj.legacy_liga_jugador_id
    FROM public.jugador_participaciones p
    JOIN public.riviera_jugadores rj ON rj.id = p.jugador_id
    WHERE COALESCE(p.metadata->>'subtipo', '') IN ('liga_jornada', 'liga_jornada_cierre')
      AND jsonb_typeof(p.metadata->'partidos_detalle') = 'array'
      AND jsonb_array_length(p.metadata->'partidos_detalle') > 0
      AND rj.legacy_liga_jugador_id IS NOT NULL
  LOOP
    detalle := r.metadata->'partidos_detalle';
    new_items := '[]'::jsonb;
    changed := false;
    my_liga_id := r.legacy_liga_jugador_id;

    FOR item IN SELECT * FROM jsonb_array_elements(detalle)
    LOOP
      IF item ? 'rival_legacy_ids'
         AND jsonb_typeof(item->'rival_legacy_ids') = 'array'
         AND jsonb_array_length(item->'rival_legacy_ids') > 0 THEN
        new_items := new_items || jsonb_build_array(item);
        CONTINUE;
      END IF;

      partido_id := nullif(item->>'id', '');
      IF partido_id IS NULL OR partido_id !~* '^[0-9a-f-]{36}$' THEN
        new_items := new_items || jsonb_build_array(item);
        CONTINUE;
      END IF;

      SELECT lp.pareja1_id, lp.pareja2_id INTO p1, p2
      FROM public.liga_partidos lp
      WHERE lp.id = partido_id::uuid;

      IF p1 IS NULL OR p2 IS NULL THEN
        new_items := new_items || jsonb_build_array(item);
        CONTINUE;
      END IF;

      SELECT jugador1_id, jugador2_id INTO j1a, j1b
      FROM public.liga_jornada_parejas WHERE id = p1;
      SELECT jugador1_id, jugador2_id INTO j2a, j2b
      FROM public.liga_jornada_parejas WHERE id = p2;

      in1 := my_liga_id IN (j1a, j1b);
      in2 := my_liga_id IN (j2a, j2b);
      IF NOT in1 AND NOT in2 THEN
        new_items := new_items || jsonb_build_array(item);
        CONTINUE;
      END IF;

      IF in1 THEN
        rival_ids := array_remove(ARRAY[j2a::text, j2b::text], NULL);
        partner_ids := array_remove(
          ARRAY[
            CASE WHEN j1a IS DISTINCT FROM my_liga_id THEN j1a::text END,
            CASE WHEN j1b IS DISTINCT FROM my_liga_id THEN j1b::text END
          ],
          NULL
        );
      ELSE
        rival_ids := array_remove(ARRAY[j1a::text, j1b::text], NULL);
        partner_ids := array_remove(
          ARRAY[
            CASE WHEN j2a IS DISTINCT FROM my_liga_id THEN j2a::text END,
            CASE WHEN j2b IS DISTINCT FROM my_liga_id THEN j2b::text END
          ],
          NULL
        );
      END IF;

      item := item
        || jsonb_build_object('rival_legacy_ids', to_jsonb(rival_ids))
        || jsonb_build_object('partner_legacy_ids', to_jsonb(partner_ids));
      changed := true;
      new_items := new_items || jsonb_build_array(item);
    END LOOP;

    IF changed THEN
      UPDATE public.jugador_participaciones
      SET metadata = jsonb_set(metadata, '{partidos_detalle}', new_items, true)
      WHERE id = r.id;
    END IF;
  END LOOP;
END $$;

-- Backfill duelo 2v2 rival ids from duelos_2v2.
DO $$
DECLARE
  r record;
  detalle jsonb;
  item jsonb;
  new_items jsonb;
  changed boolean;
  rival_ids text[];
  partner_ids text[];
  d record;
  in_a boolean;
BEGIN
  FOR r IN
    SELECT p.id, p.jugador_id, p.metadata, p.evento_id
    FROM public.jugador_participaciones p
    WHERE COALESCE(p.metadata->>'subtipo', '') = 'duelo_2v2_cierre'
      AND jsonb_typeof(p.metadata->'partidos_detalle') = 'array'
      AND jsonb_array_length(p.metadata->'partidos_detalle') > 0
  LOOP
    detalle := r.metadata->'partidos_detalle';
    new_items := '[]'::jsonb;
    changed := false;

    SELECT * INTO d FROM public.duelos_2v2 WHERE id = r.evento_id;
    IF d.id IS NULL THEN
      CONTINUE;
    END IF;

    in_a := r.jugador_id IN (d.pareja_a_j1_id, d.pareja_a_j2_id);

    FOR item IN SELECT * FROM jsonb_array_elements(detalle)
    LOOP
      IF item ? 'rival_legacy_ids'
         AND jsonb_typeof(item->'rival_legacy_ids') = 'array'
         AND jsonb_array_length(item->'rival_legacy_ids') > 0 THEN
        new_items := new_items || jsonb_build_array(item);
        CONTINUE;
      END IF;

      IF in_a THEN
        rival_ids := array_remove(ARRAY[d.pareja_b_j1_id::text, d.pareja_b_j2_id::text], NULL);
        partner_ids := array_remove(
          ARRAY[
            CASE WHEN d.pareja_a_j1_id IS DISTINCT FROM r.jugador_id THEN d.pareja_a_j1_id::text END,
            CASE WHEN d.pareja_a_j2_id IS DISTINCT FROM r.jugador_id THEN d.pareja_a_j2_id::text END
          ],
          NULL
        );
      ELSE
        rival_ids := array_remove(ARRAY[d.pareja_a_j1_id::text, d.pareja_a_j2_id::text], NULL);
        partner_ids := array_remove(
          ARRAY[
            CASE WHEN d.pareja_b_j1_id IS DISTINCT FROM r.jugador_id THEN d.pareja_b_j1_id::text END,
            CASE WHEN d.pareja_b_j2_id IS DISTINCT FROM r.jugador_id THEN d.pareja_b_j2_id::text END
          ],
          NULL
        );
      END IF;

      item := item
        || jsonb_build_object('rival_legacy_ids', to_jsonb(rival_ids))
        || jsonb_build_object('partner_legacy_ids', to_jsonb(partner_ids));
      changed := true;
      new_items := new_items || jsonb_build_array(item);
    END LOOP;

    IF changed THEN
      UPDATE public.jugador_participaciones
      SET metadata = jsonb_set(metadata, '{partidos_detalle}', new_items, true)
      WHERE id = r.id;
    END IF;
  END LOOP;
END $$;
