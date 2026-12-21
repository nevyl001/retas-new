begin;
set local lock_timeout='4s';
update public.membership_pilot_control set enabled=false;
update public.wallet_challenges set proof=null,challenge='',expires=now();
update public.wallet_credentials set session_hash=null,session_until=null,mobile_hash=null,code_hash=null,code_until=null;
drop function public.card_otp(text,text,text,text,text,text),public.card_status(text);
drop index public.wallet_one_permanent_rid,public.wallet_one_permanent_identity;
grant execute on function public.wallet_supervise(uuid,text,uuid,text),public.wallet_activate(text,text,text) to service_role;
create or replace function public.membership_pilot_mail(p_rid text,p_proof text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare recipient text;
begin
 update wallet_challenges c set delivered_for=c.sent
 from membership_pilot_players p join riviera_official_player_identity i on i.official_player_key=p.player
 join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where p.rid=p_rid and p.profile=j.id and i.riviera_id=p.rid and j.visible_publico and j.estado='activo'
 and c.identity_key=p.player and c.rid=p.rid and c.profile_id=j.id and c.revision=j.xmin::text
 and c.proof=p_proof and length(p_proof)=43 and c.expires>clock_timestamp() and c.attempts<5 and c.sends<=3
 and c.delivered_for is distinct from c.sent and (select enabled from membership_pilot_control)
 returning lower(trim(j.email)) into recipient;
 return recipient;
end $$;
revoke all on function public.membership_pilot_mail(text,text) from public,anon,authenticated;
grant execute on function public.membership_pilot_mail(text,text) to service_role;
delete from supabase_migrations.schema_migrations where version='0194' and name='riviera_card_self_service';
notify pgrst,'reload schema';
commit;
