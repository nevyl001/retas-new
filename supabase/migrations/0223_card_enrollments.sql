-- 0223: avisos de inscripciones deportivas. Activación con RIVIERA_ENROLLMENTS.
begin;
set local lock_timeout='3s';
create table public.card_enrollments(
 id uuid primary key default gen_random_uuid(),
 player uuid not null references public.riviera_official_player_identity(official_player_key) on delete cascade,
 source text not null, event_id uuid not null, club uuid not null,
 title text not null, cta_url text not null, sent_at timestamptz not null default clock_timestamp(),
 read_at timestamptz, hidden_at timestamptz, claimed_at timestamptz,
 unique(player,source,event_id)
);
create index card_enrollment_pending on public.card_enrollments(sent_at) where claimed_at is null;
create table public.card_push_off(credential uuid primary key references public.wallet_credentials(id) on delete cascade);
alter table public.card_enrollments enable row level security;
alter table public.card_push_off enable row level security;
revoke all on public.card_enrollments,public.card_push_off from public,anon,authenticated,service_role;

create function public.capture_card_enrollment() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 src text; eid uuid; org uuid; players_ids uuid[]; event_name text; label text;
 dest text; slug text; fmt text; expected uuid; day_no int; league uuid;
begin
 if tg_table_name='liga_jornada_participantes' then
   src:='league'; eid:=new.jornada_id;
   select l.id,l.organizador_id,l.nombre,j.numero into league,org,event_name,day_no
   from liga_jornadas j join ligas l on l.id=j.liga_id where j.id=eid and l.es_publica;
   label:='Jornada '||day_no;
   dest:='/public/liga/'||league||'/jornada/'||day_no;
   select array_agg(r.id) into players_ids from riviera_jugadores r
    where r.organizador_id=org and r.estado='activo' and (r.legacy_liga_jugador_id=new.jugador_id or r.id=new.jugador_id);
   if cardinality(players_ids) is distinct from 1 then return new; end if;
 else
   if tg_table_name='tournament_open_registration_entries' then
     if new.status is distinct from 'confirmed' then return new; end if;
     select mode_type,entity_id,public_slug into src,eid,slug from tournament_open_registration
      where id=new.registration_id and enabled and status not in ('draft','cancelled');
     players_ids:=array[new.riviera_jugador_id]; expected:=new.official_player_key;
   elsif tg_table_name='tournament_public_config' then
     if tg_op='UPDATE' and old.americano_live->'roster' is not distinct from new.americano_live->'roster' then return new; end if;
     if jsonb_typeof(new.americano_live->'roster') is distinct from 'array' then return new; end if;
     src:='americano'; eid:=new.tournament_id;
     select user_id into org from tournaments where id=eid;
     select array_agg(r.id) into players_ids from riviera_jugadores r
       join jsonb_array_elements(new.americano_live->'roster') entry
         on entry->>'id' in (r.legacy_player_id::text,r.id::text)
       where r.organizador_id=org and r.estado='activo'
       and not exists(select from riviera_jugadores other where other.organizador_id=org and other.estado='activo'
        and entry->>'id' in (other.legacy_player_id::text,other.id::text) and other.id<>r.id);
   elsif tg_table_name='pairs' then
     if new.is_virtual then return new; end if;
     src:='reta'; eid:=new.tournament_id;
     select user_id into org from tournaments where id=eid;
     select array_agg(r.id) into players_ids from riviera_jugadores r
       where r.organizador_id=org and r.estado='activo' and r.legacy_player_id in(new.player1_id,new.player2_id)
       and not exists(select 1 from riviera_jugadores other where other.organizador_id=org
         and other.estado='activo' and other.legacy_player_id=r.legacy_player_id and other.id<>r.id);
   else
     src:='duelo_2v2'; eid:=new.id;
     players_ids:=array[new.pareja_a_j1_id,new.pareja_a_j2_id,new.pareja_b_j1_id,new.pareja_b_j2_id];
   end if;
   if src='duelo_2v2' then
     select organizador_id,nombre into org,event_name from duelos_2v2 where id=eid;
     label:='Duelo 2 vs 2'; dest:='/public/duelo-2v2/'||eid;
   elsif src in ('reta','americano','round_robin') then
     select t.user_id,t.name,coalesce(p.format,t.format) into org,event_name,fmt
       from tournaments t left join tournament_public_config p on p.tournament_id=t.id where t.id=eid;
     label:=case when src='americano' or lower(fmt) like '%americano%' then 'Americano' else 'Round Robin' end;
     src:='reta'; dest:=case when label='Americano' then '/public/americano/' else '/public/' end||eid;
   else return new;
   end if;
   if slug is null then
     select public_slug into slug from tournament_open_registration where entity_id=eid and enabled
      and status not in ('draft','cancelled','closed') order by created_at desc limit 1;
   end if;
   if slug ~ '^[a-zA-Z0-9_-]+([.][a-zA-Z0-9_-]+)*$' then dest:='/jugar/'||slug;
   elsif src='duelo_2v2' and not exists(select from duelos_2v2 where id=eid and es_publico) then return new;
   elsif src='reta' and not exists(select from tournaments where id=eid and is_public) then return new;
   end if;
 end if;
 if org is null or dest is null or event_name is null then return new; end if;
 insert into card_enrollments(player,source,event_id,club,title,cta_url)
 select distinct resolved.player_key,src,eid,org,'Has sido inscrito en '||left(trim(event_name),150)||' · '||label,dest
 from unnest(players_ids) r(id)
 join lateral (
   select (array_agg(distinct i.official_player_key))[1] as player_key
   from (
   select r.id as profile
   union select jugador_id from organizer_player_access where local_jugador_id=r.id and grantee_organizer_id=org and is_active
   union select oi.canonical_riviera_jugador_id from riviera_official_player_profile_link pl
     join riviera_official_player_identity oi using(official_player_key) where pl.riviera_jugador_id=r.id and pl.organizer_id=org
   ) linked
   join riviera_official_player_identity i on i.canonical_riviera_jugador_id=linked.profile
   having count(distinct i.official_player_key)=1
 ) resolved on true
 where expected is null or expected=resolved.player_key
 on conflict(player,source,event_id) do nothing;
 return new;
