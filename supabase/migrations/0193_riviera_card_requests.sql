begin;
set local search_path=public,pg_catalog;
-- Las solicitudes conservan su UUID, identidad, fecha e importe incluso tras un rechazo.
alter table public.membership_orders
 add column plan text not null default 'BLACK' check (plan='BLACK'),
 add column rejected_at timestamptz,
 add column rejected_by uuid,
 add constraint membership_decision check (
   (rejected_at is null)=(rejected_by is null) and (confirmed is null or rejected_at is null)
 );
drop index public.membership_pending;
create unique index membership_pending on public.membership_orders(player)
 where confirmed is null and rejected_at is null;

create or replace function public.membership_state(k uuid,ts timestamptz) returns jsonb
 language sql stable set search_path=pg_catalog,public as $$
 with a as (
 select max(ends) paid from membership_periods where player=k and starts<=ts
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
 'paidEnd',(select max(ends) from membership_periods where player=k),'used',used,'quota',quota,'remaining',greatest(0,quota-used),
 'reset',(m+interval '1 month')::date,'today',(ts at time zone 'America/Mexico_City')::date,
 'pending',(select id from membership_orders where player=k and confirmed is null and rejected_at is null),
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
 if not found or wallet_pass_profile(c.id) is null then return null;end if;
 k:=c.official_player_key;
 perform membership_expiry(k);
 s:=membership_state(k,clock_timestamp());
 if p_op='order' then
   if (s->>'gift')::boolean then return null;end if;
   insert into membership_orders(player) values(k) on conflict do nothing returning id into oid;
   if found then insert into membership_events(player,op,details) values(k,p_op,jsonb_build_object('order',oid));end if;
 elsif p_op not in ('select','view') then return null;end if;
 -- La fila anterior a la selección reserva identidad y sesión, sin emitir QR ni tarjeta.
 if c.selected_at is null and (p_op='select' or s->>'plan'='BLACK') then
   update wallet_credentials set selected_at=clock_timestamp() where id=c.id returning * into c;
   insert into membership_events(player,op,details) values(k,'select',jsonb_build_object('plan',s->>'plan'));
 end if;
 s:=membership_state(k,clock_timestamp());
 return s || jsonb_build_object('selected',c.selected_at is not null,
 'notices',(select jsonb_agg(to_jsonb(n)) from (select at,op from membership_events where player=k order by id desc limit 15)n),
 'benefits',case when s->>'plan'='BLACK' then (select jsonb_agg(jsonb_build_object('title',title,'description',description))
 from membership_benefits where enabled and starts<=now() and (ends is null or ends>now())) end,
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
    select i.riviera_id rid,j.nombre as name,j.categoria category,i.official_player_key identity_id,j.id,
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
    select rid,name,category,active,s,status from enriched e where
     concat_ws(' ',name,rid,category) ilike '%'||coalesce(p_input->>'search','')||'%'
     and case coalesce(p_input->>'filter','') when '' then true when 'gift' then gift when 'paid' then paid
       when 'ID' then active and s->>'plan'='ID' when 'pending' then s->>'pending' is not null else status=p_input->>'filter' end
     and (coalesce(p_input->>'club','')='' or exists(select 1 from riviera_jugadores j
      where j.id in(select get_public_career_jugador_ids(e.id)) and get_organizador_display_name(j.organizador_id) ilike '%'||(p_input->>'club')||'%')
      or exists(select 1 from wallet_visits where player_key=e.identity_id and voided_at is null and get_organizador_display_name(club) ilike '%'||(p_input->>'club')||'%'))
    order by rid limit 25 offset coalesce((p_input->>'offset')::int,0))
   select jsonb_build_object('total',count(*),'active',count(*) filter(where active),'free',count(*) filter(where active and s->>'plan'='ID'),
    'paid',count(*) filter(where paid),'gift',count(*) filter(where gift),'soon',count(*) filter(where status='soon'),
    'expired',count(*) filter(where status='expired'),'pending',count(*) filter(where s->>'pending' is not null),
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
 if p_op='limits' then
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
   update membership_orders set reference=ref,actor=p_actor,confirmed=ts where player=k and id=(p_input->>'order')::uuid
    and confirmed is null and rejected_at is null returning * into strict ord;
   select greatest(ts,max(ends)) into start_at from membership_periods where player=k;
   finish:=((start_at at time zone 'America/Mexico_City')+interval '1 month') at time zone 'America/Mexico_City';
   insert into membership_periods values(ord.id,k,start_at,finish);
   update wallet_credentials set selected_at=ts where official_player_key=k
    and activated_at is not null and revoked_at is null and selected_at is null;
   info:=jsonb_build_object('reference',ref,'order',ord.id,'starts',start_at,'ends',finish);
 else raise exception 'operation';end if;
 insert into membership_events(player,actor,op,details,request) values(k,p_actor,p_op,info,req);
 return jsonb_build_object('ok',true);
end $$;
create or replace function public.wallet_network(p_actor uuid,p_op text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c wallet_credentials; s jsonb; result jsonb; d text:=p_input->>'digest'; ts timestamptz;
begin
 -- El permiso del club también debe proceder de una concesión maestra auditada.
 if p_op in ('club','void','scan','confirm') and not coalesce((
   select (details->>'enabled')::boolean from wallet_network_audit where operation='grant' and club=p_actor order by id desc limit 1
 ),false) then return jsonb_build_object('error','forbidden');end if;
 if p_op not in ('scan','confirm') then return wallet_network_v1(p_actor,p_op,p_input);end if;
 if wallet_network_v1(p_actor,'club','{}') ? 'error' then return jsonb_build_object('error','forbidden');end if;
 select * into c from wallet_credentials where id=(p_input->>'credential')::uuid and selected_at is not null
 and revoked_at is null and session_hash=p_input->>'binding' for update;
 ts:=clock_timestamp();
 if not found or c.session_until<=ts or length(d) is distinct from 64
 or coalesce((p_input->>'deadline')::bigint,0)<=extract(epoch from ts)*1000 then return jsonb_build_object('error','inactive');end if;
 if exists(select 1 from wallet_visits where qr_digest=d) then
   if p_op='confirm' and exists(select 1 from wallet_visits where qr_digest=d and id=(p_input->>'visit')::uuid and club=p_actor and voided_at is null)
     then return jsonb_build_object('repeated',true);end if;
   return jsonb_build_object('error','conflict');
 end if;
 perform 1 from membership_plans for share;
 perform membership_expiry(c.official_player_key);
 s:=membership_state(c.official_player_key,ts);
 if p_op='confirm' and (s->>'remaining')::int<=0 then return jsonb_build_object('error','quota');end if;
 result:=wallet_network_v1(p_actor,p_op,p_input);
 if p_op='confirm' and not (result ? 'error' or result ? 'repeated') then
   update wallet_visits set plan=s->>'plan',qr_digest=d,visited_at=ts where id=(result->>'id')::uuid;
 end if;
 return result || jsonb_build_object('plan',s->>'plan','available',(s->>'remaining')::int>0,'remaining',(s->>'remaining')::int);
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
    where (p_scope='master' or club=p_actor) and voided_at is null
    and (p_filter->>'player' is null or riviera_id=p_filter->>'player')
    and (p_filter->>'start' is null or (visited_at at time zone 'America/Mexico_City')::date>=(p_filter->>'start')::date)
    and (p_filter->>'end' is null or (visited_at at time zone 'America/Mexico_City')::date<=(p_filter->>'end')::date));
 end if;
 return result;
end $$;
revoke all on function membership_state(uuid,timestamptz) from public,anon,authenticated,service_role;
revoke all on function wallet_activity(uuid,text,text,jsonb),wallet_network(uuid,text,jsonb),membership_player(text,text,text),membership_admin(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function wallet_activity(uuid,text,text,jsonb),wallet_network(uuid,text,jsonb),membership_player(text,text,text),membership_admin(uuid,text,jsonb) to service_role;
commit;
