-- Requires explicit deployment approval. No new subscription model or table grants.
begin;
create or replace function public.club_inbox_expire_push(p_message uuid, p_subscription jsonb)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  delete from public.club_inbox_push s
  using public.club_inbox_messages m, public.wallet_credentials c
  where m.id=p_message and m.credential=s.credential and c.id=s.credential
    and s.binding=c.session_hash and s.endpoint=p_subscription->>'endpoint'
    and s.subscription=p_subscription;
  return found;
end $$;
revoke all on function public.club_inbox_expire_push(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.club_inbox_expire_push(uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
