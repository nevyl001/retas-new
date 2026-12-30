-- 0227: criterio de ganador configurable por Americano.
--
-- `americano_live.rankingCriterion` define el orden de la tabla:
--   'fav_dif_pg' (o ausente) → games a favor → diferencia → partidos ganados
--   'pg_fav_dif'             → partidos ganados → games a favor → diferencia
--
-- Solo set_americano_ranking_criterion() puede escribir esa clave. El trigger
-- la conserva ante cualquier otra escritura del blob (borradores, reinicio,
-- regenerar ronda, cierre, convocatoria o clientes con caché vieja).
-- Al finalizar queda bloqueado: el podio ya repartió puntos y recompensas.

CREATE OR REPLACE FUNCTION public._preserve_americano_ranking_criterion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_previous jsonb;
BEGIN
  IF NEW.americano_live IS NULL
     OR jsonb_typeof(NEW.americano_live) <> 'object' THEN
    RETURN NEW;
  END IF;

  IF current_setting('riviera.americano_criterion_writer', true)
     = NEW.tournament_id::text THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.americano_live) = 'object' THEN
    v_previous := OLD.americano_live -> 'rankingCriterion';
  END IF;

  IF v_previous IS NOT NULL THEN
    NEW.americano_live := jsonb_set(
      NEW.americano_live, ARRAY['rankingCriterion'], v_previous
    );
  ELSIF NEW.americano_live ? 'rankingCriterion' THEN
    NEW.americano_live := NEW.americano_live - 'rankingCriterion';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._preserve_americano_ranking_criterion()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_preserve_americano_ranking_criterion
  ON public.tournament_public_config;
CREATE TRIGGER trg_preserve_americano_ranking_criterion
  BEFORE INSERT OR UPDATE OF americano_live
  ON public.tournament_public_config
  FOR EACH ROW
  EXECUTE FUNCTION public._preserve_americano_ranking_criterion();

CREATE OR REPLACE FUNCTION public.set_americano_ranking_criterion(
  p_tournament_id uuid,
  p_criterion text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_organizador uuid;
  v_finished boolean;
  v_snapshot jsonb;
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesión requerida';
  END IF;

  IF p_criterion IS NULL OR p_criterion NOT IN ('fav_dif_pg', 'pg_fav_dif') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_criterion');
  END IF;

  SELECT user_id, coalesce(is_finished, false)
    INTO v_organizador, v_finished
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF v_organizador IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_organizador IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Sin permiso sobre este torneo';
  END IF;

  -- La reta puede no tener borrador todavía (sin jugadores elegidos).
  IF NOT v_finished THEN
    INSERT INTO public.tournament_public_config (tournament_id, format, americano_live)
    VALUES (
      p_tournament_id,
      'americano_dinamico',
      jsonb_build_object(
        'version', 1,
        'savedAt', v_now,
        'tournamentPhase', 'registration',
        'roster', '[]'::jsonb,
        'ranking', '[]'::jsonb,
        'rounds', '[]'::jsonb
      )
    )
    ON CONFLICT (tournament_id) DO NOTHING;
  END IF;

  SELECT americano_live INTO v_snapshot
  FROM public.tournament_public_config
  WHERE tournament_id = p_tournament_id
  FOR UPDATE;

  IF v_finished OR v_snapshot ->> 'tournamentPhase' = 'finished' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'locked',
      'criterion', coalesce(v_snapshot ->> 'rankingCriterion', 'fav_dif_pg')
    );
  END IF;

  IF v_snapshot IS NULL OR jsonb_typeof(v_snapshot) <> 'object' THEN
    v_snapshot := jsonb_build_object(
      'version', 1,
      'tournamentPhase', 'registration',
      'roster', '[]'::jsonb,
      'ranking', '[]'::jsonb,
      'rounds', '[]'::jsonb
    );
  END IF;

  v_snapshot := jsonb_set(v_snapshot, ARRAY['rankingCriterion'], to_jsonb(p_criterion));
  v_snapshot := jsonb_set(v_snapshot, ARRAY['savedAt'], to_jsonb(v_now));

  PERFORM set_config('riviera.americano_criterion_writer', p_tournament_id::text, true);
  UPDATE public.tournament_public_config
  SET americano_live = v_snapshot
  WHERE tournament_id = p_tournament_id;
  PERFORM set_config('riviera.americano_criterion_writer', '', true);

  RETURN jsonb_build_object('ok', true, 'criterion', p_criterion);
END;
$$;

REVOKE ALL ON FUNCTION public.set_americano_ranking_criterion(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_americano_ranking_criterion(uuid, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