end $$;
revoke all on function public.capture_card_enrollment() from public,anon,authenticated,service_role;
create trigger card_registration_confirmed after insert or update of status,official_player_key,riviera_jugador_id on public.tournament_open_registration_entries for each row execute function public.capture_card_enrollment();
create trigger card_league_confirmed after insert or update of jugador_id,jornada_id on public.liga_jornada_participantes for each row execute function public.capture_card_enrollment();
create trigger card_americano_confirmed after insert or update of americano_live on public.tournament_public_config
 for each row when (new.americano_live is not null) execute function public.capture_card_enrollment();
create trigger card_pair_confirmed after insert or update of player1_id,player2_id on public.pairs for each row execute function public.capture_card_enrollment();
create trigger card_duel_confirmed after insert or update of pareja_a_j1_id,pareja_a_j2_id,pareja_b_j1_id,pareja_b_j2_id on public.duelos_2v2 for each row execute function public.capture_card_enrollment();

create function public.card_enrollment_inbox(sess text,rid text,op text,x jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c wallet_credentials; result jsonb;
begin
 select * into c from wallet_credentials where session_hash=sess and riviera_id=rid and session_until>clock_timestamp()
 and selected_at is not null and activated_at is not null and revoked_at is null for update;
 if not found or card_status(rid) is not true then return null; end if;
 if op='inbox' then
   result:=club_inbox_card(sess,rid,op,'{}');
   return result || jsonb_build_object('pushOff',exists(select from card_push_off where credential=c.id),
     'enrollments',coalesce((select jsonb_agg(to_jsonb(n) order by sent_at desc) from (
       select id,'enrollment' as type,title,cta_url,club,get_organizador_display_name(club) as name,sent_at,read_at
       from card_enrollments where player=c.official_player_key and hidden_at is null order by sent_at desc
     ) n),'[]'::jsonb));
 elsif op='push' then
   if not (x ? 'subscription') then
     insert into card_push_off values(c.id) on conflict do nothing;
   elsif x->'explicit'='true'::jsonb then
     delete from card_push_off where credential=c.id;
   elsif exists(select from card_push_off where credential=c.id) then return '{"off":true}';
   end if;
   return club_inbox_promo(null,sess,rid,op,x-'explicit');
 elsif op in ('read','hide') then
   update card_enrollments set read_at=coalesce(read_at,now()),hidden_at=case when op='hide' then now() end
    where id=(x->>'id')::uuid and player=c.official_player_key and hidden_at is null;
   if found then return '{"ok":true}'; end if;
 end if;
 return null;
end $$;

-- Claim committed rows once, independently of browser delivery. No replay on provider failure.
create function public.card_enrollment_batch() returns jsonb language sql security definer set search_path=pg_catalog,public,pg_temp as $$
 with batch as (
   update card_enrollments set claimed_at=now() where id in (
     select id from card_enrollments where claimed_at is null order by sent_at limit 16 for update skip locked
   ) returning *
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'cta_url',b.cta_url,'subscription',s.subscription)),'[]')
 from batch b join wallet_credentials c on c.official_player_key=b.player
 join club_inbox_push s on s.credential=c.id and s.binding=c.session_hash
 where c.revoked_at is null and c.activated_at is not null and c.selected_at is not null and c.session_until>now()
 and card_status(c.riviera_id) and b.hidden_at is null and b.read_at is null and b.sent_at>now()-interval '1 hour'
 and not exists(select from card_push_off where credential=c.id)
$$;
create function public.card_enrollment_expire(p_message uuid,p_subscription jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 delete from club_inbox_push s using wallet_credentials c,card_enrollments e
 where e.id=p_message and e.player=c.official_player_key and c.id=s.credential and s.binding=c.session_hash
 and s.endpoint=p_subscription->>'endpoint' and s.subscription=p_subscription;
 return found;
end $$;
revoke all on function public.card_enrollment_inbox(text,text,text,jsonb),public.card_enrollment_batch(),public.card_enrollment_expire(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.card_enrollment_inbox(text,text,text,jsonb),public.card_enrollment_batch(),public.card_enrollment_expire(uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
