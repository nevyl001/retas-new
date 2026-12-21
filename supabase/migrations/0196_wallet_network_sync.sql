begin;
-- A row is an invalidation signal only. No visit, player, or location leaves the API.
create table public.wallet_network_signal (
  club uuid primary key,
  revision uuid not null default gen_random_uuid()
);
alter table public.wallet_network_signal enable row level security;
revoke all on public.wallet_network_signal from public, anon, authenticated;
grant select on public.wallet_network_signal to authenticated;
create function public.wallet_can_read_signal(target uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.admin_users where user_id=auth.uid())
    or (target=auth.uid() and exists(
      select from public.organizador_game_modes g, public.wallet_network_settings s
      where g.organizador_id=target and g.wallet_checkin and s.enabled))
$$;
revoke all on function public.wallet_can_read_signal(uuid) from public,anon,authenticated;
grant execute on function public.wallet_can_read_signal(uuid) to authenticated;
create policy wallet_signal_scope on public.wallet_network_signal for select to authenticated
using(public.wallet_can_read_signal(club));
create function public.wallet_notify_visit() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into public.wallet_network_signal(club) values(new.club)
  on conflict (club) do update set revision=excluded.revision;
  return new;
end $$;
revoke all on function public.wallet_notify_visit() from public,anon,authenticated;
create trigger wallet_visit_signal after insert or update of voided_at on public.wallet_visits
for each row execute function public.wallet_notify_visit();
do $$ begin
 if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
   alter publication supabase_realtime add table public.wallet_network_signal;
 end if;
end $$;

-- One shared lease across all serverless instances. The key is a digest of the query.
create table public.wallet_geocode_cache (
  key text primary key, result jsonb, expires timestamptz not null, lease uuid
);
alter table public.wallet_geocode_cache enable row level security;
revoke all on public.wallet_geocode_cache from public,anon,authenticated;
create function public.wallet_geocode_slot(p_key text,p_lease uuid,p_result jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare cached jsonb;
begin
 if p_key !~ '^[0-9a-f]{64}$' or p_lease is null then raise exception 'invalid slot'; end if;
 perform pg_advisory_xact_lock(196,282);
 if p_result is not null then
   update public.wallet_geocode_cache set expires=clock_timestamp()+interval '1100 milliseconds',lease=null
     where key='gate' and lease=p_lease;
   if found and jsonb_typeof(p_result)='array' then
     insert into public.wallet_geocode_cache(key,result,expires)
       values(p_key,p_result,clock_timestamp()+interval '24 hours')
       on conflict(key) do update set result=excluded.result,expires=excluded.expires;
   end if;
   return '{}'::jsonb;
 end if;
 delete from public.wallet_geocode_cache where expires<=clock_timestamp();
 select result into cached from public.wallet_geocode_cache where key=p_key;
 if found then return jsonb_build_object('rows',cached); end if;
 insert into public.wallet_geocode_cache(key,expires,lease)
 values('gate',clock_timestamp()+interval '20 seconds',p_lease) on conflict do nothing;
 return jsonb_build_object('allowed',found);
end $$;
revoke all on function public.wallet_geocode_slot(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.wallet_geocode_slot(text,uuid,jsonb) to service_role;
commit;
