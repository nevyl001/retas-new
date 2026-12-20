-- Detener primero la emisión y los procesos de red. No borrar visitas.
begin;
create schema if not exists wallet_archive;
revoke all on schema wallet_archive from public,anon,authenticated;
drop function public.wallet_complete_contact(uuid,text,uuid,text,text);
drop function public.wallet_network_profile(uuid);
drop function public.wallet_activity(uuid,text,text,jsonb);
drop function public.wallet_network(uuid,text,jsonb);
drop function public.wallet_transfer(text,text,text,boolean);
create table wallet_archive.flags_0189 as select organizador_id,wallet_checkin from public.organizador_game_modes;
alter table public.organizador_game_modes drop column wallet_checkin;
alter table public.wallet_credentials drop column mobile_hash,drop column mobile_until,drop column mobile_session;
alter table public.wallet_visits set schema wallet_archive;
alter table public.wallet_network_audit set schema wallet_archive;
alter table public.wallet_network_settings set schema wallet_archive;
commit;
