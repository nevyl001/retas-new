begin;
set local lock_timeout='3s';

create or replace function public.wallet_next_club_day(last_at timestamptz)
returns timestamptz language sql stable strict set search_path=pg_catalog as $$
  select (((last_at at time zone 'America/Mexico_City')::date + 1) + time '00:01')
    at time zone 'America/Mexico_City'
$$;
revoke all on function public.wallet_next_club_day(timestamptz) from public,anon,authenticated;

-- Keep existing locks, quotas, void filters and venue boundaries in all three RPCs.
do $patch$
declare f regprocedure; definition text;
begin
  foreach f in array array[
    'public.wallet_network_v1(uuid,text,jsonb)'::regprocedure,
    'public.wallet_activity_v1(uuid,text,text,jsonb)'::regprocedure,
    'public.wallet_geo(text,text,jsonb,uuid,uuid)'::regprocedure
  ] loop
    definition:=pg_get_functiondef(f);
    if strpos(definition,'public.wallet_next_club_day(')>0 then continue; end if;
    definition:=replace(definition,$old$max(visited_at)+interval '24 hours'$old$,
      'public.wallet_next_club_day(max(visited_at))');
    definition:=replace(definition,$old$max(s.visited_at)+interval '24 hours'$old$,
      'public.wallet_next_club_day(max(s.visited_at))');
    definition:=replace(definition,$old$coalesce(v.time_zone,'America/Mexico_City')$old$,quote_literal('America/Mexico_City'));
    definition:=replace(definition,$old$coalesce((select time_zone from public.wallet_venues where club=p_actor),'America/Mexico_City')$old$,quote_literal('America/Mexico_City'));
    if strpos(definition,'public.wallet_next_club_day(')=0 or strpos(definition,'24 hours')>0 then
      raise exception 'Unexpected check-in rule in %',f;
    end if;
    execute definition;
  end loop;
end $patch$;

alter table public.club_inbox_messages add column if not exists accepted_at timestamptz;

-- An expression of interest only. Never creates a reservation, visit or reward.
create or replace function public.club_inbox_card(sess text,rid text,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb; stamp timestamptz;
begin
  result:=club_inbox_promo(null,sess,rid,'inbox','{}');
  if result is null then return null; end if;
  if op='accept' and result->'messages' @> jsonb_build_array(jsonb_build_object('id',x->>'id')) then
    update club_inbox_messages set accepted_at=coalesce(accepted_at,now()),read_at=coalesce(read_at,now())
      where id=(x->>'id')::uuid and hidden_at is null and sent_at>now()-interval '30 days'
      returning accepted_at into stamp;
    if found then return jsonb_build_object('accepted_at',stamp); end if;
  elsif op='inbox' then
    return jsonb_set(result,'{messages}',coalesce((
      select jsonb_agg(item || jsonb_strip_nulls(jsonb_build_object('accepted_at',m.accepted_at)) order by n)
      from jsonb_array_elements(result->'messages') with ordinality a(item,n)
      join club_inbox_messages m on m.id=(item->>'id')::uuid
    ),'[]'::jsonb));
  end if;
  return null;
end $$;
revoke all on function public.club_inbox_card(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_inbox_card(text,text,text,jsonb) to service_role;

-- The actor is resolved by the authenticated network API. Never return contact details.
create or replace function public.club_invitation_history(p_actor uuid, before_id uuid, search_rid text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  cutoff timestamptz;
  result jsonb;
begin
  if p_actor is null or not coalesce(wallet_network_27(p_actor,'club','{}') ? 'minutes',false)
    then return null; end if;
  if before_id is not null then
    select sent_at into cutoff from club_inbox_messages where club=p_actor and id=before_id;
    if not found then return null; end if;
  end if;
  with page as (
    select m.id,w.riviera_id as rid,j.nombre as name,m.body,m.sent_at,
           m.read_at is not null as opened,m.accepted_at,m.promo_minimum
    from club_inbox_messages m
    join wallet_credentials w on w.id=m.credential
    left join riviera_jugadores j on j.id=w.verified_profile
    where m.club=p_actor and (search_rid is null or w.riviera_id=search_rid)
      and (before_id is null or (m.sent_at,m.id)<(cutoff,before_id))
    order by m.sent_at desc,m.id desc limit 11
  )
  select jsonb_build_object('more',(select count(*)>10 from page),
    'items',coalesce(jsonb_agg(to_jsonb(t) order by t.sent_at desc,t.id desc),'[]'::jsonb))
    into result from (select * from page order by sent_at desc,id desc limit 10) t;
  return result;
end $$;
revoke all on function public.club_invitation_history(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.club_invitation_history(uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
