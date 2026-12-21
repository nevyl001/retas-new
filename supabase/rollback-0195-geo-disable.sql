-- Retirada funcional de Geo. Mantiene historial, auditoría y configuración de las sedes.
-- Promover la app 2.7 y no retirar 0194 ni recrear filas.
begin;
set local lock_timeout='4s';
revoke execute on function public.wallet_geo(text,text,jsonb,uuid,uuid) from service_role;
update public.wallet_venues set gps=false where gps;
notify pgrst,'reload schema';
commit;
