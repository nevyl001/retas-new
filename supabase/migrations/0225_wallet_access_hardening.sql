-- Only the historical backup ACL changes. No changes to the source tables.
begin;
set local lock_timeout = '3s';
do $$
declare
  target regprocedure;
  keep_user boolean;
  keep_service boolean;
begin
  if to_regclass('public._backup_0180_americano_correccion_ajustes') is not null then
    alter table public._backup_0180_americano_correccion_ajustes enable row level security;
    revoke all privileges on public._backup_0180_americano_correccion_ajustes
      from public, anon, authenticated;
  end if;

  -- Preserve effective grants even where EXECUTE was inherited via PUBLIC.
  -- Leave public invitation verification and policy helpers untouched.
  for target in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and p.proname in (
        'accept_coach_club_invitation','adjust_coach_student_classes','archive_coach_from_club',
        'assign_coach_classes','cancel_coach_class','cancel_coach_club_invitation',
        'credit_coach_class_package','deactivate_coach_from_club','deactivate_student_access',
        'finalize_coach_removal_from_club','get_club_coach_detail','link_existing_coach_to_club',
        'lookup_coach_for_invitation','reactivate_student_access','reassign_student_coach',
        'remove_coach_from_club','reschedule_coach_class','revert_coach_class_session',
        'schedule_coach_class','unarchive_coach_from_club','update_coach_club_membership_settings',
        'coach_audit_write','_allocate_riviera_coach_code'
      )
  loop
    keep_user := has_function_privilege('authenticated',target,'EXECUTE');
    keep_service := has_function_privilege('service_role',target,'EXECUTE');
    execute format('revoke execute on function %s from public, anon', target);
    -- Internal helpers run inside owner-authorized functions only.
    if (select proname from pg_proc where oid=target) in ('coach_audit_write','_allocate_riviera_coach_code') then
      execute format('revoke execute on function %s from authenticated', target);
    elsif keep_user then
      execute format('grant execute on function %s to authenticated', target);
    end if;
    if keep_service then
      execute format('grant execute on function %s to service_role', target);
    end if;
  end loop;
end $$;
commit;
