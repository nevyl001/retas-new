begin;
set local lock_timeout='3s';
-- Service only. Web callers must additionally bind the browser session before reading.
create function public.wallet_compact(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r record; home uuid; s jsonb; card jsonb;
begin
 select c.official_player_key k,c.riviera_id rid,j.id,j.nombre,j.categoria,j.genero
 into r from wallet_credentials c
 join riviera_official_player_identity i on i.official_player_key=c.official_player_key
   and i.riviera_id=c.riviera_id and i.canonical_riviera_jugador_id=c.verified_profile
 join riviera_jugadores j on j.id=c.verified_profile and j.visible_publico and j.estado='activo'
 where c.id=p_id and c.selected_at is not null and c.activated_at is not null and c.revoked_at is null;
 if not found then return null; end if;
 s:=membership_state(r.k,now());
 if s->>'plan'='BLACK' then
   card:=wallet_pass_profile(p_id);
 else
   home:=membership_home(r.k,r.id);
   card:=jsonb_build_object('name',r.nombre,'rid',r.rid,'registration',
     case when home is not null then jsonb_build_object('name',get_organizador_display_name(home),
     'position',(select posicion from riviera_ranking_posicion_jugador_por_organizador(home,r.id,r.categoria::text,coalesce(r.genero::text,'M')))) end);
 end if;
 if card is null or s is null then return null; end if;
 return jsonb_build_object('state',s||jsonb_build_object('selected',true),'card',card);
end $$;
revoke all on function public.wallet_compact(uuid) from public,anon,authenticated;
grant execute on function public.wallet_compact(uuid) to service_role;

-- One queued row per existing representation. No queue creation for web-only players.
create function public.wallet_mark_member() returns trigger language plpgsql security definer
 set search_path=pg_catalog,public as $$
declare k uuid;
begin
 if tg_table_name='wallet_visits' then k:=new.player_key;
 elsif tg_table_name='riviera_official_player_totals' then k:=new.official_player_key;
 else k:=new.player; end if;
 update wallet_passes p set changed_at=clock_timestamp(),next_sync=now(),attempts=0
 from wallet_credentials c where c.official_player_key=k and c.id=p.credential and c.revoked_at is null;
 return new;
end $$;
revoke all on function public.wallet_mark_member() from public,anon,authenticated,service_role;
create trigger wallet_member_event after insert on public.membership_events for each row execute function public.wallet_mark_member();
create trigger wallet_member_visit after insert or update of voided_at on public.wallet_visits for each row execute function public.wallet_mark_member();
create trigger wallet_member_totals after insert or update of updated_at on public.riviera_official_player_totals for each row execute function public.wallet_mark_member();
commit;
