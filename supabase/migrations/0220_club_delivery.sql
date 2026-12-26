begin;
set local lock_timeout='3s';
create table if not exists public.club_promo_channels (
  club uuid primary key references public.users(id) on delete cascade,
  whatsapp text check (whatsapp ~ '^[1-9][0-9]{7,14}$'),
  redemption_whatsapp text check (redemption_whatsapp ~ '^[1-9][0-9]{7,14}$')
);
alter table public.club_promo_channels enable row level security;
revoke all on public.club_promo_channels from public,anon,authenticated,service_role;

-- Preserve the original delivery for weekly limits. A player's hide is not a club revocation.
alter table public.club_inbox_messages add column if not exists revoked_at timestamptz;

create or replace function public.club_invitation_log(p_actor uuid, before_id uuid, search_rid text)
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
    where m.club=p_actor and m.revoked_at is null and (search_rid is null or w.riviera_id=search_rid)
      and (before_id is null or (m.sent_at,m.id)<(cutoff,before_id))
    order by m.sent_at desc,m.id desc limit 11
  )
  select jsonb_build_object('more',(select count(*)>10 from page),
    'items',coalesce(jsonb_agg(to_jsonb(t) order by t.sent_at desc,t.id desc),'[]'::jsonb))
    into result from (select * from page order by sent_at desc,id desc limit 10) t;
  return result;
end $$;
revoke all on function public.club_invitation_log(uuid,uuid,text) from public,anon,authenticated;

grant execute on function public.club_invitation_log(uuid,uuid,text) to service_role;

create or replace function public.club_promo_delivery(p_actor uuid,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  result jsonb;
  messages jsonb;
  channel public.club_promo_channels;
begin
  if p_actor is not null then
    if not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false) then return null; end if;
    if op='revoke' then
      update public.club_inbox_messages
        set hidden_at=coalesce(hidden_at,now()), revoked_at=coalesce(revoked_at,now())
        where club=p_actor and id=(x->>'id')::uuid;
      if not found then return null; end if;
      return '{"ok":true}';
    end if;
    if op='redeem' and exists (
      select from public.club_promo_redemptions r where r.club_id=p_actor and r.id=(x->>'claim')::uuid
        and r.status='unlocked' and r.eligibility='BLACK'
        and public.membership_state(r.jugador_id,now())->>'plan' is distinct from 'BLACK'
    ) then return null; end if;
    result:=public.club_promo_cycles(p_actor,op,x);
    if result is null or op not in ('steps','saveSteps') then return result; end if;
    if op='saveSteps' and x ? 'whatsapp' and x ? 'redemption_whatsapp' then
      insert into public.club_promo_channels values(p_actor,x->>'whatsapp',x->>'redemption_whatsapp')
      on conflict(club) do update set whatsapp=excluded.whatsapp, redemption_whatsapp=excluded.redemption_whatsapp;
    end if;
    select * into channel from public.club_promo_channels where club=p_actor;
    return result || jsonb_build_object('whatsapp',channel.whatsapp,'redemption_whatsapp',channel.redemption_whatsapp);
  end if;

  if op is distinct from 'steps' then return null; end if;
  result:=public.club_promo_cycles(null,op,x);
  if result is null then return null; end if;
  -- Only the authenticated card's visible messages (10 / 30 days). Never look up by public ID alone.
  messages:=public.club_inbox_card(x->>'sess',x->>'rid','inbox','{}')->'messages';
  return result || jsonb_build_object(
    'clubs',coalesce((
      select jsonb_agg(item || jsonb_build_object('whatsapp',coalesce(c.redemption_whatsapp,c.whatsapp)) order by n)
      from jsonb_array_elements(result->'clubs') with ordinality a(item,n)
      left join public.club_promo_channels c on c.club=(item->>'club')::uuid
    ),'[]'::jsonb),
    'revoked',coalesce((
      select jsonb_agg(m.id) from public.club_inbox_messages m
      join public.wallet_credentials w on w.id=m.credential
      where w.session_hash=x->>'sess' and w.riviera_id=x->>'rid'
        and w.revoked_at is null and m.revoked_at is not null and m.sent_at>now()-interval '30 days'
    ),'[]'::jsonb),
    'personal',coalesce((
      select jsonb_agg(item || jsonb_build_object('whatsapp',coalesce(c.redemption_whatsapp,c.whatsapp)) order by n)
      from jsonb_array_elements(messages) with ordinality a(item,n)
      left join public.club_promo_channels c on c.club=(item->>'club')::uuid
      where item->>'body' like '[ROPERK|%'
    ),'[]'::jsonb));
end $$;
revoke all on function public.club_promo_delivery(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_promo_delivery(uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
