-- Apply before enabling RIVIERA_BLACK_COACHING. No session exchange or account creation.
begin;
set local lock_timeout='3s';

create or replace function public.card_black_coaching(p_session text,p_rid text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  owner_key uuid;
  profile uuid;
  result jsonb;
begin
  select i.official_player_key,i.canonical_riviera_jugador_id into owner_key,profile
  from wallet_credentials c
  join riviera_official_player_identity i on i.official_player_key=c.official_player_key
    and i.canonical_riviera_jugador_id=c.verified_profile and i.riviera_id=c.riviera_id
  where c.session_hash=p_session and c.riviera_id=p_rid and c.session_until>clock_timestamp()
    and c.selected_at is not null and c.activated_at is not null and c.revoked_at is null;
  if not found or card_status(p_rid) is not true
    or (membership_state(owner_key,now())->>'plan') is distinct from 'BLACK' then
    return null;
  end if;

  -- A local profile must resolve unambiguously to this official identity in this club.
  -- No email/name matching, Rewards links, private notes or contact fields.
  with verified as (
    select a.organizador_id,a.jugador_id,a.auth_user_id
    from coach_student_account_links a
    where a.is_active and a.verification_method in ('STUDENT_AUTH_VERIFIED','EMAIL_VERIFIED','VERIFIED_EMAIL_MATCH')
    and (a.jugador_id=profile or exists (
      select from riviera_official_player_profile_link l where l.official_player_key=owner_key
        and l.riviera_jugador_id=a.jugador_id and l.organizer_id=a.organizador_id
    ))
    and not exists (select from riviera_official_player_profile_link l
      where l.riviera_jugador_id=a.jugador_id and l.official_player_key<>owner_key)
    and not exists (select from riviera_official_player_identity i
      where i.canonical_riviera_jugador_id=a.jugador_id and i.official_player_key<>owner_key)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'club',coalesce(get_organizador_display_name(r.organizador_id),'Mi club'),
    'next',(select jsonb_build_object('starts',s.starts_at,'focus',s.focus,'message',s.prep_message_to_student)
      from coach_sessions s where s.relationship_id=r.id and s.jugador_id=r.jugador_id
      and s.organizador_id=r.organizador_id and s.coach_id=r.coach_id
      and s.status='SCHEDULED' and s.starts_at>=now() and s.reverted_at is null
      order by s.starts_at,s.id limit 1),
    'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.starts desc),'[]'::jsonb)
      from (select s.starts_at as starts,s.focus,s.improvements as progress,s.next_goals as goals
        from coach_sessions s where s.relationship_id=r.id and s.jugador_id=r.jugador_id
        and s.organizador_id=r.organizador_id and s.coach_id=r.coach_id
        and s.status='COMPLETED' and s.reverted_at is null
        order by s.starts_at desc,s.id limit 10) h)
    ) order by r.is_primary desc,r.id),'[]'::jsonb) into result
  from verified a
  join coach_player_relationships r on r.jugador_id=a.jugador_id and r.organizador_id=a.organizador_id
  join coach_club_memberships m on m.coach_id=r.coach_id and m.organizador_id=r.organizador_id
  join organizador_game_modes g on g.organizador_id=r.organizador_id and g.coaching_enabled
  where r.status='ACTIVE' and m.status='ACTIVE' and (select count(distinct auth_user_id) from verified)=1;
  return result;
end $$;
revoke all on function public.card_black_coaching(text,text) from public,anon,authenticated;
grant execute on function public.card_black_coaching(text,text) to service_role;

