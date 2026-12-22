begin;
set local lock_timeout='3s';
-- Preserve all existing venues and their effective network default.
alter table public.wallet_venues
 add column max_accuracy integer not null default 50 check(max_accuracy between 1 and 100 and (max_accuracy<=50 or max_accuracy<=radius)),
 add column min_minutes integer check(min_minutes between 1 and 525600);
alter table public.wallet_visits add column via_wallet boolean not null default false;
-- Reuse the photo ownership rule without recalculating rankings for each history row.
create function public.wallet_verified_avatar(p_id uuid)
returns text language sql stable security definer set search_path=pg_catalog,public as $$
  select case when j.visible_publico and exists (
      select 1 from public.riviera_jugadores src
      where src.id = (avatar.parts)[2]::uuid
        and src.estado = 'activo' and src.visible_publico and src.foto_url = j.foto_url
        and (src.id = j.id or exists (
          select 1 from public.riviera_official_player_profile_link link
          where link.riviera_jugador_id = src.id and link.official_player_key = c.official_player_key
        ))
        and (src.organizador_id = (avatar.parts)[1]::uuid or exists (
          select 1 from public.coach_student_account_links account
          where account.jugador_id = src.id and account.is_active
            and account.auth_user_id = (avatar.parts)[1]::uuid
        ))
    ) then j.foto_url end
  from public.wallet_credentials c
  join public.riviera_jugadores j on j.id = c.verified_profile
  cross join lateral regexp_match(j.foto_url,
    '/jugadores-avatars/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})[.]jpg'
  ) as avatar(parts)
  where c.id = p_id and c.revoked_at is null and c.activated_at is not null and j.estado='activo'
$$;

