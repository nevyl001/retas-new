begin;
set local lock_timeout='3s';

alter table public.club_promo_steps add column if not exists redeem_whatsapp_url text
  check (length(redeem_whatsapp_url) <= 2048 and
    redeem_whatsapp_url ~* '^https://(wa[.]me|api[.]whatsapp[.]com|chat[.]whatsapp[.]com)/');

create or replace function public.club_promo_links(p_actor uuid, op text, x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  result jsonb;
  item jsonb;
  step_id uuid;
  idx int := 0;
begin
  if op is null or op not in ('steps','saveSteps') then return null; end if;
  if op='saveSteps' then
    if p_actor is null or not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false)
      or jsonb_typeof(x->'steps') is distinct from 'array' or jsonb_array_length(x->'steps')>8
      then return null; end if;
    perform pg_advisory_xact_lock(hashtextextended('promo-links:' || p_actor::text,0));
    -- Assign IDs before 0216 sorts the response. Never match by position, label or threshold.
    for item in select value from jsonb_array_elements(x->'steps') loop
      step_id := (item->>'id')::uuid;
      if step_id is null then
        insert into public.club_promo_steps(club,min_checkins,reward_label,redeem_whatsapp_url)
          values(p_actor,(item->>'min_checkins')::int,trim(item->>'reward_label'),item->>'redeem_whatsapp_url')
          returning id into step_id;
        x := jsonb_set(x,array['steps',idx::text,'id'],to_jsonb(step_id));
      elsif item ? 'redeem_whatsapp_url' then
        update public.club_promo_steps set redeem_whatsapp_url=item->>'redeem_whatsapp_url'
          where club=p_actor and id=step_id;
        if not found then raise exception 'Invalid promotion'; end if;
      end if;
      idx := idx+1;
    end loop;
  end if;

  result := public.club_promo_delivery(p_actor,op,x);
  if result is null then
    if op='saveSteps' then raise exception 'Invalid promotions'; end if;
    return null;
  end if;
  if p_actor is not null then
    return result || jsonb_build_object('steps',coalesce((
      select jsonb_agg(e || jsonb_build_object('redeem_whatsapp_url',s.redeem_whatsapp_url) order by n)
      from jsonb_array_elements(result->'steps') with ordinality a(e,n)
      join public.club_promo_steps s on s.club=p_actor and s.id=(e->>'id')::uuid
    ),'[]'));
  end if;

  -- Only attach destinations to unlocked benefits on the authenticated card.
  return result || jsonb_build_object('clubs',coalesce((
    select jsonb_agg(venue || jsonb_build_object('whatsapp',coalesce(c.whatsapp,c.redemption_whatsapp)) ||
      (select jsonb_object_agg(kind,coalesce((
        select jsonb_agg(e || jsonb_build_object('redeem_whatsapp_url',s.redeem_whatsapp_url) order by pos)
        from jsonb_array_elements(venue->kind) with ordinality a(e,pos)
        left join public.club_promo_steps s on s.club=(venue->>'club')::uuid
          and s.id=coalesce(e->>'step',e->>'id')::uuid and e->>'status'='unlocked'
          and (e->>'eligibility'='ALL' or result->>'plan'='BLACK')
      ),'[]')) from unnest(array['steps','claims']) k(kind)) order by n)
    from jsonb_array_elements(result->'clubs') with ordinality v(venue,n)
    left join public.club_promo_channels c on c.club=(venue->>'club')::uuid
  ),'[]'));
end $$;
revoke all on function public.club_promo_links(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_promo_links(uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