-- Authorization shared by restrictive RLS and SECURITY DEFINER operations.
create or replace function public.coach_active_scope(rel uuid,coach uuid,club uuid,player uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
  select exists(
    select from coach_player_relationships r
    join coach_club_memberships m on m.coach_id=r.coach_id and m.organizador_id=r.organizador_id
    join organizador_game_modes g on g.organizador_id=r.organizador_id and g.coaching_enabled
    where r.id=rel and r.coach_id=coach and r.organizador_id=club and r.jugador_id=player
      and coach=current_riviera_coach_id() and r.status='ACTIVE' and m.status='ACTIVE'
  )
$$;
revoke all on function public.coach_active_scope(uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.coach_active_scope(uuid,uuid,uuid,uuid) to authenticated;

-- Direct student access uses the verified, projected overview/timeline RPCs.
-- Supabase default grants also include non-row privileges that RLS cannot scope.
do $$
declare obj regclass; fn regprocedure;
begin
  for obj in select c.oid::regclass from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname in (
      'coach_agenda_blocks',
      'coach_audit_log',
      'coach_class_ledger',
      'coach_club_membership_audit_log',
      'coach_club_memberships',
      'coach_club_private_notes',
      'coach_evaluations',
      'coach_objectives',
      'coach_player_class_balances',
      'coach_player_messages',
      'coach_player_relationships',
      'coach_private_notes',
      'coach_public_recommendations',
      'coach_relationship_status_idempotency',
      'coach_rubric_versions',
      'coach_session_private_notes',
      'coach_sessions',
      'coach_student_account_links',
      'coach_student_invitations',
      'coach_student_reassignment_log',
      'riviera_coaches')
  loop
    execute format('revoke all on table %s from public,anon,authenticated',obj);
    execute format('alter table %s enable row level security',obj);
  end loop;
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prokind='f' and p.proname in (
      'update_coach_class_followup','get_coach_class_followup','get_coach_followup_digest',
      'fetch_coach_agenda','fetch_club_coaching_agenda','save_coach_session_preparation',
      'claim_student_invitation','link_student_by_riviera_id','link_coach_student_by_club',
      'link_player_to_coach_by_riviera_id','get_student_coaching_overview','get_student_training_timeline',
      'update_student_coaching_profile','get_club_student_access_status','assign_student_to_club_coach',
      'lookup_student_by_riviera_id','record_coach_class_session','record_coach_class_session_with_followup',
      'resolve_student_login_identifier','student_auth_has_password','check_student_invitation_account'
    )
  loop
    execute format('revoke execute on function %s from public,anon',fn);
    if (select proname from pg_proc where oid=fn) in ('link_student_by_riviera_id','link_coach_student_by_club',
        'resolve_student_login_identifier','student_auth_has_password','check_student_invitation_account') then
      execute format('revoke execute on function %s from authenticated',fn);
    end if;
  end loop;
end $$;
grant select on public.riviera_coaches,public.coach_club_memberships,public.coach_player_relationships,
  public.coach_player_class_balances,public.coach_class_ledger,public.coach_student_account_links to authenticated;
-- No direct DML. Preserve only the reads used by the dashboard and the player's own navigation.
drop policy if exists riviera_coaches_select_public on public.riviera_coaches;
drop policy if exists cpr_select_public on public.coach_player_relationships;
drop policy if exists cpcb_student_select on public.coach_player_class_balances;
drop policy if exists ccl_student_select on public.coach_class_ledger;
drop policy if exists csess_select_policy on public.coach_sessions;
drop policy if exists cspn_select_staff on public.coach_session_private_notes;
drop policy if exists coaching_staff_scope on public.coach_player_relationships;
create policy coaching_staff_scope on public.coach_player_relationships as restrictive for select to authenticated
using (organizador_id=auth.uid() or public.is_master_admin() or public.coach_active_scope(id,coach_id,organizador_id,jugador_id));
do $$
declare obj regclass;
begin
  foreach obj in array array['public.coach_class_ledger'::regclass,'public.coach_player_class_balances'::regclass]
  loop
    execute format('drop policy if exists coaching_staff_scope on %s',obj);
    execute format('create policy coaching_staff_scope on %s as restrictive for select to authenticated
      using (organizador_id=auth.uid() or public.is_master_admin()
        or public.coach_active_scope(relationship_id,coach_id,organizador_id,jugador_id))',obj);
  end loop;
end $$;

-- SECURITY DEFINER bypasses RLS. Re-declare the existing contracts with explicit scope checks.
CREATE OR REPLACE FUNCTION public.update_coach_class_followup(
  p_session_id uuid,
  p_worked_on text[] DEFAULT '{}',
  p_improvements text DEFAULT NULL,
  p_areas_to_improve text DEFAULT NULL,
  p_recommendations text DEFAULT NULL,
  p_next_goals text DEFAULT NULL,
  p_motivational_message text DEFAULT NULL,
  p_private_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_sess public.coach_sessions%ROWTYPE;
  v_rel_status text;
  v_membership_status text;
  v_is_master boolean := COALESCE(public.is_master_admin(), false);
  v_is_coach boolean := false;
  v_private text := NULLIF(btrim(COALESCE(p_private_notes, '')), '');
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado');
  END IF;

  SELECT * INTO v_sess
  FROM public.coach_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión no encontrada.');
  END IF;

  v_is_coach := public.coach_active_scope(v_sess.relationship_id,v_sess.coach_id,v_sess.organizador_id,v_sess.jugador_id);

  IF v_is_coach IS NOT TRUE AND v_sess.organizador_id IS DISTINCT FROM v_caller AND v_is_master IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes autorización para editar el seguimiento de esta clase.');
  END IF;


  IF v_sess.status <> 'COMPLETED' OR v_sess.reverted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo se puede editar el seguimiento de una clase impartida.');
  END IF;

  SELECT r.status INTO v_rel_status
  FROM public.coach_player_relationships r
  WHERE r.id = v_sess.relationship_id;

  IF v_rel_status IS NULL OR v_rel_status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La relación con el alumno no permite editar este seguimiento.');
  END IF;

  SELECT m.status INTO v_membership_status
  FROM public.coach_club_memberships m
  WHERE m.coach_id = v_sess.coach_id
    AND m.organizador_id = v_sess.organizador_id;

  IF v_membership_status IS DISTINCT FROM 'ACTIVE' AND v_is_master IS NOT TRUE AND v_sess.organizador_id IS DISTINCT FROM v_caller THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El coach no tiene una asociación activa con este club.');
  END IF;

  UPDATE public.coach_sessions
  SET
    worked_on = COALESCE(p_worked_on, '{}'),
    improvements = NULLIF(btrim(COALESCE(p_improvements, '')), ''),
    areas_to_improve = NULLIF(btrim(COALESCE(p_areas_to_improve, '')), ''),
    recommendations = NULLIF(btrim(COALESCE(p_recommendations, '')), ''),
    next_goals = NULLIF(btrim(COALESCE(p_next_goals, '')), ''),
    motivational_message = NULLIF(btrim(COALESCE(p_motivational_message, '')), ''),
    followup_updated_at = now(),
    followup_updated_by = v_caller,
    updated_at = now()
  WHERE id = v_sess.id;

  IF NOT (v_is_coach OR v_is_master) THEN
    NULL; -- Club staff cannot change private trainer notes.
  ELSIF v_private IS NULL THEN
    DELETE FROM public.coach_session_private_notes WHERE session_id = v_sess.id;
  ELSE
    INSERT INTO public.coach_session_private_notes (session_id, body, updated_at, updated_by)
    VALUES (v_sess.id, v_private, now(), v_caller)
    ON CONFLICT (session_id) DO UPDATE
      SET body = EXCLUDED.body,
          updated_at = EXCLUDED.updated_at,
          updated_by = EXCLUDED.updated_by;
  END IF;

  PERFORM public.coach_audit_write(
    'update_class_followup',
    'coach_session',
    v_sess.id,
    jsonb_build_object(
      'relationship_id', v_sess.relationship_id,
      'organizador_id', v_sess.organizador_id,
      'coach_id', v_sess.coach_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_sess.id,
    'followup_updated_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_coach_class_followup(uuid, text[], text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_coach_class_followup(uuid, text[], text, text, text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_coach_class_followup(p_relationship_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_rel record;
  v_is_master boolean := COALESCE(public.is_master_admin(), false);
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado');
  END IF;

  SELECT r.id, r.coach_id, r.organizador_id, r.jugador_id, r.status
  INTO v_rel
  FROM public.coach_player_relationships r
  WHERE r.id = p_relationship_id;

  IF NOT FOUND OR v_rel.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Relación no disponible.');
  END IF;

  IF NOT public.coach_active_scope(v_rel.id,v_rel.coach_id,v_rel.organizador_id,v_rel.jugador_id)
     AND v_rel.organizador_id IS DISTINCT FROM v_caller
     AND v_is_master IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes autorización para consultar este seguimiento.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'sessions', COALESCE((
      SELECT jsonb_agg(row_to_json(x) ORDER BY x.starts_at DESC)
      FROM (
        SELECT
          s.id,
          s.starts_at,
          s.duration_minutes,
          s.status,
          s.worked_on,
          s.improvements,
          s.areas_to_improve,
          s.recommendations,
          s.next_goals,
          s.motivational_message,
          s.followup_updated_at,
          case when v_is_master or public.coach_active_scope(v_rel.id,v_rel.coach_id,v_rel.organizador_id,v_rel.jugador_id) then pn.body end AS private_notes
        FROM public.coach_sessions s
        LEFT JOIN public.coach_session_private_notes pn ON pn.session_id = s.id
        WHERE s.relationship_id = v_rel.id AND s.coach_id=v_rel.coach_id
          AND s.organizador_id=v_rel.organizador_id AND s.jugador_id=v_rel.jugador_id
          AND s.status = 'COMPLETED'
          AND s.reverted_at IS NULL
        ORDER BY s.starts_at DESC
        LIMIT 40
      ) x
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_coach_class_followup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_coach_class_followup(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_coach_followup_digest(p_organizador_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_coach_id uuid := public.current_riviera_coach_id();
BEGIN
  IF v_caller IS NULL OR v_coach_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado como coach.');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.coach_club_memberships m
    WHERE m.coach_id = v_coach_id
      AND m.organizador_id = p_organizador_id
      AND m.status = 'ACTIVE'
  ) AND NOT COALESCE(public.is_master_admin(), false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sin asociación activa en este club.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'students', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'relationship_id', r.id,
        'foto_url', j.foto_url,
        'categoria', j.categoria,
        'last_session_at', (
          SELECT s.starts_at FROM public.coach_sessions s
          WHERE s.relationship_id = r.id AND s.status = 'COMPLETED' AND s.reverted_at IS NULL
          ORDER BY s.starts_at DESC LIMIT 1
        ),
        'last_goal', (
          SELECT s.next_goals FROM public.coach_sessions s
          WHERE s.relationship_id = r.id AND s.status = 'COMPLETED' AND s.reverted_at IS NULL
            AND NULLIF(btrim(COALESCE(s.next_goals, '')), '') IS NOT NULL
          ORDER BY s.starts_at DESC LIMIT 1
        ),
        'next_session_at', (
          SELECT s.starts_at FROM public.coach_sessions s
          WHERE s.relationship_id = r.id AND s.status = 'SCHEDULED' AND s.starts_at >= now() - interval '2 hours'
          ORDER BY s.starts_at ASC LIMIT 1
        )
      ))
      FROM public.coach_player_relationships r
      JOIN public.riviera_jugadores j ON j.id = r.jugador_id
      WHERE r.coach_id = v_coach_id
        AND r.organizador_id = p_organizador_id
        AND public.coach_active_scope(r.id,r.coach_id,r.organizador_id,r.jugador_id)
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_coach_followup_digest(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_coach_followup_digest(uuid) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.save_coach_session_preparation(
  p_session_id uuid,
  p_focus text DEFAULT NULL,
  p_notes_summary text DEFAULT NULL,
  p_message_to_student text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();

  v_sess public.coach_sessions%ROWTYPE;
  v_is_master boolean := COALESCE(public.is_master_admin(), false);
  v_trimmed_focus text := NULLIF(btrim(COALESCE(p_focus, '')), '');
  v_trimmed_notes text := NULLIF(btrim(COALESCE(p_notes_summary, '')), '');
  v_trimmed_message text := NULLIF(btrim(COALESCE(p_message_to_student, '')), '');
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado');
  END IF;

  SELECT * INTO v_sess
  FROM public.coach_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión de coaching no encontrada.');
  END IF;

  IF NOT public.coach_active_scope(v_sess.relationship_id,v_sess.coach_id,v_sess.organizador_id,v_sess.jugador_id) AND NOT v_is_master THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'No tienes autorización para preparar esta clase. Solo el entrenador asignado puede definir la preparación técnica.'
    );
  END IF;


  IF v_sess.status <> 'SCHEDULED' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Solo se puede preparar una clase en estado programada (SCHEDULED). Estado actual: ' || v_sess.status
    );
  END IF;


  UPDATE public.coach_sessions
  SET
    focus = v_trimmed_focus,
    notes_summary = v_trimmed_notes,
    prep_message_to_student = v_trimmed_message,
    updated_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_sess.id,
    'focus', v_trimmed_focus,
    'notes_summary', v_trimmed_notes,
    'prep_message_to_student', v_trimmed_message,
    'message', 'Preparación guardada exitosamente.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_coach_session_preparation(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_coach_session_preparation(uuid, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.save_coach_session_preparation(uuid, text, text, text) IS
  'Guarda tema, mensaje al alumno y notas privadas de una clase SCHEDULED. No descuenta saldo.';

-- ── Agenda del coach: incluir mensaje público ───────────────────────────────
CREATE OR REPLACE FUNCTION public.fetch_coach_agenda(
  p_organizador_id uuid DEFAULT NULL,
  p_status_filter text DEFAULT NULL,
  p_from_date timestamptz DEFAULT NULL,
  p_to_date timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_coach_id uuid;
  v_from timestamptz := COALESCE(p_from_date, now() - interval '24 hours');
  v_to timestamptz := COALESCE(p_to_date, now() + interval '90 days');
  v_sessions jsonb;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado');
  END IF;

  v_coach_id := public.current_riviera_coach_id();
  IF v_coach_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El usuario no tiene credencial de entrenador activa.');
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'coach_id', s.coach_id,
      'coach_nombre', rc.nombre,
      'coach_code', rc.coach_code,
      'coach_foto', rc.foto_url,
      'jugador_id', s.jugador_id,
      'jugador_nombre', rj.nombre,
      'jugador_foto', rj.foto_url,
      'riviera_id', COALESCE(
        (SELECT i.riviera_id FROM public.riviera_official_player_identity i WHERE i.canonical_riviera_jugador_id = rj.id LIMIT 1),
        ''
      ),
      'relationship_id', s.relationship_id,
      'organizador_id', s.organizador_id,
      'club_nombre', COALESCE(u.name, ogm.branding_key, 'Club Riviera'),
      'starts_at', s.starts_at,
      'ends_at', s.ends_at,
      'duration_minutes', s.duration_minutes,
      'court', s.court,
      'focus', s.focus,
      'notes_summary', case when public.coach_active_scope(s.relationship_id,s.coach_id,s.organizador_id,s.jugador_id) then s.notes_summary end,
      'prep_message_to_student', s.prep_message_to_student,
      'status', s.status,
      'worked_on', s.worked_on,
      'cancellation_reason', s.cancellation_reason,
      'reverted_at', s.reverted_at,
      'balance_classes', COALESCE(b.balance_classes, 0),
      'created_at', s.created_at
    ) ORDER BY s.starts_at ASC
  ), '[]'::jsonb)
  INTO v_sessions
  FROM public.coach_sessions s
  JOIN public.riviera_coaches rc ON rc.id = s.coach_id
  LEFT JOIN public.riviera_jugadores rj ON rj.id = s.jugador_id
  LEFT JOIN public.coach_player_class_balances b ON b.relationship_id = s.relationship_id
  LEFT JOIN public.users u ON u.id = s.organizador_id
  LEFT JOIN public.organizador_game_modes ogm ON ogm.organizador_id = s.organizador_id
  WHERE s.coach_id = v_coach_id
    AND public.coach_active_scope(s.relationship_id,s.coach_id,s.organizador_id,s.jugador_id)
    AND (p_organizador_id IS NULL OR s.organizador_id = p_organizador_id)
    AND (p_status_filter IS NULL OR s.status = p_status_filter)
    AND s.starts_at >= v_from
    AND s.starts_at <= v_to;

  RETURN jsonb_build_object(
    'ok', true,
    'sessions', v_sessions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fetch_coach_agenda(uuid, text, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fetch_coach_agenda(uuid, text, timestamptz, timestamptz) TO authenticated, service_role;

-- ── Agenda del club: incluir mensaje público ────────────────────────────────
CREATE OR REPLACE FUNCTION public.fetch_club_coaching_agenda(
  p_organizador_id uuid,
  p_coach_id uuid DEFAULT NULL,
  p_from_date timestamptz DEFAULT NULL,
  p_to_date timestamptz DEFAULT NULL,
  p_status_filter text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_coach_id uuid := public.current_riviera_coach_id();
  v_is_master boolean := COALESCE(public.is_master_admin(), false);
  v_from timestamptz := COALESCE(p_from_date, now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to_date, now() + interval '90 days');
  v_sessions jsonb;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autenticado');
  END IF;

  IF v_caller <> p_organizador_id
     AND NOT v_is_master
     AND NOT (v_caller_coach_id IS NOT NULL AND (p_coach_id = v_caller_coach_id OR p_coach_id IS NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes autorización para consultar la agenda de este club.');
  END IF;

  IF v_caller <> p_organizador_id AND NOT v_is_master THEN
    p_coach_id := v_caller_coach_id;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'coach_id', s.coach_id,
      'coach_nombre', rc.nombre,
      'coach_code', rc.coach_code,
      'coach_foto', rc.foto_url,
      'jugador_id', s.jugador_id,
      'jugador_nombre', rj.nombre,
      'jugador_foto', rj.foto_url,
      'riviera_id', COALESCE(
        (SELECT i.riviera_id FROM public.riviera_official_player_identity i WHERE i.canonical_riviera_jugador_id = rj.id LIMIT 1),
        ''
      ),
      'relationship_id', s.relationship_id,
      'starts_at', s.starts_at,
      'ends_at', s.ends_at,
      'duration_minutes', s.duration_minutes,
      'court', s.court,
      'focus', s.focus,
      'notes_summary', case when public.coach_active_scope(s.relationship_id,s.coach_id,s.organizador_id,s.jugador_id) then s.notes_summary end,
      'prep_message_to_student', s.prep_message_to_student,
      'status', s.status,
      'worked_on', s.worked_on,
      'cancellation_reason', s.cancellation_reason,
      'reverted_at', s.reverted_at,
      'balance_classes', COALESCE(b.balance_classes, 0),
      'created_at', s.created_at
    ) ORDER BY s.starts_at ASC
  ), '[]'::jsonb)
  INTO v_sessions
  FROM public.coach_sessions s
  JOIN public.riviera_coaches rc ON rc.id = s.coach_id
  LEFT JOIN public.riviera_jugadores rj ON rj.id = s.jugador_id
  LEFT JOIN public.coach_player_class_balances b ON b.relationship_id = s.relationship_id
  WHERE s.organizador_id = p_organizador_id
    AND (v_caller=p_organizador_id OR v_is_master OR public.coach_active_scope(s.relationship_id,s.coach_id,s.organizador_id,s.jugador_id))
    AND (p_coach_id IS NULL OR s.coach_id = p_coach_id)
    AND (p_status_filter IS NULL OR s.status = p_status_filter)
    AND s.starts_at >= v_from
    AND s.starts_at <= v_to;

  RETURN jsonb_build_object(
    'ok', true,
    'sessions', v_sessions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fetch_club_coaching_agenda(uuid, uuid, timestamptz, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fetch_club_coaching_agenda(uuid, uuid, timestamptz, timestamptz, text) TO authenticated, service_role;

-- A bearer invitation alone only indicates whether it is usable.
create or replace function public.verify_student_invitation(p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare inv record; verified boolean;
begin
  select email,expires_at into inv from coach_student_invitations
    where token_hash=encode(extensions.digest(btrim(p_token)::bytea,'sha256'),'hex')
    and status='PENDING' and expires_at>now() and length(btrim(p_token))>=16;
  if not found then return jsonb_build_object('ok',false,'error','Invitación no disponible.'); end if;
  select exists(select from auth.users where id=auth.uid() and email_confirmed_at is not null
    and lower(btrim(email))=lower(btrim(inv.email))) into verified;
  return jsonb_build_object('ok',true,'expires_at',inv.expires_at,'is_email_verified',verified,
    'is_existing_account',verified and exists(select from coach_student_account_links where auth_user_id=auth.uid() and is_active),
    'email',case when verified then inv.email end);
end $$;
revoke all on function public.verify_student_invitation(text) from public;
grant execute on function public.verify_student_invitation(text) to anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.claim_student_invitation(
  p_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_email text;
  v_email_confirmed_at timestamptz;
  v_clean_token text := btrim(COALESCE(p_token, ''));
  v_hash text;
  v_invitation record;
  v_rid text;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Debes iniciar sesión con tu cuenta para vincular tu perfil.');
  END IF;

  SELECT lower(btrim(email)), email_confirmed_at INTO v_caller_email, v_email_confirmed_at
  FROM auth.users
  WHERE id = v_caller;

  IF v_email_confirmed_at IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Tu correo electrónico debe estar verificado antes de vincular tu perfil.'
    );
  END IF;

  -- Bloquear cuentas administrativas o de entrenador
  IF EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = v_caller
  ) OR EXISTS (
    SELECT 1 FROM public.organizador_game_modes WHERE organizador_id = v_caller
  ) OR EXISTS (
    SELECT 1 FROM public.riviera_coaches WHERE auth_user_id = v_caller
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Esta cuenta es administrativa o de entrenador. El acceso de alumno requiere una cuenta exclusiva de alumno.'
    );
  END IF;

  IF v_clean_token = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token de invitación no proporcionado.');
  END IF;

  v_hash := encode(extensions.digest(v_clean_token::bytea, 'sha256'), 'hex');

  SELECT * INTO v_invitation
  FROM public.coach_student_invitations
  WHERE token_hash = v_hash
  FOR UPDATE;

  IF v_invitation.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Invitación no encontrada.');
  END IF;

  IF (v_invitation.auth_user_id is not null and v_invitation.auth_user_id <> v_caller) OR v_invitation.status <> 'PENDING' OR v_invitation.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Esta invitación ya no está activa o ha expirado.');
  END IF;

  -- Comprobar que el usuario autenticado coincide con el correo invitado
  IF v_caller_email IS NULL OR lower(btrim(v_invitation.email)) IS DISTINCT FROM v_caller_email THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'La sesión no corresponde a esta invitación.'
    );
  END IF;

  -- Bloquear si el usuario ya está vinculado a otro alumno con Riviera ID distinto
  IF EXISTS (
    SELECT 1 FROM public.coach_student_account_links
    WHERE auth_user_id = v_caller AND jugador_id <> v_invitation.jugador_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Esta cuenta ya está vinculada a otro perfil deportivo de alumno con un Riviera ID diferente.'
    );
  END IF;

  -- Comprobar que el club mantiene relación con el alumno
  IF NOT EXISTS (
    SELECT 1 FROM public.coach_player_relationships
    WHERE organizador_id = v_invitation.organizador_id
      AND jugador_id = v_invitation.jugador_id AND status='ACTIVE'
      AND coach_id=v_invitation.coach_id
      AND EXISTS (SELECT FROM public.coach_club_memberships m
        WHERE m.coach_id=v_invitation.coach_id AND m.organizador_id=v_invitation.organizador_id AND m.status='ACTIVE')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El club no administra este perfil deportivo.');
  END IF;

  -- Vincular multiclub de forma segura
  INSERT INTO public.coach_student_account_links (
    organizador_id,
    jugador_id,
    auth_user_id,
    verification_method,
    is_active,
    student_email
  ) VALUES (
    v_invitation.organizador_id,
    v_invitation.jugador_id,
    v_caller,
    'STUDENT_AUTH_VERIFIED',
    true,
    v_caller_email
  ) ON CONFLICT (organizador_id, jugador_id) DO UPDATE
  SET auth_user_id = v_caller,
      is_active = true,
      student_email = v_caller_email,
      verification_method = 'STUDENT_AUTH_VERIFIED',
      deactivated_at = NULL,
      deactivated_by = NULL,
      updated_at = now()
  WHERE coach_student_account_links.auth_user_id=v_caller;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','Perfil ya vinculado.'); END IF;

  -- Asegurar metadatos STUDENT_ONLY de forma segura en auth.users
  UPDATE auth.users
  SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"account_type": "STUDENT_ONLY", "role": "student"}'::jsonb,
      raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || '{"account_type": "STUDENT_ONLY"}'::jsonb
  WHERE id = v_caller
    AND COALESCE(raw_app_meta_data->>'account_type', '') <> 'STUDENT_ONLY';

  -- Marcar invitación como aceptada
  UPDATE public.coach_student_invitations
  SET status = 'ACCEPTED',
      accepted_at = now(),
      accepted_by = v_caller,
      updated_at = now()
  WHERE id = v_invitation.id;

  SELECT i.riviera_id INTO v_rid
  FROM public.riviera_jugadores rj
  LEFT JOIN public.riviera_official_player_identity i ON i.canonical_riviera_jugador_id = rj.id
  WHERE rj.id = v_invitation.jugador_id;

  RETURN jsonb_build_object(
    'ok', true,
    'riviera_id', v_rid,
    'message', '¡Perfil deportivo vinculado exitosamente a tu cuenta de alumno!'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_student_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_student_invitation(text) TO authenticated, service_role;

notify pgrst,'reload schema';
commit;
