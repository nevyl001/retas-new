-- Duplicate check-ins report when the next visit is possible, using the configured
-- interval (venue min_minutes, else wallet_network_settings.interval_minutes; 1 minute
-- across clubs). Venues gain an optional IANA time zone for displaying that time.
-- Rollback: supabase/rollback-0209-wallet-retry.sql
begin;
alter table public.wallet_venues add column if not exists time_zone text;
create or replace function public.wallet_network_v1(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 cfg public.wallet_network_settings;
 who public.wallet_credentials;
 v public.wallet_visits;
 target uuid;
 master boolean;
 result jsonb;
 checked_at timestamptz;
 same_at timestamptz;
 other_at timestamptz;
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
   if not found or who.official_player_key is null or (case when p_input->>'method'='gps' then public.wallet_pass_profile(who.id) is null else public.wallet_pass_profile(who.id)->>'photo' is null end) then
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
   checked_at:=clock_timestamp();
   select max(visited_at) filter(where club=p_actor)+make_interval(mins=>
           coalesce((select min_minutes from public.wallet_venues where club=p_actor),cfg.interval_minutes)),
          max(visited_at) filter(where club<>p_actor)+interval '1 minute'
     into same_at,other_at from public.wallet_visits
    where player_key=who.official_player_key and voided_at is null;
   if same_at>checked_at or other_at>checked_at then
     return jsonb_build_object('error','duplicate','scope',case when same_at>checked_at then 'club' else 'network' end,
       'nextAt',to_char(greatest(case when same_at>checked_at then same_at end,case when other_at>checked_at then other_at end) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       'serverAt',to_char(checked_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       'zone',coalesce((select time_zone from public.wallet_venues where club=p_actor),'America/Mexico_City'));
   end if;
   insert into public.wallet_visits(id,credential,player_key,profile_id,riviera_id,club,actor,method)
    values(target,who.id,who.official_player_key,who.verified_profile,who.riviera_id,p_actor,p_actor,p_input->>'method') returning * into v;
 else raise exception 'unknown';end if;
 insert into public.wallet_network_audit(actor,operation,club,visit) values(p_actor,p_op,p_actor,v.id);
 update public.wallet_passes set next_sync=now(),attempts=0,changed_at=clock_timestamp()
 where credential in (select id from public.wallet_credentials where official_player_key=v.player_key and revoked_at is null);
 return jsonb_build_object('id',v.id,'at',v.visited_at,'voided',v.voided_at is not null);
end $$;

create or replace function public.wallet_network(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v wallet_venues; result jsonb;
begin
 if p_op='venue' then
  if not exists(select from admin_users where user_id=p_actor) then raise exception 'forbidden'; end if;
  select * into v from jsonb_populate_record(null::wallet_venues,p_input);
  if not exists(select from organizador_game_modes where organizador_id=v.club) or is_student_only_account(v.club)
   then raise exception 'invalid venue';end if;
  v.max_accuracy:=coalesce(v.max_accuracy,(select max_accuracy from wallet_venues where club=v.club),50);
  if not (p_input ? 'min_minutes') then v.min_minutes:=(select min_minutes from wallet_venues where club=v.club);end if;
  v.time_zone:=coalesce(v.time_zone,(select time_zone from wallet_venues where club=v.club));
  if v.time_zone is not null and not exists(select from pg_timezone_names where name=v.time_zone) then raise exception 'invalid timezone';end if;
  insert into wallet_venues select v.* on conflict(club) do update set name=v.name,address=v.address,
    lat=v.lat,lng=v.lng,radius=v.radius,gps=v.gps,qr=v.qr,max_accuracy=v.max_accuracy,min_minutes=v.min_minutes,time_zone=v.time_zone;
  insert into wallet_network_audit(actor,operation,club,details) values(p_actor,'venue',v.club,
    jsonb_build_object('gps',v.gps,'qr',v.qr,'radius',v.radius,'max_accuracy',v.max_accuracy,'min_minutes',v.min_minutes,'time_zone',v.time_zone));
  p_op:='overview';
 end if;
 if p_op in ('scan','confirm','club') then
   select * into v from wallet_venues where club=p_actor for share;
   if p_op<>'club' and (v.qr is false or coalesce(p_input->>'method','camera') not in ('manual','camera'))
     then return jsonb_build_object('error','forbidden');end if;
 end if;
 result:=wallet_network_27(p_actor,p_op,p_input);
 if result ? 'error' then return result;end if;
 if p_op='confirm' and p_input->>'native'='true' and not (result ? 'repeated') then
   update wallet_visits set via_wallet=true where id=(result->>'id')::uuid and club=p_actor;
 end if;
 if p_op='club' then return result||jsonb_build_object('minutes',coalesce(v.min_minutes,(result->>'minutes')::int),'qr',coalesce(v.qr,true),'name',coalesce(v.name,result->>'name'));end if;
 if p_op in ('overview','settings','grant') then
   return result||jsonb_build_object('venues',(select jsonb_object_agg(t.club,to_jsonb(t)) from wallet_venues t));
 end if;
 return result;
end $$;
commit;
