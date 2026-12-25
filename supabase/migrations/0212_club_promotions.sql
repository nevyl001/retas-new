begin;
set local lock_timeout='3s';

-- Existing RLS and grants remain in force. Existing clubs start paused.
alter table public.club_inbox_rules
  add column if not exists promo_title text not null default '' check(length(promo_title)<=120),
  add column if not exists promo_active boolean not null default false check(not promo_active or trim(promo_title)<>''),
  add column if not exists eligibility text not null default 'ALL' check(eligibility in ('ALL','BLACK')),
  add column if not exists promo_version uuid not null default gen_random_uuid();
alter table public.club_inbox_messages add column if not exists promo_minimum int check(promo_minimum>0);

-- Delegate authority, session, contact consent, visit counts and throttling to 0211.
create or replace function public.club_inbox_promo(p_actor uuid,sess text,rid text,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  result jsonb;
  rule club_inbox_rules;
  player uuid;
  expanded text;
begin
  if p_actor is null then
    result:=club_inbox(p_actor,sess,rid,op,x);
    if op='inbox' and result is not null then
      -- Enrich only messages already visible in this verified session.
      result:=jsonb_set(result,'{messages}',coalesce((
        select jsonb_agg(item || jsonb_strip_nulls(jsonb_build_object('promo_minimum',m.promo_minimum)) order by n)
        from jsonb_array_elements(result->'messages') with ordinality a(item,n)
        join club_inbox_messages m on m.id=(item->>'id')::uuid
      ),'[]'::jsonb));
    end if;
    return result;
  end if;

  if op='rule' then
    result:=club_inbox(p_actor,sess,rid,op,x);
    if result is not null and x ? 'promo_title' then
      update club_inbox_rules set promo_title=trim(x->>'promo_title'),
        promo_active=(x->>'promo_active')::boolean, eligibility=x->>'eligibility',
        promo_version=gen_random_uuid() where club=p_actor;
    end if;
    return result;
  end if;

  if op='audience' or (op='send' and position('{promocion}' in x->>'body')>0) then
    select * into rule from club_inbox_rules where club=p_actor for share;
    if op='audience' then
      result:=club_inbox(p_actor,sess,rid,op,x);
      if result is null or rule.club is null then return result;end if;
      if rule.promo_active and rule.eligibility='BLACK' then
        result:=jsonb_set(result,'{players}',coalesce((
          select jsonb_agg(item || jsonb_build_object('eligible',
            coalesce(membership_state(w.official_player_key,now())->>'plan'='BLACK',false)) order by n)
          from jsonb_array_elements(result->'players') with ordinality a(item,n)
          join wallet_credentials w on w.riviera_id=item->>'rid' and w.revoked_at is null
        ),'[]'::jsonb));
      end if;
      return result || jsonb_build_object('promo_title',rule.promo_title,'promo_active',rule.promo_active,
        'eligibility',rule.eligibility,'promo_version',rule.promo_version);
    end if;

    if rule.promo_active is not true or rule.promo_version::text is distinct from x->>'promo_version'
      or rule.minimum is distinct from (x->>'minimum')::int then return '{"unavailable":true}'; end if;
    expanded:=replace(x->>'body','{promocion}',rule.promo_title);
    if length(expanded)>360 then return '{"unavailable":true}';end if;
    if rule.eligibility='BLACK' then
      select official_player_key into player from wallet_credentials
        where riviera_id=x->>'rid' and revoked_at is null for update;
      if player is null or membership_state(player,clock_timestamp())->>'plan' is distinct from 'BLACK'
        then return '{"unavailable":true}';end if;
    end if;
    result:=club_inbox(p_actor,sess,rid,op,jsonb_set(x,'{body}',to_jsonb(expanded)));
    if result ? 'id' then
      update club_inbox_messages set promo_minimum=rule.minimum where id=(result->>'id')::uuid and club=p_actor;
    end if;
    return result;
  end if;
  return club_inbox(p_actor,sess,rid,op,x);
end $$;
revoke all on function public.club_inbox_promo(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.club_inbox_promo(uuid,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
