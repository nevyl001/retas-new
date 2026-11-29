-- 0150_manual_adjustments_official_ledger.sql
-- Corrige la regresión de ajustes manuales de puntos en el ranking oficial Riviera:
-- 1) Permite importes con signo (negativos y positivos != 0) en
--    riviera_official_points_ledger exclusivamente cuando metadata->>'subtipo' = 'ajuste_manual'.
-- 2) Actualiza try_write_riviera_official_ledger para registrar ajustes manuales
--    (positivos y negativos) en riviera_official_points_ledger con su metadata completa
--    y recalcular riviera_official_player_totals.points_total desde la suma exacta del ledger
--    (acotado a >= 0 para respetar riviera_official_player_totals_points_total_check).
-- 3) Expone reconcile_manual_adjustments_official_ledger() para reconciliar de forma
--    idempotente todos los ajustes manuales históricos que existan en jugador_participaciones
--    y falten en riviera_official_points_ledger (UNIQUE participacion_id).

-- ── 1) Permitir importes negativos únicamente para ajustes manuales ──────────
ALTER TABLE public.riviera_official_points_ledger
  DROP CONSTRAINT IF EXISTS riviera_official_points_ledger_points_check;

ALTER TABLE public.riviera_official_points_ledger
  ADD CONSTRAINT riviera_official_points_ledger_points_check
  CHECK (
    points >= 0
    OR ((metadata ->> 'subtipo') = 'ajuste_manual' AND points <> 0)
  );

