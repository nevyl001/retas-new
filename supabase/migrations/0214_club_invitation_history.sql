begin;
set local lock_timeout='3s';
create index if not exists club_inbox_sent on public.club_inbox_messages(club,sent_at desc,id desc);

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
           m.read_at is not null as opened,m.promo_minimum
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
