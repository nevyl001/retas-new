begin;
set local search_path=pg_catalog,public;
-- Solo configuración de sedes. Las coordenadas del jugador son parámetros efímeros.
create table public.wallet_venues(
 club uuid primary key, name text not null check(length(trim(name)) between 1 and 100),
 address text not null check(length(address)<=240),
 lat double precision check(lat between -90 and 90),
 lng double precision check(lng between -180 and 180),
 radius integer not null default 100 check(radius between 10 and 1000),
 gps boolean not null default false, qr boolean not null default true,
 check ((lat is null)=(lng is null)), check(not gps or lat is not null)
);
alter table wallet_venues enable row level security;
revoke all on wallet_venues from public,anon,authenticated,service_role;
alter table wallet_visits drop constraint wallet_visits_method_check,
 add constraint wallet_visits_method_check check(method in ('manual','camera','gps'));

alter function wallet_network(uuid,text,jsonb) rename to wallet_network_27;
revoke all on function wallet_network_27(uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.wallet_network(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v wallet_venues; result jsonb;
begin
 if p_op='venue' then
  if not exists(select from admin_users where user_id=p_actor) then raise exception 'forbidden'; end if;
  select * into v from jsonb_populate_record(null::wallet_venues,p_input);
  if not exists(select from organizador_game_modes where organizador_id=v.club) or is_student_only_account(v.club)
   then raise exception 'invalid venue';end if;
  insert into wallet_venues select v.* on conflict(club) do update set name=v.name,address=v.address,
    lat=v.lat,lng=v.lng,radius=v.radius,gps=v.gps,qr=v.qr;
  insert into wallet_network_audit(actor,operation,club,details) values(p_actor,'venue',v.club,
    jsonb_build_object('gps',v.gps,'qr',v.qr,'radius',v.radius));
  p_op:='overview';
 end if;
 if p_op in ('scan','confirm','club') then
   select * into v from wallet_venues where club=p_actor for share;
   if p_op<>'club' and (v.qr is false or coalesce(p_input->>'method','camera') not in ('manual','camera'))
     then return jsonb_build_object('error','forbidden');end if;
 end if;
 result:=wallet_network_27(p_actor,p_op,p_input);
 if result ? 'error' then return result;end if;
 if p_op='club' then return result||jsonb_build_object('qr',coalesce(v.qr,true),'name',coalesce(v.name,result->>'name'));end if;
 if p_op in ('overview','settings','grant') then
   return result||jsonb_build_object('venues',(select jsonb_object_agg(t.club,to_jsonb(t)) from wallet_venues t));
 end if;
 return result;
end $$;

create function public.wallet_geo(p_session text,p_rid text,p_fix jsonb,p_club uuid,p_visit uuid)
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
 if (lat1 between -90 and 90 and lng1 between -180 and 180 and acc>0 and acc<=50
    and extract(epoch from clock_timestamp())*1000-stamp between -3000 and 30000) is not true
   then return jsonb_build_object('error','location');end if;
 state:=membership_state(c.official_player_key,clock_timestamp());
 if coalesce((state->>'remaining')::int,0)<=0 then return jsonb_build_object('error','quota');end if;
 for v in select * from wallet_venues where gps and (p_club is null or club=p_club) order by club for share loop
  distance:=12742000*asin(sqrt(least(1.0,sin(radians(v.lat-lat1)/2)^2+
    cos(radians(lat1))*cos(radians(v.lat))*sin(radians(v.lng-lng1)/2)^2)));
  if distance+acc>v.radius or wallet_network_27(v.club,'club','{}') ? 'error' then continue;end if;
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
-- Conservar ámbito, paginación y políticas del historial. Usar filas completas en días y horas.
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
   select id,club,riviera_id,visited_at,voided_at,method,player_key,visited_at at time zone 'America/Mexico_City' local_at
   from public.wallet_visits where ((p_scope='master' and (p_filter->>'club' is null or club=(p_filter->>'club')::uuid)) or (p_scope='club' and club=p_actor) or (p_scope='player' and player_key=k))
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
 'clubs',(select jsonb_agg(jsonb_build_object('name',coalesce((select w.name from wallet_venues w where w.club=byclub.club),public.get_organizador_display_name(club)),'total',n,'last',last_at) order by n desc,club) from byclub),
 'days',(select jsonb_agg(to_jsonb(d.*) order by d.d desc) from days d),
 'hours',(select jsonb_agg(to_jsonb(h.*) order by h.n desc,h.h) from hours h),
 'rows',(select jsonb_agg(to_jsonb(r) order by r.visited_at desc,r.id) from
   (select id,coalesce((select w.name from wallet_venues w where w.club=filtered.club),public.get_organizador_display_name(club)) as name,riviera_id,visited_at,voided_at,method from filtered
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
      select jsonb_agg(r.item || jsonb_build_object('name',coalesce(j.nombre,r.item->>'riviera_id')) order by r.ord)
      from jsonb_array_elements(result->'rows') with ordinality r(item,ord)
      join wallet_visits v on v.id=(r.item->>'id')::uuid and v.club=p_actor
      left join riviera_jugadores j on j.id=v.profile_id
    ),'[]'::jsonb));
  end if;
  return result || (select jsonb_build_object('black',count(distinct player_key) filter(where plan='BLACK'),
     'essential',count(distinct player_key) filter(where plan='ID')) from wallet_visits
    where ((p_scope='master' and (p_filter->>'club' is null or club=(p_filter->>'club')::uuid)) or (p_scope='club' and club=p_actor)) and voided_at is null
    and (p_filter->>'player' is null or riviera_id=p_filter->>'player')
    and (p_filter->>'start' is null or (visited_at at time zone 'America/Mexico_City')::date>=(p_filter->>'start')::date)
    and (p_filter->>'end' is null or (visited_at at time zone 'America/Mexico_City')::date<=(p_filter->>'end')::date));
 end if;
 return result;
end $$;
notify pgrst,'reload schema';
commit;