-- ── 2) Actualizar try_write_riviera_official_ledger ──────────────────────────
CREATE OR REPLACE FUNCTION public.try_write_riviera_official_ledger(p_participacion_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_p record;
  v_organizador_id uuid;
  v_key uuid;
  v_points integer;
  v_subtipo text;
  v_club_name text;
  v_ledger_id uuid;
  v_prev_points integer;
  v_new_total integer;
  v_player_org uuid;
  v_role text := COALESCE(auth.role(), '');
  v_is_manual boolean := false;
  v_valid_types text[] := ARRAY[
    'reta',
    'torneo_express',
    'liga',
    'americano',
    'duelo_2v2'
  ];
BEGIN
  IF p_participacion_id IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'null_participacion_id');
  END IF;

  SELECT
    jp.id,
    jp.jugador_id,
    jp.tipo_evento,
    jp.evento_id,
    jp.evento_nombre,
    jp.puntos_obtenidos,
    jp.metadata,
    jp.fecha,
    jp.created_at
  INTO v_p
  FROM public.jugador_participaciones jp
  WHERE jp.id = p_participacion_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'participacion_not_found');
  END IF;

  -- P0: anon no escribe ledger. authenticated debe poseer el perfil local
  -- (o ser master). service_role / SQL editor (role vacío) siguen para repairs.
  IF v_role = 'anon' THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'not_authenticated');
  END IF;

  IF v_role = 'authenticated' THEN
    SELECT rj.organizador_id INTO v_player_org
    FROM public.riviera_jugadores rj
    WHERE rj.id = v_p.jugador_id;

    IF auth.uid() IS NULL
       OR (
         NOT public.is_master_admin()
         AND (v_player_org IS NULL OR v_player_org IS DISTINCT FROM auth.uid())
       ) THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'permission_denied');
    END IF;
  END IF;

  v_subtipo := v_p.metadata->>'subtipo';
  v_is_manual := (v_subtipo = 'ajuste_manual');

  IF NOT (v_p.tipo_evento::text = ANY (v_valid_types)) THEN
    RETURN jsonb_build_object(
      'status', 'skipped',
      'reason', 'invalid_event_type',
      'tipo_evento', v_p.tipo_evento
    );
  END IF;

  IF v_is_manual THEN
    v_points := COALESCE(v_p.puntos_obtenidos, 0);
    IF v_points = 0 THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'zero_manual_adjustment');
    END IF;
  ELSE
    v_points := GREATEST(0, COALESCE(v_p.puntos_obtenidos, 0));
    IF v_points <= 0 THEN
      RETURN jsonb_build_object('status', 'skipped', 'reason', 'no_positive_points');
    END IF;
  END IF;

  BEGIN
    v_organizador_id := NULLIF(trim(v_p.metadata->>'organizador_id'), '')::uuid;
  EXCEPTION
    WHEN invalid_text_representation THEN
      v_organizador_id := NULL;
  END;

  IF v_organizador_id IS NULL THEN
    SELECT rj.organizador_id INTO v_organizador_id
    FROM public.riviera_jugadores rj
    WHERE rj.id = v_p.jugador_id;
  END IF;

  IF v_organizador_id IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'skipped',
      'reason', 'missing_local_organizador_id'
    );
  END IF;

  IF NOT public._is_official_ranking_emitter(v_organizador_id) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'organizer_not_authorized');
  END IF;

  v_key := public._resolve_official_player_key(v_p.jugador_id);
  IF v_key IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'no_official_identity');
  END IF;

  SELECT coalesce(u.name, u.email, 'Club')
  INTO v_club_name
  FROM public.users u
  WHERE u.id = v_organizador_id;

  -- Serializar escritura sobre la misma identidad oficial dentro de la transacción.
  PERFORM pg_advisory_xact_lock(hashtext('riviera-ledger:' || v_key::text));

  SELECT points INTO v_prev_points
  FROM public.riviera_official_points_ledger
  WHERE participacion_id = p_participacion_id;

  IF v_prev_points IS NOT NULL AND v_prev_points = v_points THEN
    RETURN jsonb_build_object(
      'status', 'already_exists',
      'participacion_id', p_participacion_id
    );
  END IF;

  INSERT INTO public.riviera_official_points_ledger (
    official_player_key,
    source_organizer_id,
    source_local_jugador_id,
    participacion_id,
    event_type,
    event_id,
    event_name,
    points,
    source_club_name,
    metadata,
    created_at
  ) VALUES (
    v_key,
    v_organizador_id,
    v_p.jugador_id,
    p_participacion_id,
    v_p.tipo_evento,
    v_p.evento_id,
    v_p.evento_nombre,
    v_points,
    v_club_name,
    COALESCE(v_p.metadata, '{}'::jsonb),
    COALESCE(v_p.created_at, now())
  )
  ON CONFLICT (participacion_id) DO UPDATE SET
    points = EXCLUDED.points,
    event_name = EXCLUDED.event_name,
    source_club_name = EXCLUDED.source_club_name,
    metadata = EXCLUDED.metadata
  RETURNING id INTO v_ledger_id;

  -- Recalcular el total oficial exacto desde el ledger de la identidad (evita deriva
  -- y garantiza points_total >= 0 ante ajustes negativos mayores al saldo previo).
  SELECT GREATEST(0, COALESCE(SUM(l.points), 0))::integer
  INTO v_new_total
  FROM public.riviera_official_points_ledger l
  WHERE l.official_player_key = v_key
    AND l.counts_for_official_ranking IS TRUE;

  INSERT INTO public.riviera_official_player_totals (
    official_player_key,
    points_total,
    last_activity_at,
    updated_at
  ) VALUES (
    v_key,
    v_new_total,
    now(),
    now()
  )
  ON CONFLICT (official_player_key) DO UPDATE
  SET
    points_total = EXCLUDED.points_total,
    last_activity_at = EXCLUDED.last_activity_at,
    updated_at = now();

  RETURN jsonb_build_object(
    'status', CASE WHEN v_prev_points IS NULL THEN 'inserted' ELSE 'updated' END,
    'ledger_id', v_ledger_id,
    'official_player_key', v_key,
    'points', v_points,
    'previous_points', v_prev_points,
    'points_total', v_new_total,
    'participacion_id', p_participacion_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.try_write_riviera_official_ledger(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.try_write_riviera_official_ledger(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.try_write_riviera_official_ledger(uuid) TO authenticated;

-- ── 3) Reconciliación idempotente de ajustes manuales históricos faltantes ───
CREATE OR REPLACE FUNCTION public.reconcile_manual_adjustments_official_ledger()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row record;
  v_res jsonb;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_already integer := 0;
  v_role text := COALESCE(auth.role(), '');
BEGIN
  IF v_role = 'anon' THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF v_role = 'authenticated' AND NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'Solo el administrador general puede ejecutar esta reconciliación'
      USING ERRCODE = '42501';
  END IF;

  FOR v_row IN
    SELECT jp.id
    FROM public.jugador_participaciones jp
    WHERE (jp.metadata ->> 'subtipo') = 'ajuste_manual'
      AND COALESCE(jp.puntos_obtenidos, 0) <> 0
      AND NOT EXISTS (
        SELECT 1
        FROM public.riviera_official_points_ledger l
        WHERE l.participacion_id = jp.id
      )
    ORDER BY jp.created_at ASC, jp.id ASC
  LOOP
    v_res := public.try_write_riviera_official_ledger(v_row.id);
    IF v_res ->> 'status' = 'inserted' THEN
      v_inserted := v_inserted + 1;
    ELSIF v_res ->> 'status' = 'already_exists' THEN
      v_already := v_already + 1;
    ELSE
      v_skipped := v_skipped + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', v_inserted,
    'already_exists', v_already,
    'skipped', v_skipped
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_manual_adjustments_official_ledger() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reconcile_manual_adjustments_official_ledger() FROM anon;
GRANT EXECUTE ON FUNCTION public.reconcile_manual_adjustments_official_ledger() TO authenticated;

-- Ejecutar reconciliación una vez al aplicar la migración (idempotente: repetirla agrega 0).
SELECT public.reconcile_manual_adjustments_official_ledger();
