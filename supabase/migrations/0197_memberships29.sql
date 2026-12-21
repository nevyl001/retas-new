begin;
set local lock_timeout='3s';
alter table membership_plans drop constraint membership_plans_check;
update membership_plans set mxn=99 where plan='BLACK';
alter table membership_plans add check((plan='BLACK' and mxn>0) or (plan='ID' and mxn=0));
alter table membership_orders drop constraint membership_orders_mxn_check,alter column mxn drop default,add check(mxn>0);
alter table membership_periods add column cancelled_at timestamptz;
create table membership_origin(
 player uuid primary key references riviera_official_player_identity(official_player_key),
 club uuid not null references users(id),actor uuid not null,reason text not null,at timestamptz default now());
alter table membership_origin enable row level security;
revoke all on membership_origin from anon,authenticated,public,service_role;
-- Earliest documented registration, never sports debut, visit or score.
create function membership_home(k uuid,j uuid) returns uuid language sql stable set search_path=pg_catalog,public as $$
 select coalesce((select club from membership_origin where player=k),
 (with registrations as (
  select organizador_id,created_at,rank() over(order by created_at nulls first) n from riviera_jugadores
  where id=j or id in(select riviera_jugador_id from riviera_official_player_profile_link where official_player_key=k))
 select case when count(distinct organizador_id)=1 and count(*)=count(organizador_id)
 and count(*)=count(created_at) then min(organizador_id::text)::uuid end from registrations where n=1))
$$;
revoke all on function membership_home(uuid,uuid) from public,anon,authenticated,service_role;

-- The verified session and initial selection commit together.
create or replace function public.card_otp(p_rid text,p_challenge text,p_proof text,p_email text,p_phone text,p_session text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare person record; existing wallet_credentials; result text; cid uuid;
begin
 perform 1 from membership_pilot_control where enabled for share;
 if not found then return null; end if;
 select i.official_player_key k,j.id into person from riviera_official_player_identity i
 join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where i.riviera_id=p_rid and j.visible_publico and j.estado='activo' for update of i for share of j;
 if not found then return null; end if;
 select * into existing from wallet_credentials where official_player_key=person.k or riviera_id=p_rid for update;
 if found and (existing.revoked_at is not null or existing.official_player_key is distinct from person.k or
   existing.verified_profile<>person.id or existing.riviera_id<>p_rid) then return null;end if;
 if p_session is not null and (p_session !~ '^[0-9a-f]{64}$' or not exists(
    select from wallet_challenges where identity_key=person.k and delivered_for=sent and proof is not null
 )) then return null;end if;
 -- Reutiliza la comprobación canónica, los límites y la caducidad de 0188.
 result:=wallet_otp(p_rid,p_challenge,p_proof,p_email,p_phone,p_session);
 if p_session is null then return result;end if;
 if result is distinct from 'pending' then return null;end if;
 update wallet_challenges set proof=null,challenge='',expires=clock_timestamp() where identity_key=person.k;
 insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,session_hash,session_until)
 values(person.k,person.id,p_rid,clock_timestamp(),p_session,clock_timestamp()+interval '8 hours')
 on conflict (official_player_key) do update set session_hash=excluded.session_hash,session_until=excluded.session_until,
 activated_at=coalesce(wallet_credentials.activated_at,excluded.activated_at),mobile_hash=null,code_hash=null,code_until=null
 where wallet_credentials.revoked_at is null and wallet_credentials.verified_profile=excluded.verified_profile
 and wallet_credentials.riviera_id=excluded.riviera_id returning id into strict cid;
 update wallet_credentials set selected_at=clock_timestamp() where id=cid and selected_at is null;
 if found then
  insert into membership_events(player,op,details) values(person.k,'select',jsonb_build_object('plan',membership_state(person.k,now())->>'plan'));
 end if;
 insert into wallet_audit(credential,operation) values(cid,'email_otp_session');
 return 'ok';