revoke all on function public.wallet_verified_avatar(uuid) from public,anon,authenticated,service_role;
create or replace function public.wallet_pass_profile(p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select public.wallet_profile(p_id) || jsonb_build_object('level',j.nivel,'photo',public.wallet_verified_avatar(p_id))
 from public.wallet_credentials c join public.riviera_jugadores j on j.id=c.verified_profile where c.id=p_id
$$;
-- Fourth segment of the successful synchronization fingerprint is a one-way QR lookup.
create unique index wallet_native_lookup on public.wallet_passes ((split_part(fingerprint,':',4)))
 where issued_at is not null and fingerprint like 'v5:%';
create function public.wallet_reception_pass(p_digest text) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('credential',p.credential,'provider',p.provider,'binding',c.session_hash,'rid',c.riviera_id)
 from wallet_passes p join wallet_credentials c on c.id=p.credential
 where p.issued_at is not null and p.fingerprint like 'v5:%' and split_part(p.fingerprint,':',4)=p_digest
 and p_digest ~ '^[a-f0-9]{64}$' and c.revoked_at is null and c.activated_at is not null
 and c.selected_at is not null and c.session_hash is not null and c.session_until>now()
$$;
revoke all on function public.wallet_reception_pass(text) from public,anon,authenticated;
grant execute on function public.wallet_reception_pass(text) to service_role;
create or replace function public.wallet_network_v1(p_actor uuid,p_op text,p_input jsonb)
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
   if exists(select 1 from public.wallet_visits where player_key=who.official_player_key and voided_at is null
       and visited_at>clock_timestamp()-make_interval(mins=>case when club=p_actor then
        coalesce((select min_minutes from public.wallet_venues where club=p_actor),cfg.interval_minutes) else 1 end)) then return jsonb_build_object('error','duplicate');end if;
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
  insert into wallet_venues select v.* on conflict(club) do update set name=v.name,address=v.address,
    lat=v.lat,lng=v.lng,radius=v.radius,gps=v.gps,qr=v.qr,max_accuracy=v.max_accuracy,min_minutes=v.min_minutes;
  insert into wallet_network_audit(actor,operation,club,details) values(p_actor,'venue',v.club,
    jsonb_build_object('gps',v.gps,'qr',v.qr,'radius',v.radius,'max_accuracy',v.max_accuracy,'min_minutes',v.min_minutes));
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

create or replace function public.wallet_geo(p_session text,p_rid text,p_fix jsonb,p_club uuid,p_visit uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c wallet_credentials; v wallet_venues; clubs jsonb:='[]'; state jsonb; answer jsonb;
 lat1 float8:=(p_fix->>'lat')::float8; lng1 float8:=(p_fix->>'lng')::float8;
 acc float8:=(p_fix->>'accuracy')::float8; stamp bigint:=(p_fix->>'at')::bigint; distance float8;
begin
 perform 1 from membership_pilot_control where enabled for share;
 if not found then return jsonb_build_object('error','inactive');end if;
 select * into c from wallet_credentials where session_hash=p_session and riviera_id=p_rid and
  activated_at is not null and selected_at is not null and revoked_at is null for update;
 if not found or c.session_until<=clock_timestamp() or not card_status(p_rid) then return jsonb_build_object('error','inactive');end if;
 if (lat1 between -90 and 90 and lng1 between -180 and 180 and acc>0 and acc<=100
    and extract(epoch from clock_timestamp())*1000-stamp between -3000 and 30000) is not true
   then return jsonb_build_object('error','location');end if;
 state:=membership_state(c.official_player_key,clock_timestamp());
 if coalesce((state->>'remaining')::int,0)<=0 then return jsonb_build_object('error','quota');end if;
 for v in select * from wallet_venues where gps and (p_club is null or club=p_club) order by club for share loop
  distance:=12742000*asin(sqrt(least(1.0,sin(radians(v.lat-lat1)/2)^2+
    cos(radians(lat1))*cos(radians(v.lat))*sin(radians(v.lng-lng1)/2)^2)));
  if acc>v.max_accuracy or distance+acc>v.radius or wallet_network_27(v.club,'club','{}') ? 'error' then continue;end if;
  if p_club is null then
   clubs:=clubs||jsonb_build_array(jsonb_build_object('id',v.club,'name',v.name,'address',v.address));
  elsif p_visit is not null then
   -- Reutiliza bloqueo de credencial, autorización, intervalo, cupo y auditoría de QR.
   answer:=wallet_network_27(v.club,'confirm',jsonb_build_object('method','gps','visit',p_visit,
    'credential',c.id,'binding',p_session,'deadline',stamp+30000,'confirmed',true,
    'digest',encode(sha256(convert_to('geo:'||p_visit::text,'UTF8')),'hex')));
   if answer ? 'error' then return answer;end if;
   return jsonb_build_object('name',v.name,'remaining',membership_state(c.official_player_key,clock_timestamp())->'remaining');
  end if;
 end loop;
 if clubs='[]'::jsonb then return jsonb_build_object('error','outside');end if;
 return jsonb_build_object('clubs',clubs,'remaining',state->'remaining');
end $$;
revoke all on function wallet_network(uuid,text,jsonb),wallet_geo(text,text,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function wallet_network(uuid,text,jsonb),wallet_geo(text,text,jsonb,uuid,uuid) to service_role;
create or replace function public.wallet_activity_v1(p_actor uuid,p_scope text,p_session text,p_filter jsonb)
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
   select id,club,riviera_id,visited_at,voided_at,method,via_wallet,plan,player_key,visited_at at time zone 'America/Mexico_City' local_at
   from public.wallet_visits where ((p_scope='master' and (p_filter->>'club' is null or club=(p_filter->>'club')::uuid)) or (p_scope='club' and club=p_actor) or (p_scope='player' and player_key=k))
 ), filtered as (
   select * from scoped where (p_filter->>'start' is null or local_at::date>=(p_filter->>'start')::date)
    and (p_filter->>'end' is null or local_at::date<=(p_filter->>'end')::date)
    and (p_filter->>'plan' is null or plan=p_filter->>'plan')
    and (p_filter->>'method' is null or (case when via_wallet then 'wallet' when method='gps' then 'gps' else 'qr' end)=p_filter->>'method')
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
 'clubs',(select jsonb_agg(jsonb_build_object('name',coalesce((select w.name from wallet_venues w where w.club=byclub.club),public.get_organizador_display_name(club)),'total',n,'last',last_at) order by n desc,club) from byclub),
 'days',(select jsonb_agg(to_jsonb(d.*) order by d.d desc) from days d),
 'hours',(select jsonb_agg(to_jsonb(h.*) order by h.n desc,h.h) from hours h),
 'rows',(select jsonb_agg(to_jsonb(r) order by r.visited_at desc,r.id) from
   (select id,coalesce((select w.name from wallet_venues w where w.club=filtered.club),public.get_organizador_display_name(club)) as name,riviera_id,visited_at,voided_at,plan,case when via_wallet then 'wallet' else method end as method from filtered
    order by visited_at desc,id limit 25 offset coalesce((p_filter->>'offset')::int,0)) r)
 ) from valid);
end $$;
create or replace function public.wallet_activity(p_actor uuid,p_scope text,p_session text,p_filter jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb; k uuid;
begin
 if p_scope='club' and wallet_network(p_actor,'club','{}') ? 'error' then return null;end if;
 result:=wallet_activity_v1(p_actor,p_scope,p_session,p_filter);
 if result is null then return null;end if;
 if p_scope='player' then
  select official_player_key into strict k from wallet_credentials where session_hash=p_session and riviera_id=p_filter->>'rid' and selected_at is not null;
  if membership_state(k,now())->>'plan'='ID' then
    if coalesce((p_filter->>'offset')::int,0)<>0 then return null;end if;
    return jsonb_build_object('total',result->'total','day',result->'day','week',result->'week','month',result->'month','year',result->'year',
      'last',result->'last','rows',(select jsonb_agg(x) from (select x from jsonb_array_elements(nullif(result->'rows','null'::jsonb)) x limit 5) r));
  end if;
 else
  -- Mostrar el nombre del jugador solo en visitas de la cuenta que las registró.
  if p_scope='club' and jsonb_typeof(result->'rows')='array' then
    result:=jsonb_set(result,'{rows}',coalesce((
      select jsonb_agg(r.item || jsonb_build_object('photo',wallet_verified_avatar(v.credential),'name',coalesce(j.nombre,r.item->>'riviera_id')) order by r.ord)
      from jsonb_array_elements(result->'rows') with ordinality r(item,ord)
      join wallet_visits v on v.id=(r.item->>'id')::uuid and v.club=p_actor
      left join riviera_jugadores j on j.id=v.profile_id
    ),'[]'::jsonb));
  end if;
  return result || (select jsonb_build_object('black',count(distinct player_key) filter(where plan='BLACK'),
     'essential',count(distinct player_key) filter(where plan='ID')) from wallet_visits
    where ((p_scope='master' and (p_filter->>'club' is null or club=(p_filter->>'club')::uuid)) or (p_scope='club' and club=p_actor)) and voided_at is null
    and (p_filter->>'plan' is null or plan=p_filter->>'plan')
    and (p_filter->>'method' is null or (case when via_wallet then 'wallet' when method='gps' then 'gps' else 'qr' end)=p_filter->>'method')
    and (p_filter->>'player' is null or riviera_id=p_filter->>'player')
    and (p_filter->>'start' is null or (visited_at at time zone 'America/Mexico_City')::date>=(p_filter->>'start')::date)
    and (p_filter->>'end' is null or (visited_at at time zone 'America/Mexico_City')::date<=(p_filter->>'end')::date));
 end if;
 return result;
end $$;
create or replace function public.wallet_compact(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r record; home uuid; s jsonb; card jsonb;
begin
 select c.official_player_key k,c.riviera_id rid,j.id,j.nombre,j.categoria,j.genero
 into r from wallet_credentials c
 join riviera_official_player_identity i on i.official_player_key=c.official_player_key
   and i.riviera_id=c.riviera_id and i.canonical_riviera_jugador_id=c.verified_profile
 join riviera_jugadores j on j.id=c.verified_profile and j.visible_publico and j.estado='activo'
 where c.id=p_id and c.selected_at is not null and c.activated_at is not null and c.revoked_at is null;
 if not found then return null; end if;
 s:=membership_state(r.k,now());
 if s->>'plan'='BLACK' then
   card:=wallet_pass_profile(p_id);
 else
   home:=membership_home(r.k,r.id);
   card:=jsonb_build_object('photo',wallet_verified_avatar(p_id),'name',r.nombre,'rid',r.rid,'registration',
     case when home is not null then jsonb_build_object('name',get_organizador_display_name(home),
     'position',(select posicion from riviera_ranking_posicion_jugador_por_organizador(home,r.id,r.categoria::text,coalesce(r.genero::text,'M')))) end);
 end if;
 if card is null or s is null then return null; end if;
 return jsonb_build_object('state',s||jsonb_build_object('selected',true),'card',card);
end $$;
notify pgrst,'reload schema';
commit;
