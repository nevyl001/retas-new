begin;
set local lock_timeout='3s';
-- In-app only. Campaigns are read on demand inside existing membership notices.
create table public.card_preferences(
 player uuid primary key references public.riviera_official_player_identity(official_player_key),
 promotions boolean not null default false,birthday boolean not null default false,
 reviews boolean not null default false,updated timestamptz not null default now());
create table public.card_notices(
 id uuid primary key default gen_random_uuid(), actor uuid not null,
 kind text not null check(kind in ('promotions','birthday','reviews')),
 plan text check(plan in ('ID','BLACK')),club uuid references public.users(id),
 category text,benefit uuid references public.membership_benefits(id),link text,
 starts timestamptz not null,ends timestamptz not null check(ends>starts),
 enabled boolean not null default true,
 check((kind='promotions')=(benefit is not null)),
 check((kind='reviews')=(link is not null)),
 check(link is null or link ~ '^https://(g[.]page|search[.]google[.]com|www[.]google[.]com|maps[.]app[.]goo[.]gl)/[^[:space:]]+$'));
create index card_notice_window on public.card_notices(ends,starts) where enabled;
create table public.card_dismissals(
 player uuid references public.riviera_official_player_identity(official_player_key),
 notice uuid references public.card_notices(id),primary key(player,notice));
alter table public.card_preferences enable row level security;
alter table public.card_notices enable row level security;
alter table public.card_dismissals enable row level security;
revoke all on public.card_preferences,public.card_notices,public.card_dismissals from public,anon,authenticated,service_role;
create function public.card_messages(actor_id uuid,sess text,rid text,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r record; prefs card_preferences; ts timestamptz:=now(); target uuid;
begin
 if actor_id is not null then
  if not exists(select from admin_users where user_id=actor_id) then raise exception 'forbidden';end if;
  if op='create' then
   insert into card_notices(id,actor,kind,plan,category,club,benefit,link,starts,ends)
   values((x->>'id')::uuid,actor_id,x->>'kind',nullif(x->>'plan',''),nullif(trim(x->>'category'),''),
   nullif(x->>'club','')::uuid,nullif(x->>'benefit','')::uuid,nullif(x->>'link',''),(x->>'starts')::timestamptz,(x->>'ends')::timestamptz)
   on conflict(id) do nothing;
  elsif op='stop' then update card_notices set enabled=false where id=(x->>'id')::uuid;
  elsif op<>'manage' then raise exception 'invalid';end if;
  return jsonb_build_object('rows',(select jsonb_agg(to_jsonb(n)) from card_notices n where enabled and ends>ts),
   'offers',(select jsonb_agg(jsonb_build_object('id',id,'title',title)) from membership_benefits where enabled and ends>ts));
 end if;
 select c.official_player_key k,j.id,j.nombre,j.categoria::text category,j.fecha_nacimiento dob into r
 from wallet_credentials c join riviera_official_player_identity i on i.official_player_key=c.official_player_key and i.riviera_id=c.riviera_id and i.canonical_riviera_jugador_id=c.verified_profile
 join riviera_jugadores j on j.id=c.verified_profile and j.visible_publico and j.estado='activo'
 where c.riviera_id=rid and c.session_hash=sess and c.session_until>ts and c.activated_at is not null and c.revoked_at is null and c.selected_at is not null;
 if not found then raise exception 'forbidden';end if;
 if op='preferences' then
  insert into card_preferences(player,promotions,birthday,reviews) values(r.k,x->'promotions'='true'::jsonb,x->'birthday'='true'::jsonb,x->'reviews'='true'::jsonb)
  on conflict(player) do update set promotions=excluded.promotions,birthday=excluded.birthday,reviews=excluded.reviews,updated=ts;
 elsif op='dismiss' then
  insert into card_dismissals values(r.k,(x->>'id')::uuid) on conflict do nothing;
 elsif op<>'read' then raise exception 'invalid';end if;
 select * into prefs from card_preferences where player=r.k;
 return jsonb_build_object('preferences',to_jsonb(prefs)-'player'-'updated',
 'prizes',(select jsonb_agg(snapshot->>'nombre') from rewards_redemptions where jugador_id=r.id
  and estado='reservado' and reserva_hasta>ts and snapshot->>'nombre' is not null),
 'messages',(select jsonb_agg(to_jsonb(m)) from (
 select distinct on(n.kind) n.kind,n.id,n.link,case n.kind when 'birthday' then '¡Feliz cumpleaños, '||split_part(r.nombre,' ',1)||'! Tu comunidad Riviera Open celebra contigo.'
 when 'reviews' then '¿Cómo fue tu experiencia?' else b.title end title
 from card_notices n left join membership_benefits b on b.id=n.benefit
 where n.enabled and n.starts<=ts and n.ends>ts and (n.plan is null or n.plan=membership_state(r.k,ts)->>'plan')
 and (n.category is null or n.category=r.category) and (n.club is null or n.club=membership_home(r.k,r.id))
 and not exists(select from card_dismissals d where d.player=r.k and d.notice=n.id)
 and ((n.kind='promotions' and prefs.promotions and b.enabled and b.published_at<=ts and b.starts<=ts and b.ends>ts
   and (b.capacity is null or b.capacity>(select count(*) from privilege_log l where l.benefit=b.id and confirmed is not null)))
 or (n.kind='birthday' and prefs.birthday and r.dob<current_date and to_char(r.dob,'MMDD')=to_char(ts at time zone 'America/Mexico_City','MMDD'))
 or (n.kind='reviews' and prefs.reviews and exists(select from wallet_visits v where v.player_key=r.k and v.voided_at is null
 and v.visited_at between greatest(n.starts,ts-interval '7 days') and ts and (n.club is null or v.club=n.club))))
 order by n.kind,n.starts desc,n.id)m));
end $$;
revoke all on function public.card_messages(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.card_messages(uuid,text,text,text,jsonb) to service_role;
commit;
