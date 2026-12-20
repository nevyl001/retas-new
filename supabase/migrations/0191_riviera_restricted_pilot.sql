begin;
create table public.membership_pilot_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
insert into public.membership_pilot_control default values;
create table public.membership_pilot_players (
 player uuid primary key references public.riviera_official_player_identity(official_player_key),
 profile uuid not null, rid text not null unique
);
alter table public.membership_pilot_control enable row level security;
alter table public.membership_pilot_players enable row level security;
revoke all on public.membership_pilot_control,public.membership_pilot_players from public,anon,authenticated,service_role;

create function public.membership_pilot(p_actor uuid default null,p_op text default 'read',p_rid text default null,p_enabled boolean default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare k uuid; j uuid;
begin
 if p_op is distinct from 'read' then
  if p_enabled is null or not exists(select from admin_users where user_id=p_actor) then raise exception 'forbidden'; end if;
  perform 1 from membership_pilot_control for update;
  if p_op='player' then
    select official_player_key,canonical_riviera_jugador_id into strict k,j from riviera_official_player_identity where riviera_id=p_rid for update;
    if p_enabled then
      if not exists(select from riviera_jugadores where id=j and estado='activo' and visible_publico) then raise exception 'inactive';end if;
      insert into membership_pilot_players values(k,j,p_rid) on conflict do nothing;
    else
      delete from membership_pilot_players where player=k;
    end if;
  elsif p_op='switch' then
    update membership_pilot_control set enabled=p_enabled;
  else raise exception 'bad operation';end if;
  if not p_enabled then
    update wallet_credentials set code_hash=null,session_hash=null,session_until=null,code_until=null,mobile_hash=null
      where k is null or official_player_key=k;
    update wallet_challenges set proof=null,challenge='',expires=now() where k is null or identity_key=k;
  end if;
  insert into wallet_network_audit(actor,operation,details) values(p_actor,'pilot_'||p_op,jsonb_build_object('rid',p_rid,'enabled',p_enabled));
 end if;
 return jsonb_build_object('enabled',(select enabled from membership_pilot_control),
 'ids',coalesce((select jsonb_agg(p.rid order by p.rid) from membership_pilot_players p
 join riviera_official_player_identity i on i.official_player_key=p.player and i.riviera_id=p.rid and i.canonical_riviera_jugador_id=p.profile
 join riviera_jugadores j2 on j2.id=p.profile where j2.estado='activo' and j2.visible_publico),'[]'::jsonb));
end $$;
revoke all on function public.membership_pilot(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.membership_pilot(uuid,text,text,boolean) to service_role;
-- Un envío por reto validado. El destino solo sale hacia el servicio privado.
alter table public.wallet_challenges add column delivered_for timestamptz;
create function public.membership_pilot_mail(p_rid text,p_proof text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare recipient text;
begin
 update wallet_challenges c set delivered_for=c.sent
 from membership_pilot_players p join riviera_official_player_identity i on i.official_player_key=p.player
 join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where p.rid=p_rid and p.profile=j.id and i.riviera_id=p.rid and j.visible_publico and j.estado='activo'
 and c.identity_key=p.player and c.rid=p.rid and c.profile_id=j.id and c.revision=j.xmin::text
 and c.proof=p_proof and length(p_proof)=43 and c.expires>clock_timestamp() and c.attempts<5 and c.sends<=3
 and c.delivered_for is distinct from c.sent and (select enabled from membership_pilot_control)
 returning lower(trim(j.email)) into recipient;
 return recipient;
end $$;
revoke all on function public.membership_pilot_mail(text,text) from public,anon,authenticated;
grant execute on function public.membership_pilot_mail(text,text) to service_role;
commit;