end $$;
create or replace function public.membership_state(k uuid,ts timestamptz) returns jsonb
 language sql stable set search_path=pg_catalog,public as $$
 with a as (
 select max(ends) paid from membership_periods where player=k and cancelled_at is null and starts<=ts
 ), b as (
 select a.paid, g.ends, g.id is not null and g.removed is null and (g.ends is null or g.ends>ts) gift,
 g.removed,g.id, date_trunc('month',ts at time zone 'America/Mexico_City') m
 from a left join lateral (select * from membership_gifts where player=k and starts<=ts order by starts desc limit 1) g on true
 ), c as (
 select *, case when gift or paid>ts then 'BLACK' else 'ID' end plan,
 (select count(*) from wallet_visits where player_key=k and voided_at is null
 and visited_at>=m at time zone 'America/Mexico_City' and visited_at<(m+interval '1 month') at time zone 'America/Mexico_City') used
 from b)
 select jsonb_build_object('plan',plan,'asOf',ts,'gift',gift,'giftEnd',coalesce(removed,ends),'hadGift',id is not null,
 'paidEnd',(select max(ends) from membership_periods where player=k and cancelled_at is null),'used',used,'quota',quota,'remaining',greatest(0,quota-used),
 'reset',(m+interval '1 month')::date,'today',(ts at time zone 'America/Mexico_City')::date,
 'price',(select mxn from membership_plans where plan='BLACK'),'pending',(select id from membership_orders where player=k and confirmed is null and rejected_at is null),
 'pendingAt',(select created from membership_orders where player=k and confirmed is null and rejected_at is null),
 'limits',(select jsonb_object_agg(plan,quota) from membership_plans))
 from c join membership_plans using(plan)
$$;

