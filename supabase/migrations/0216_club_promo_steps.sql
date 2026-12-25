-- Promociones escalonadas por sede. Aditiva e idempotente: no modifica club_inbox,
-- club_inbox_promo ni club_inbox_card (0211-0215), ni cuotas, límites o consentimientos.
begin;
set local lock_timeout='3s';

create table if not exists public.club_promo_steps(
  id uuid primary key default gen_random_uuid(),
  club uuid not null references public.users(id),
  min_checkins int not null check(min_checkins between 1 and 999),
  reward_label text not null check(length(reward_label) between 1 and 120),
  eligibility text not null default 'ALL' check(eligibility in ('ALL','BLACK')),
  status text not null default 'paused' check(status in ('active','paused')),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(starts_at is null or ends_at is null or ends_at > starts_at)
);
create index if not exists club_promo_steps_club on public.club_promo_steps(club,min_checkins);
alter table public.club_promo_steps enable row level security;
revoke all on public.club_promo_steps from public,anon,authenticated,service_role;

-- Entrega congelada: sobrevive a ediciones o borrados posteriores del escalón.
create table if not exists public.club_promo_claims(
  id uuid primary key default gen_random_uuid(),
  step uuid references public.club_promo_steps(id) on delete set null,
  credential uuid not null references public.wallet_credentials(id),
  club uuid not null references public.users(id),
  min_checkins int not null,
  reward_label text not null,
  eligibility text not null check(eligibility in ('ALL','BLACK')),
  unlocked_at timestamptz not null default now(),
  redeemed_at timestamptz,
  redeemed_by uuid,
  unique(step,credential)
);
create index if not exists club_promo_claims_club on public.club_promo_claims(club,unlocked_at desc);
alter table public.club_promo_claims enable row level security;
revoke all on public.club_promo_claims from public,anon,authenticated,service_role;

-- Respaldo de la regla única vigente (0212) como primer escalón. No se duplica al reejecutar.
insert into public.club_promo_steps(club,min_checkins,reward_label,eligibility,status)
select r.club,r.minimum,trim(r.promo_title),r.eligibility,case when r.promo_active then 'active' else 'paused' end
from public.club_inbox_rules r
where trim(coalesce(r.promo_title,''))<>''
  and not exists(select from public.club_promo_steps s where s.club=r.club);

-- Congela cada beneficio ya alcanzado. Idempotente por (step, credential).
create or replace function public.club_promo_sync(c public.wallet_credentials)
returns void language sql security definer set search_path=pg_catalog,public as $$
  insert into public.club_promo_claims(step,credential,club,min_checkins,reward_label,eligibility)
  select s.id,c.id,s.club,s.min_checkins,s.reward_label,s.eligibility
  from public.club_promo_steps s
  where s.status='active'
    and (s.starts_at is null or s.starts_at<=now()) and (s.ends_at is null or s.ends_at>now())
    and (select count(*) from public.wallet_visits v where v.credential=c.id and v.club=s.club and v.voided_at is null) >= s.min_checkins
    and (s.eligibility='ALL' or coalesce(public.membership_state(c.official_player_key,now())->>'plan','ID')='BLACK')
  on conflict(step,credential) do nothing
$$;
revoke all on function public.club_promo_sync(public.wallet_credentials) from public,anon,authenticated;

