-- La identidad deportiva permanente corresponde a una credencial única (0190).
-- No hay FK a la regla: su baja nunca borra un beneficio adquirido.
begin;
set local lock_timeout='3s';

create table if not exists public.club_promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.users(id),
  jugador_id uuid not null references public.riviera_official_player_identity(official_player_key),
  promo_rule_id uuid not null,
  cycle_index integer not null check (cycle_index > 0),
  status text not null check (status in ('unlocked','redeemed','revoked')),
  unlocked_at timestamptz not null default clock_timestamp(),
  redeemed_at timestamptz,
  redeemed_by_actor uuid,
  checkins_consumed integer not null default 0,
  snapshot_label text not null,
  snapshot_min_checkins integer not null check (snapshot_min_checkins > 0),
  eligibility text not null check (eligibility in ('ALL','BLACK')),
  unique (club_id,jugador_id,promo_rule_id,cycle_index),
  check (case when status='redeemed' then
    redeemed_at is not null and redeemed_by_actor is not null and checkins_consumed=snapshot_min_checkins
    else redeemed_at is null and redeemed_by_actor is null and checkins_consumed=0 end)
);
create index if not exists club_promo_recent on public.club_promo_redemptions(club_id,status,redeemed_at desc);
alter table public.club_promo_redemptions enable row level security;
revoke all on public.club_promo_redemptions from public,anon,authenticated,service_role;

-- Conservar IDs para solicitudes en vuelo. Un escalón eliminado tiene su propia clave histórica.
lock table public.club_promo_claims in share row exclusive mode;
insert into public.club_promo_redemptions
  (id,club_id,jugador_id,promo_rule_id,cycle_index,status,unlocked_at,redeemed_at,
   redeemed_by_actor,checkins_consumed,snapshot_label,snapshot_min_checkins,eligibility)
select q.id,q.club,w.official_player_key,coalesce(q.step,q.id),1,
  case when q.redeemed_at is null then 'unlocked' else 'redeemed' end,
  q.unlocked_at,q.redeemed_at,q.redeemed_by,case when q.redeemed_at is null then 0 else q.min_checkins end,
  q.reward_label,q.min_checkins,q.eligibility
from public.club_promo_claims q join public.wallet_credentials w on w.id=q.credential
on conflict(id) do nothing;

-- El ciclo bloqueado es virtual. No se generan filas por cada visita.
create or replace function public.club_promo_progress(w public.wallet_credentials,venue uuid,rule_id uuid)
returns table(cycle_index int,checkins int) language sql stable set search_path=pg_catalog,public as $$
  select h.idx, count(v.id)::int
  from (
    select coalesce(max(r.cycle_index) filter(where r.status<>'unlocked'),0)+1 idx,
           coalesce(max(r.redeemed_at),'-infinity'::timestamptz) cutoff
    from public.club_promo_redemptions r
    where r.club_id=venue and r.jugador_id=w.official_player_key and r.promo_rule_id=rule_id
  ) h left join public.wallet_visits v on v.player_key=w.official_player_key and v.credential=w.id and v.club=venue
      and v.voided_at is null and v.visited_at>h.cutoff and v.visited_at<=statement_timestamp()
  group by h.idx
$$;
revoke all on function public.club_promo_progress(public.wallet_credentials,uuid,uuid) from public,anon,authenticated,service_role;

-- Conservar la implementación de configuración de 0216 únicamente para llamadas internas.
do $$
begin
  if to_regprocedure('public.club_promo_settings_0216(uuid,text,jsonb)') is null then
    alter function public.club_promo_steps_club(uuid,text,jsonb) rename to club_promo_settings_0216;
  end if;