create or replace function public.membership_player(p_session text,p_rid text,p_op text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c wallet_credentials; k uuid; s jsonb; oid uuid;
begin
 select * into c from wallet_credentials where riviera_id=p_rid and session_hash=p_session and session_until>clock_timestamp()
 and activated_at is not null and revoked_at is null for update;
 if not found or not exists(select from riviera_official_player_identity i join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where i.official_player_key=c.official_player_key and i.riviera_id=p_rid and j.id=c.verified_profile and j.estado='activo' and j.visible_publico) then return null;end if;
 k:=c.official_player_key;
 perform membership_expiry(k);
 s:=membership_state(k,clock_timestamp());
 if p_op not in ('select','view') then return null;end if;
 if c.selected_at is null then
   update wallet_credentials set selected_at=clock_timestamp() where id=c.id returning * into c;
   insert into membership_events(player,op,details) values(k,'select',jsonb_build_object('plan',s->>'plan'));
 end if;
 s:=membership_state(k,clock_timestamp());
 return s || jsonb_build_object('selected',c.selected_at is not null,
 'notices',(select jsonb_agg(to_jsonb(n)) from (select at,op from membership_events where player=k order by id desc limit 15)n),
 'trend',case when s->>'plan'='BLACK' then (select jsonb_agg(to_jsonb(h)) from
 (select fecha,rating_antes,rating_despues from rating_historial where jugador_id in (select get_public_career_jugador_ids(c.verified_profile))
 order by fecha desc limit 12)h) end);
end $$;

create or replace function public.membership_admin(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare k uuid; ts timestamptz; finish timestamptz; start_at timestamptz; ref text;
 ord membership_orders; g membership_gifts; req uuid; info jsonb; target_rid text:=p_input->>'rid';
begin
 if not exists(select 1 from admin_users where user_id=p_actor) then raise exception 'forbidden';end if;
 if p_op='dashboard' then
   return (with people as materialized (
    select i.riviera_id rid,j.nombre as name,j.categoria category,i.official_player_key identity_id,j.id,c.selected_at activation,get_organizador_display_name(membership_home(i.official_player_key,j.id)) home,
     c.activated_at is not null and c.selected_at is not null and c.revoked_at is null active,
     membership_state(i.official_player_key,now()) s
    from riviera_official_player_identity i join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
    left join wallet_credentials c on c.official_player_key=i.official_player_key
   ), enriched as (
    select *, (s->>'gift')::boolean gift, (s->>'paidEnd')::timestamptz>now() paid,
    case when s->>'plan'='ID' and (s->>'paidEnd' is not null or (s->>'hadGift')::boolean) then 'expired'
      when s->>'plan'='BLACK' and not ((s->>'gift')::boolean and s->>'giftEnd' is null)
        and greatest((s->>'paidEnd')::timestamptz,(s->>'giftEnd')::timestamptz)<=now()+interval '5 days' then 'soon'
      when active then 'active' else 'inactive' end status
    from people
   ), page as (
    select rid,name,category,active,s,status,home,activation from enriched e where
     concat_ws(' ',name,rid,category) ilike '%'||coalesce(p_input->>'search','')||'%'
     and case coalesce(p_input->>'filter','') when '' then true when 'gift' then gift when 'paid' then paid
       when 'ID' then active and s->>'plan'='ID' when 'pending' then s->>'pending' is not null else status=p_input->>'filter' end
     and (coalesce(p_input->>'club','')='' or home ilike '%'||(p_input->>'club')||'%')
    order by rid limit 25 offset coalesce((p_input->>'offset')::int,0))
   select jsonb_build_object('total',count(*),'active',count(*) filter(where active),'free',count(*) filter(where active and s->>'plan'='ID'),
    'paid',count(*) filter(where paid),'gift',count(*) filter(where gift),'soon',count(*) filter(where status='soon'),
    'expired',count(*) filter(where status='expired'),'price',(select mxn from membership_plans where plan='BLACK'),'pending',count(*) filter(where s->>'pending' is not null),
    'income',(select coalesce(sum(mxn),0) from membership_orders where confirmed is not null),
    'conversion',coalesce(round(100.0*count(*) filter(where active and paid)/nullif(count(*) filter(where active),0),1),0),
    'limits',(select jsonb_object_agg(plan,quota) from membership_plans),
    'rows',(select jsonb_agg(to_jsonb(p)) from page p)) from enriched);
 end if;
 if p_op<>'limits' then
   select official_player_key into strict k from riviera_official_player_identity where riviera_id=target_rid for update;
   perform 1 from wallet_credentials where official_player_key=k for update;
   perform membership_expiry(k);
 end if;
 if p_op='timeline' then
   return jsonb_build_object('events',(select jsonb_agg(to_jsonb(e) order by id desc) from membership_events e where player=k));
 end if;
 req:=(p_input->>'request')::uuid;
 if req is null then raise exception 'request';end if;
 if exists(select 1 from membership_events where request=req and actor=p_actor and op=p_op and player is not distinct from k)
 then return jsonb_build_object('repeated',true);end if;
 ts:=clock_timestamp();
 if p_op='origin' then
   if nullif(trim(p_input->>'reason'),'') is null then raise exception 'reason';end if;
   insert into membership_origin(player,club,actor,reason) values(k,(p_input->>'club')::uuid,p_actor,left(p_input->>'reason',200))
    on conflict(player) do update set club=excluded.club,actor=p_actor,reason=excluded.reason,at=ts;
   info:=jsonb_build_object('club',p_input->>'club','reason',p_input->>'reason');
 elsif p_op='downgrade' then
   update membership_periods set cancelled_at=ts where player=k and ends>ts and cancelled_at is null;
   update membership_gifts set removed=ts where player=k and removed is null;
   info:=jsonb_build_object('ends',ts);
 elsif p_op='limits' then
   if (p_input->>'BLACK')::int <= (p_input->>'ID')::int then raise exception 'limits';end if;
   update membership_plans set quota=(p_input->>plan)::int;
   info:=jsonb_build_object('ID',p_input->'ID','BLACK',p_input->'BLACK');
 elsif p_op='gift' then
   finish:=case p_input->>'duration'
    when '30' then ts+interval '30 days' when '90' then ts+interval '90 days'
    when 'year' then ((ts at time zone 'America/Mexico_City')+interval '1 year') at time zone 'America/Mexico_City'
    when 'date' then ((p_input->>'end')::date+1)::timestamp at time zone 'America/Mexico_City' end;
   if (finish is null and p_input->>'duration' is distinct from 'forever') or finish<=ts then raise exception 'date';end if;
   update membership_gifts set removed=ts where player=k and removed is null;
   insert into membership_gifts(player,starts,ends,actor,reason,note)
   values(k,ts,finish,p_actor,left(p_input->>'reason',200),left(p_input->>'note',500)) returning * into g;
   info:=to_jsonb(g);
 elsif p_op='remove' then
   update membership_gifts set removed=ts where player=k and removed is null and (ends is null or ends>ts) returning * into strict g;
   info:=to_jsonb(g);
 elsif p_op='reject' then
   update membership_orders set rejected_at=ts,rejected_by=p_actor
    where player=k and id=(p_input->>'order')::uuid and confirmed is null and rejected_at is null
    returning * into strict ord;
   info:=jsonb_build_object('order',ord.id);
 elsif p_op='confirm' then
   ref:=upper(trim(p_input->>'reference'));
   if ref is null or ref !~ '^[A-Z0-9_-]{6,100}$' or p_input->>'verified' is distinct from 'true' then raise exception 'reference';end if;
   if not exists(select from wallet_credentials where official_player_key=k and revoked_at is null and selected_at is not null)
    or (p_input->>'mxn')::int is distinct from (select mxn from membership_plans where plan='BLACK')
    or (p_input->>'previous')::timestamptz is distinct from (membership_state(k,ts)->>'paidEnd')::timestamptz then raise exception 'stale';end if;
   insert into membership_orders(player,reference,actor,confirmed,mxn)
    select k,ref,p_actor,ts,mxn from membership_plans where plan='BLACK' returning * into strict ord;
   select greatest(ts,max(ends)) into start_at from membership_periods where player=k and cancelled_at is null;
   finish:=((start_at at time zone 'America/Mexico_City')+interval '1 month') at time zone 'America/Mexico_City';
   insert into membership_periods(payment,player,starts,ends) values(ord.id,k,start_at,finish);
   update wallet_credentials set selected_at=ts where official_player_key=k
    and activated_at is not null and revoked_at is null and selected_at is null;
   info:=jsonb_build_object('reference',ref,'mxn',ord.mxn,'order',ord.id,'starts',start_at,'ends',finish);
 else raise exception 'operation';end if;
 insert into membership_events(player,actor,op,details,request) values(k,p_actor,p_op,info,req);
 return jsonb_build_object('ok',true);
end $$;
create function membership_card29(p_session text,p_rid text) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r record; home uuid; result jsonb;
begin
 select c.official_player_key k,j.id,j.nombre,j.genero,j.categoria,s.total_partidos,s.racha_actual into r from wallet_credentials c
 join riviera_official_player_identity i on i.official_player_key=c.official_player_key and i.riviera_id=c.riviera_id and i.canonical_riviera_jugador_id=c.verified_profile
 join riviera_jugadores j on j.id=c.verified_profile and j.visible_publico and j.estado='activo'
 left join jugador_stats s on s.jugador_id=j.id
 where c.riviera_id=p_rid and c.session_hash=p_session and c.session_until>now() and c.revoked_at is null and c.selected_at is not null;
 if not found then return null;end if;
 home:=membership_home(r.k,r.id);
 result:=jsonb_build_object('name',r.nombre,'rid',p_rid,'matches',r.total_partidos,
 'registration',case when home is not null then jsonb_build_object('name',get_organizador_display_name(home),
 'position',(select posicion from riviera_ranking_posicion_jugador_por_organizador(home,r.id,r.categoria::text,coalesce(r.genero::text,'M')))) end);
 if membership_state(r.k,now())->>'plan'='BLACK' then
   result:=result||jsonb_build_object('streak',r.racha_actual,'duos',(
    with games as (
      select distinct d->>'id' match,d->>'resultado' outcome,a.kind,x.legacy
      from riviera_list_participaciones_for_jugador_ids(array(select get_public_career_jugador_ids(r.id)),2147483647) p
      cross join lateral jsonb_array_elements(case when jsonb_typeof(p.metadata->'partidos_detalle')='array' then p.metadata->'partidos_detalle' else '[]'::jsonb end) d
      cross join (values ('Compañeros','partner_legacy_ids'),('Rivalidades','rival_legacy_ids')) a(kind,field)
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d->a.field)='array' then d->a.field else '[]'::jsonb end) x(legacy)
      where nullif(d->>'id','') is not null and d->>'resultado' in ('win','loss','draw')
       and coalesce(d->>'walkover','false')='false' and coalesce(d->>'administrativo','false')='false'
       and coalesce(d->>'rival','') !~* 'walkover|cancelad|administrativ|w/o'
    ), people as (
      select g.match,g.kind,g.outcome,min(j.nombre) as name,min(j.id::text) person from games g join riviera_jugadores j
      on j.legacy_player_id::text=g.legacy or j.legacy_liga_jugador_id::text=g.legacy
      where j.visible_publico and j.estado='activo' and j.id<>r.id group by g.match,g.kind,g.outcome,g.legacy having count(*)=1
    ), stats as (select kind,name,count(distinct match) games,count(distinct match) filter(where outcome='win') wins,
      row_number() over(partition by kind order by count(distinct match) desc,person) n from people group by kind,person,name)
    select jsonb_agg(to_jsonb(t)-'n' order by n) from stats t where n<=5));
 else
  -- Only match counts enter the server-side summary for ESSENTIAL.
  result:=result||jsonb_build_object('activity',(select jsonb_agg(jsonb_build_object(
      'tipo_evento',kind,'resultado',resultado,'sets_favor',sets_favor,'sets_contra',sets_contra,
      'metadata',(select jsonb_object_agg(key,value) from jsonb_each(coalesce(metadata,'{}')::jsonb)
       where key in ('subtipo','placement','campeon_torneo','subcampeon_torneo','posicion','posicion_final','posicion_jornada',
        'lugar','lugar_label','partidos_ganados','partidos_perdidos','victorias_ranking','partidos_jugados','partidos','partidos_empatados'))
       )) from (select p.tipo_evento::text kind,p.metadata,p.resultado,p.sets_favor,p.sets_contra
      from riviera_list_participaciones_for_jugador_ids(array(select get_public_career_jugador_ids(r.id)),2147483647) p
      where p.metadata->>'subtipo' is distinct from 'ajuste_manual' and coalesce(trim(p.evento_nombre),'') not like 'Ajuste manual%') activity));
 end if;
 return result;
end $$;
revoke all on function membership_card29(text,text) from public,anon,authenticated;
grant execute on function membership_card29(text,text) to service_role;
commit;