create or replace function public.club_promo_steps_club(p_actor uuid,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.wallet_credentials; claim public.club_promo_claims; item jsonb; stamp timestamptz; n int:=0;
begin
  if op='steps' then
    if p_actor is null then
      select * into c from public.wallet_credentials where session_hash=x->>'sess' and riviera_id=x->>'rid'
        and session_until>clock_timestamp() and selected_at is not null and activated_at is not null and revoked_at is null;
      if not found or public.card_status(c.riviera_id) is not true then return null; end if;
      perform public.club_promo_sync(c);
      return jsonb_build_object(
        'plan',coalesce(public.membership_state(c.official_player_key,now())->>'plan','ID'),
        'clubs',coalesce((
          select jsonb_agg(jsonb_build_object('club',k.club,'name',public.get_organizador_display_name(k.club),
            'visits',k.visits,'last_visit',k.last_visit,
            'steps',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'min_checkins',s.min_checkins,
                'reward_label',s.reward_label,'eligibility',s.eligibility,'ends_at',s.ends_at) order by s.min_checkins,s.created_at)
              from public.club_promo_steps s where s.club=k.club and s.status='active'
                and (s.starts_at is null or s.starts_at<=now()) and (s.ends_at is null or s.ends_at>now())),'[]'::jsonb),
            'claims',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'step',q.step,'min_checkins',q.min_checkins,
                'reward_label',q.reward_label,'eligibility',q.eligibility,'unlocked_at',q.unlocked_at,'redeemed_at',q.redeemed_at)
                order by q.min_checkins)
              from public.club_promo_claims q where q.credential=c.id and q.club=k.club),'[]'::jsonb))
            order by k.last_visit desc)
          from (select v.club,count(*) visits,max(v.visited_at) last_visit from public.wallet_visits v
                where v.credential=c.id and v.voided_at is null group by v.club) k
          where exists(select from public.club_promo_steps s where s.club=k.club and s.status='active')
             or exists(select from public.club_promo_claims q where q.credential=c.id and q.club=k.club)
        ),'[]'::jsonb));
    end if;
    if not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false) then return null; end if;
    return jsonb_build_object('steps',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'min_checkins',s.min_checkins,
        'reward_label',s.reward_label,'eligibility',s.eligibility,'status',s.status,'starts_at',s.starts_at,'ends_at',s.ends_at)
        order by s.min_checkins,s.created_at) from public.club_promo_steps s where s.club=p_actor),'[]'::jsonb));
  end if;

  if p_actor is null or not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false) then return null; end if;

  if op='saveSteps' then
    if jsonb_typeof(x->'steps') is distinct from 'array' or jsonb_array_length(x->'steps')>8 then return null; end if;
    for item in select * from jsonb_array_elements(x->'steps') loop
      if (item->>'min_checkins')::int not between 1 and 999 or length(trim(item->>'reward_label')) not between 1 and 120
        or item->>'eligibility' not in ('ALL','BLACK') or item->>'status' not in ('active','paused') then return null; end if;
    end loop;
    delete from public.club_promo_steps where club=p_actor and id not in
      (select (e->>'id')::uuid from jsonb_array_elements(x->'steps') e where e->>'id' is not null);
    for item in select * from jsonb_array_elements(x->'steps') loop
      if item->>'id' is null then
        insert into public.club_promo_steps(club,min_checkins,reward_label,eligibility,status,starts_at,ends_at)
        values(p_actor,(item->>'min_checkins')::int,trim(item->>'reward_label'),item->>'eligibility',item->>'status',
          (item->>'starts_at')::timestamptz,(item->>'ends_at')::timestamptz);
      else
        update public.club_promo_steps set min_checkins=(item->>'min_checkins')::int,reward_label=trim(item->>'reward_label'),
          eligibility=item->>'eligibility',status=item->>'status',starts_at=(item->>'starts_at')::timestamptz,
          ends_at=(item->>'ends_at')::timestamptz,updated_at=now()
        where id=(item->>'id')::uuid and club=p_actor;
        if not found then return null; end if;
      end if;
      n:=n+1;
    end loop;
    return public.club_promo_steps_club(p_actor,'steps','{}');
  end if;

  if op='claims' then
    return jsonb_build_object('claims',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'rid',w.riviera_id,
        'name',j.nombre,'reward_label',q.reward_label,'min_checkins',q.min_checkins,'eligibility',q.eligibility,
        'unlocked_at',q.unlocked_at,'redeemed_at',q.redeemed_at) order by q.redeemed_at nulls first,q.unlocked_at desc)
      from (select * from public.club_promo_claims where club=p_actor order by redeemed_at nulls first,unlocked_at desc limit 30) q
      join public.wallet_credentials w on w.id=q.credential
      left join public.riviera_jugadores j on j.id=w.verified_profile),'[]'::jsonb));
  end if;

  if op='redeem' then
    select * into claim from public.club_promo_claims where id=(x->>'claim')::uuid and club=p_actor for update;
    if not found then return null; end if;
    update public.club_promo_claims set redeemed_at=coalesce(redeemed_at,now()),redeemed_by=coalesce(redeemed_by,p_actor)
      where id=claim.id returning redeemed_at into stamp;
    return jsonb_build_object('redeemed_at',stamp);
  end if;
  return null;
end $$;
revoke all on function public.club_promo_steps_club(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_promo_steps_club(uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
