-- Solo lectura. Usar únicamente en una base de ensayo autorizada.
begin read only;
with targets(name) as (
  values ('admin_users'),('riviera_jugadores'),('coach_student_account_links'),
  ('riviera_official_player_identity'),('riviera_official_player_profile_link'),
  ('_edge_rate_limits'),('wallet_credentials'),('wallet_devices'),('wallet_passes'),('wallet_audit')
)
select t.name, r.rolname, c.relrowsecurity as rls, r.rolbypassrls,
 has_schema_privilege(r.oid,'public','CREATE') as creates_public,
 has_table_privilege(r.oid,c.oid,'SELECT') as reads_all_columns,
 has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE') as writes,
 has_table_privilege(r.oid,c.oid,'TRUNCATE,TRIGGER,REFERENCES') as structural
from targets t cross join pg_roles r
left join pg_class c on c.oid=to_regclass('public.'||t.name)
where r.rolname in ('anon','authenticated','service_role') order by 1,2;

select tablename, policyname, roles, cmd, qual, with_check from pg_policies
where schemaname='public' and (tablename like 'wallet_%' or tablename in
('admin_users','riviera_jugadores','coach_student_account_links','riviera_official_player_identity',
'riviera_official_player_profile_link','_edge_rate_limits')) order by 1,2;

select p.oid::regprocedure as signature, p.prosecdef, p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon_exec,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as user_exec,
 has_function_privilege('service_role',p.oid,'EXECUTE') as service_exec
from pg_proc p where p.pronamespace='public'::regnamespace and
(p.prosecdef or p.proname like 'wallet_%' or p.proname in
('check_rate_limit','is_master_admin','riviera_ranking_posicion_sitio_oficial_global')) order by 1;
rollback;