end $$;
revoke all on function public.club_promo_settings_0216(uuid,text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.club_promo_cycles(p_actor uuid,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  c public.wallet_credentials;
  q public.club_promo_redemptions;
  tally int;
  result jsonb;
begin
  if p_actor is null then
    if op is distinct from 'steps' then return null; end if;
    select * into c from public.wallet_credentials where session_hash=x->>'sess' and riviera_id=x->>'rid'
      and session_until>clock_timestamp() and selected_at is not null and activated_at is not null and revoked_at is null;
    if not found or public.card_status(c.riviera_id) is not true then return null; end if;
  else
    if not coalesce(public.wallet_network_27(p_actor,'club','{}') ? 'minutes',false) then return null; end if;
    if op in ('steps','saveSteps') then
      return public.club_promo_settings_0216(p_actor,op,x);
    end if;
    if op not in ('claims','redeem') or op is null then return null; end if;
  end if;

  if op='redeem' then
    -- El ID pertenece a un único ciclo. Una repetición devuelve el mismo recibo.
    select * into q from public.club_promo_redemptions
      where id=(x->>'claim')::uuid and club_id=p_actor for update;
    if not found or q.status='revoked' then return null; end if;
    if q.status='unlocked' then
      select * into c from public.wallet_credentials where official_player_key=q.jugador_id
        and revoked_at is null and activated_at is not null for update;
      if not found or public.card_status(c.riviera_id) is not true then return null; end if;
      perform 1 from public.wallet_visits v where v.credential=c.id and v.club=p_actor
        and v.voided_at is null for share;
      select p.checkins into tally from public.club_promo_progress(c,p_actor,q.promo_rule_id) p
        where p.cycle_index=q.cycle_index;
      if tally is null or tally<q.snapshot_min_checkins then
        update public.club_promo_redemptions set status='revoked' where id=q.id;
        return null;
      end if;
      update public.club_promo_redemptions set status='redeemed',redeemed_at=clock_timestamp(),
        redeemed_by_actor=p_actor,checkins_consumed=snapshot_min_checkins where id=q.id returning * into q;
    end if;
    return jsonb_build_object('id',q.id,'status',q.status,'redeemed_at',q.redeemed_at,
      'reward_label',q.snapshot_label,'min_checkins',q.snapshot_min_checkins,'checkins_consumed',q.checkins_consumed,
      'cycle_index',q.cycle_index,'next_cycle_index',q.cycle_index+1,'checkins',0);
  end if;

  -- Revalidar visitas anuladas, sin modificar recibos ni reciclar IDs.
  update public.club_promo_redemptions r set status='revoked'
    from public.wallet_credentials w where r.jugador_id=w.official_player_key and r.status='unlocked'
    and (case when p_actor is null then w.id=c.id else r.club_id=p_actor end)
    and (select checkins from public.club_promo_progress(w,r.club_id,r.promo_rule_id))<r.snapshot_min_checkins;

  -- También materializar desde recepción si el jugador no ha abierto la tarjeta.
  insert into public.club_promo_redemptions
    (club_id,jugador_id,promo_rule_id,cycle_index,status,snapshot_label,snapshot_min_checkins,eligibility)
  select s.club,w.official_player_key,s.id,p.cycle_index,'unlocked',s.reward_label,s.min_checkins,s.eligibility
  from (select distinct v.club,v.credential from public.wallet_visits v where v.voided_at is null
        and (case when p_actor is null then v.credential=c.id else v.club=p_actor end)) k
  join public.wallet_credentials w on w.id=k.credential
  join public.club_promo_steps s on s.club=k.club
  cross join lateral public.club_promo_progress(w,s.club,s.id) p
  where w.revoked_at is null and w.activated_at is not null and w.selected_at is not null
    and s.status='active' and (s.starts_at is null or s.starts_at<=now()) and (s.ends_at is null or s.ends_at>now())
    and p.checkins>=s.min_checkins
    and (s.eligibility='ALL' or public.membership_state(w.official_player_key,now())->>'plan'='BLACK')
  order by s.club,w.official_player_key,s.id
  on conflict(club_id,jugador_id,promo_rule_id,cycle_index) do nothing;

  if op='claims' then
    with relevant as (
      select * from public.club_promo_redemptions where club_id=p_actor and status='unlocked'
      union all
      (select * from public.club_promo_redemptions where club_id=p_actor and status='redeemed'
       order by redeemed_at desc limit 10)
    ), entries as (
      select r.*,w.riviera_id,case when r.status='redeemed' then r.checkins_consumed
        else (select checkins from public.club_promo_progress(w,r.club_id,r.promo_rule_id)) end as progress
      from relevant r join public.wallet_credentials w on w.official_player_key=r.jugador_id
      where r.status='redeemed' or w.revoked_at is null
    ), items as (
      select status,unlocked_at,redeemed_at,jsonb_build_object('id',id,'rid',riviera_id,'step',promo_rule_id,
        'reward_label',snapshot_label,'min_checkins',snapshot_min_checkins,'eligibility',eligibility,
        'unlocked_at',unlocked_at,'redeemed_at',redeemed_at,'status',status,'cycle_index',cycle_index,
        'checkins',progress,'checkins_consumed',checkins_consumed) item from entries
    )
    select jsonb_build_object(
      'claims',coalesce((select jsonb_agg(item order by unlocked_at desc) from items where status='unlocked'),'[]'),
      'recent',coalesce((select jsonb_agg(item order by redeemed_at desc) from items where status='redeemed'),'[]'))
    into result;
    return result;
  end if;

  with venues as (
    select v.club,count(*) visits,max(v.visited_at) last_visit from public.wallet_visits v
    where v.credential=c.id and v.voided_at is null group by v.club
  ), latest as (
    select distinct on (r.club_id,r.promo_rule_id) r.* from public.club_promo_redemptions r
    where r.jugador_id=c.official_player_key and r.status<>'revoked'
    order by r.club_id,r.promo_rule_id,r.cycle_index desc
  )
  select jsonb_build_object('plan',coalesce(public.membership_state(c.official_player_key,now())->>'plan','ID'),
    'clubs',coalesce(jsonb_agg(jsonb_build_object('club',k.club,'name',public.get_organizador_display_name(k.club),
      'visits',k.visits,'last_visit',k.last_visit,
      'steps',coalesce((select jsonb_agg(jsonb_build_object(
        'id',s.id,'cycle_index',p.cycle_index,'checkins',p.checkins,
        'status',coalesce(l.status,'locked'),'min_checkins',coalesce(l.snapshot_min_checkins,s.min_checkins),
        'reward_label',coalesce(l.snapshot_label,s.reward_label),'eligibility',coalesce(l.eligibility,s.eligibility),
        'ends_at',s.ends_at) order by s.min_checkins,s.created_at)
        from public.club_promo_steps s cross join lateral public.club_promo_progress(c,s.club,s.id) p
        left join latest l on l.promo_rule_id=s.id and l.club_id=s.club and l.status='unlocked'
        where s.club=k.club and s.status='active'
          and (s.starts_at is null or s.starts_at<=now()) and (s.ends_at is null or s.ends_at>now())),'[]'),
      'claims',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'step',l.promo_rule_id,
        'min_checkins',l.snapshot_min_checkins,'reward_label',l.snapshot_label,'eligibility',l.eligibility,
        'unlocked_at',l.unlocked_at,'redeemed_at',l.redeemed_at,'status',l.status,'cycle_index',l.cycle_index,
        'checkins_consumed',l.checkins_consumed) order by l.redeemed_at desc nulls first,l.snapshot_min_checkins)
        from latest l where l.club_id=k.club),'[]')) order by k.last_visit desc),'[]'))
    into result from venues k
    where exists(select from public.club_promo_steps s where s.club=k.club and s.status='active')
       or exists(select from latest l where l.club_id=k.club);
  return result;
end $$;
-- Durante el despliegue, el cliente anterior también usa el mismo bloqueo y registro.
create or replace function public.club_promo_steps_club(p_actor uuid,op text,x jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,public as $$
  select public.club_promo_cycles(p_actor,op,x)
$$;
revoke all on function public.club_promo_steps_club(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_promo_steps_club(uuid,text,jsonb) to service_role;
revoke all on function public.club_promo_sync(public.wallet_credentials) from public,anon,authenticated,service_role;
revoke all on function public.club_promo_cycles(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_promo_cycles(uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
