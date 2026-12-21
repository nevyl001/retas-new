-- No automatic publication. Existing tournament rows remain untouched.
begin;
set local lock_timeout='3s';
create table public.riviera_web_publications (
 id uuid primary key default gen_random_uuid(),
 tournament_id uuid unique,
 name text not null check(length(trim(name)) between 1 and 140),
 visible boolean not null default false,
 image text not null default '' check(image='' or (length(image)<=1024 and image ~ '^https://[a-zA-Z0-9.-]+/[^[:space:]]+$')),
 website text not null default '' check(length(website)<=1024),
 description text not null default '' check(length(description)<=2000),
 club text not null default '' check(length(club)<=150),
 location text not null default '' check(length(location)<=200),
 event_date date,
 genre text check(genre in ('Open','Women')),
 status text check(status in ('upcoming','in-progress','completed')),
 registration_open boolean not null default false,
 categories text[] not null default '{}' check(categories <@ array['Open','1','2','3','4','5','6']),
 revision uuid not null default gen_random_uuid(),
 check(case when tournament_id is null then image<>'' and website ~ '^https://[a-zA-Z0-9.-]+(/[^[:space:]]*)?$'
 else event_date is not null and status is not null and genre is not null and trim(club)<>'' and trim(location)<>'' end)
);
create unique index riviera_web_brand on public.riviera_web_publications(lower(trim(name))) where tournament_id is null;
alter table public.riviera_web_publications enable row level security;
revoke all on public.riviera_web_publications from public,anon,authenticated;
grant select,insert,update on public.riviera_web_publications to authenticated;
create policy mother on public.riviera_web_publications to authenticated
 using (exists(select from public.admin_users where user_id=(select auth.uid())))
 with check (exists(select from public.admin_users where user_id=(select auth.uid())));

create function public.riviera_web_events() returns table(id uuid,name text)
language sql stable security definer set search_path='' as $$
 select t.id,t.nombre::text from public.torneo_express t where t.es_publico
 and exists(select from public.admin_users where user_id=auth.uid()) order by t.created_at desc
$$;
revoke all on function public.riviera_web_events() from public,anon,authenticated;
grant execute on function public.riviera_web_events() to authenticated;

create function public.riviera_web_catalog() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
 'sponsors',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'website',p.website,'logo',p.image)
 order by p.name) filter(where p.tournament_id is null),'[]'::jsonb),
 'tournaments',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'date',p.event_date,
 'club',p.club,'location',p.location,'genre',p.genre,'status',p.status,
 'registrationOpen',p.registration_open and p.status='upcoming','description',p.description,
 'photos',case when p.image='' then '[]'::jsonb else jsonb_build_array(p.image) end,
 'categories',coalesce((select jsonb_agg(jsonb_build_object('category',c,'tournamentId',p.id,'id',p.id::text||'-'||c))
 from unnest(p.categories) c),'[]'::jsonb)) order by p.event_date desc,p.id)
 filter(where t.id is not null),'[]'::jsonb))
 from public.riviera_web_publications p left join public.torneo_express t on t.id=p.tournament_id and t.es_publico
 where p.visible
$$;
revoke all on function public.riviera_web_catalog() from public;
grant execute on function public.riviera_web_catalog() to anon,authenticated;
notify pgrst,'reload schema';
commit;
