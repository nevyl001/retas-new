begin;
alter table public.organizador_game_modes add column wallet_checkin boolean not null default false;
create table public.wallet_network_settings (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 interval_minutes integer check(interval_minutes between 1 and 525600),
 check(not enabled or interval_minutes is not null)
);
insert into public.wallet_network_settings default values;

create table public.wallet_visits (
 id uuid primary key, credential uuid not null references public.wallet_credentials(id),
 player_key uuid not null,profile_id uuid not null,riviera_id text not null,
 club uuid not null,actor uuid not null,method text not null check(method in ('camera','manual')),
 visited_at timestamptz not null default clock_timestamp(),
 voided_at timestamptz,voided_by uuid,reason text,
 check((voided_at is null)=(voided_by is null))
);
create index wallet_club_time on public.wallet_visits(club,visited_at desc);
create index wallet_player_time on public.wallet_visits(player_key,club,visited_at desc);
create table public.wallet_network_audit(
 id bigint generated always as identity primary key,at timestamptz not null default clock_timestamp(),
 actor uuid not null,operation text not null,club uuid,visit uuid,details jsonb
);
alter table public.wallet_network_audit enable row level security;
alter table public.wallet_visits enable row level security;
alter table public.wallet_network_settings enable row level security;
revoke all on public.wallet_network_audit,public.wallet_visits,public.wallet_network_settings from public,anon,authenticated;
alter table public.wallet_credentials add column mobile_hash text,add column mobile_until timestamptz,add column mobile_session text;
create function public.wallet_transfer(p_rid text,p_ticket text,p_session text,p_redeem boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if length(p_ticket) is distinct from 64 or length(p_session) is distinct from 64 then return false; end if;
 if not p_redeem then
   update public.wallet_credentials set mobile_hash=p_ticket,mobile_session=session_hash,mobile_until=now()+interval '90 seconds'
   where riviera_id=p_rid and activated_at is not null and revoked_at is null and session_hash=p_session and session_until>now();
 else
   update public.wallet_credentials set mobile_hash=null,mobile_until=null,mobile_session=null,session_hash=p_session
   where riviera_id=p_rid and mobile_hash=p_ticket and mobile_until>clock_timestamp() and revoked_at is null
   and activated_at is not null and session_hash=mobile_session and session_until>now();
 end if;
 return found;
end $$;

-- Todas las escrituras del club derivan del sujeto autenticado por el servidor.
create function public.wallet_network(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 cfg public.wallet_network_settings;
 who public.wallet_credentials;
 v public.wallet_visits;
 target uuid;
 master boolean;
 result jsonb;
begin
 select exists(select 1 from public.admin_users where user_id=p_actor) into master;
 if p_op in ('settings','grant','overview') then
   if not master then raise exception 'forbidden';end if;
   if p_op='settings' then
     update public.wallet_network_settings set enabled=(p_input->>'enabled')::boolean,
       interval_minutes=(p_input->>'minutes')::int;
   elsif p_op='grant' then
     target:=(p_input->>'club')::uuid;
     update public.organizador_game_modes set wallet_checkin=(p_input->>'enabled')::boolean
     where organizador_id=target and not public.is_student_only_account(target) and exists(select 1 from public.users where id=target);
     if not found then raise exception 'invalid club';end if;
   end if;
   if p_op<>'overview' then
     insert into public.wallet_network_audit(actor,operation,club,details) values(p_actor,p_op,target,
      jsonb_build_object('enabled',p_input->'enabled','minutes',p_input->'minutes'));
   end if;
   return jsonb_build_object(
    'settings',(select to_jsonb(s) from public.wallet_network_settings s),
    'clubs',(select jsonb_agg(jsonb_build_object('id',u.id,'name',public.get_organizador_display_name(u.id),'enabled',g.wallet_checkin,
     'total',(select count(*) from public.wallet_visits where club=u.id and voided_at is null)) order by u.id)
     from public.users u join public.organizador_game_modes g on g.organizador_id=u.id where not public.is_student_only_account(u.id)),
    'issued',(select count(distinct credential) from public.wallet_passes where issued_at is not null),
    'active',(select count(*) from public.wallet_credentials where activated_at is not null and revoked_at is null),
    'revoked',(select count(*) from public.wallet_credentials where revoked_at is not null),
    'providers',(select jsonb_agg(to_jsonb(a)) from (select provider,count(issued_at) issued,count(*) filter(where installed) installed,
      count(last_error) errors,count(*) filter(where last_error is not null and next_sync is not null) retries from public.wallet_passes group by provider) a),
    'audit',(select jsonb_agg(to_jsonb(a)) from (select * from public.wallet_network_audit order by id desc limit 50) a));
 end if;
 select * into cfg from public.wallet_network_settings for share;
 if not cfg.enabled or cfg.interval_minutes is null or p_actor is null or public.is_student_only_account(p_actor)
   then return jsonb_build_object('error','forbidden'); end if;
 perform 1 from public.organizador_game_modes g join public.users u on g.organizador_id=u.id
  where g.organizador_id=p_actor and g.wallet_checkin for share of g;
 if not found then return jsonb_build_object('error','forbidden');end if;
 if p_op='club' then return jsonb_build_object('name',public.get_organizador_display_name(p_actor),'minutes',cfg.interval_minutes);end if;
 if p_op='void' then
   update public.wallet_visits set voided_at=clock_timestamp(),voided_by=p_actor,reason=left(trim(p_input->>'reason'),160)
    where club=p_actor and id=(p_input->>'visit')::uuid and voided_at is null and length(trim(p_input->>'reason'))>=3 returning * into v;
   if not found then return jsonb_build_object('error','conflict');end if;
 elsif p_op in ('scan','confirm') then
   select * into who from public.wallet_credentials where id=(p_input->>'credential')::uuid and activated_at is not null
     and revoked_at is null for update;
   if not found or who.official_player_key is null or public.wallet_pass_profile(who.id)->>'photo' is null then
     return jsonb_build_object('error','inactive');end if;
   if p_op='scan' then
     insert into public.wallet_network_audit(actor,operation,club,details) values(p_actor,p_op,p_actor,jsonb_build_object('credential',who.id));
     return (select jsonb_build_object('previous',count(*),'last',max(visited_at)) from public.wallet_visits
       where player_key=who.official_player_key and club=p_actor and voided_at is null);
   end if;
   if p_input->>'confirmed' is distinct from 'true' then return jsonb_build_object('error','unconfirmed');end if;
   target:=(p_input->>'visit')::uuid;
   select * into v from public.wallet_visits where id=target;
   if found then
     if v.club=p_actor and v.credential=who.id and v.voided_at is null then return jsonb_build_object('id',v.id,'repeated',true);end if;
     return jsonb_build_object('error','conflict');
   end if;
   if exists(select 1 from public.wallet_visits where player_key=who.official_player_key and club=p_actor and voided_at is null
       and visited_at>clock_timestamp()-make_interval(mins=>cfg.interval_minutes)) then return jsonb_build_object('error','duplicate');end if;
   insert into public.wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
    values(target,who.id,who.official_player_key,who.verified_profile,who.riviera_id,p_actor,p_actor,p_input->>'method') returning * into v;
 else raise exception 'unknown';end if;
 insert into public.wallet_network_audit(actor,operation,club,visit) values(p_actor,p_op,p_actor,v.id);
 update public.wallet_passes set next_sync=now(),attempts=0,changed_at=clock_timestamp()
 where credential in (select id from public.wallet_credentials where official_player_key=v.player_key and revoked_at is null);
 return jsonb_build_object('id',v.id,'at',v.visited_at,'voided',v.voided_at is not null);
end $$;

create function public.wallet_activity(p_actor uuid,p_scope text,p_session text,p_filter jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare k uuid; today date:=(now() at time zone 'America/Mexico_City')::date;
begin
 if p_scope is null then return null;end if;
 if p_scope='player' then
   select official_player_key into k from public.wallet_credentials where session_hash=p_session and session_until>now()
     and riviera_id=p_filter->>'rid' and revoked_at is null and activated_at is not null;
   if k is null then return null;end if;
 elsif p_scope='club' then
   if public.wallet_network(p_actor,'club','{}') ? 'error' then return null;end if;
 elsif p_scope<>'master' or not exists(select 1 from public.admin_users where user_id=p_actor) then return null;
 end if;
 return (with scoped as (
   select id,club,riviera_id,visited_at,voided_at,method,player_key,visited_at at time zone 'America/Mexico_City' local_at
   from public.wallet_visits where (p_scope='master' or (p_scope='club' and club=p_actor) or (p_scope='player' and player_key=k))
 ), filtered as (
   select * from scoped where (p_filter->>'start' is null or local_at::date>=(p_filter->>'start')::date)
    and (p_filter->>'end' is null or local_at::date<=(p_filter->>'end')::date)
    and (p_filter->>'player' is null or riviera_id=p_filter->>'player')
 ), valid as (select * from filtered where voided_at is null),
 people as (select player_key,count(*) n,min(visited_at) first_in_range from valid group by player_key),
 byclub as (select club,count(*) n,max(visited_at) last_at from valid group by club),
 days as (select local_at::date d,count(*) n from valid group by 1),
 hours as (select extract(hour from local_at) h,count(*) n from valid group by 1)
 select jsonb_build_object(
 'total',count(*),'unique',count(distinct player_key),'last',max(visited_at),
 'day',count(*) filter(where local_at::date=today),'week',count(*) filter(where local_at>=date_trunc('week',today::timestamp)),
 'month',count(*) filter(where local_at>=date_trunc('month',today::timestamp)),
 'year',count(*) filter(where local_at>=date_trunc('year',today::timestamp)),
 'repeat',(select count(*) from people where n>1),
 'first',(select count(*) from people p where not exists(select 1 from scoped s where s.player_key=p.player_key and s.voided_at is null and s.visited_at<p.first_in_range)),
 'average',coalesce(round(count(*)::numeric/nullif(count(distinct player_key),0),2),0),
 'clubs',(select jsonb_agg(jsonb_build_object('name',public.get_organizador_display_name(club),'total',n,'last',last_at) order by n desc,club) from byclub),
 'days',(select jsonb_agg(to_jsonb(d) order by d.d desc) from days d),
 'hours',(select jsonb_agg(to_jsonb(h) order by h.n desc,h.h) from hours h),
 'rows',(select jsonb_agg(to_jsonb(r) order by r.visited_at desc,r.id) from
   (select id,public.get_organizador_display_name(club) as name,riviera_id,visited_at,voided_at,method from filtered
    order by visited_at desc,id limit 25 offset coalesce((p_filter->>'offset')::int,0)) r)
 ) from valid);
end $$;
revoke all on function public.wallet_network(uuid,text,jsonb),public.wallet_activity(uuid,text,text,jsonb),public.wallet_transfer(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.wallet_network(uuid,text,jsonb),public.wallet_activity(uuid,text,text,jsonb),public.wallet_transfer(text,text,text,boolean) to service_role;
create function public.wallet_network_profile(p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 with base as materialized (select public.wallet_sports(p_id) card,official_player_key from public.wallet_credentials where id=p_id),
 visits as (select club,count(*) n from public.wallet_visits v join base b on v.player_key=b.official_player_key
   where v.voided_at is null group by club),
 sport as (select x->>'clubId' club_id,x from base b cross join lateral jsonb_array_elements(b.card->'clubs') x),
 combined as (select coalesce(x,jsonb_build_object('name',public.get_organizador_display_name(club),'events',0)) - 'clubId'
    ||jsonb_build_object('visits',coalesce(n,0)) as entry,coalesce(club_id,club::text) k
   from sport full join visits on club::text=club_id)
 select card || jsonb_build_object('visits',coalesce((select sum(n) from visits),0),
   'clubs',coalesce((select jsonb_agg(entry order by entry->>'name',k) from combined),'[]'::jsonb))
 from base where card is not null
$$;
revoke all on function public.wallet_network_profile(uuid) from public,anon,authenticated;
grant execute on function public.wallet_network_profile(uuid) to service_role;
-- Solo se completan datos ausentes tras una comprobación presencial por el administrador.
create function public.wallet_complete_contact(p_actor uuid,p_rid text,p_profile uuid,p_email text,p_phone text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from public.admin_users where user_id=p_actor) then return false;end if;
 perform 1 from public.riviera_official_player_identity where riviera_id=p_rid and canonical_riviera_jugador_id=p_profile for update;
 if not found then return false; end if;
 update public.riviera_jugadores set
   email=case when nullif(trim(email),'') is null then p_email else email end,telefono=case when nullif(trim(telefono),'') is null then p_phone else telefono end
 where id=p_profile and estado='activo' and (nullif(trim(email),'') is null or nullif(trim(telefono),'') is null)
   and (nullif(trim(email),'') is not null or coalesce(p_email,'') like '%@%.%')
   and (nullif(trim(telefono),'') is not null or coalesce(p_phone,'') ~ '^[0-9]{8,15}$');
 if not found then return false;end if;
 insert into public.wallet_network_audit(actor,operation,details) values(p_actor,'complete_contact',jsonb_build_object('profile',p_profile));
 return true;
end $$;
revoke all on function public.wallet_complete_contact(uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.wallet_complete_contact(uuid,text,uuid,text,text) to service_role;
commit;
