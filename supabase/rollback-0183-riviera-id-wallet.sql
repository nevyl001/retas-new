-- Solo antes de emitir o de aceptar activaciones. Para pases existentes usar el plan de retirada.
begin;
lock table public.wallet_credentials in access exclusive mode;
do $$ begin
  if exists(select from public.wallet_credentials) then raise exception 'Conservar credenciales e historial'; end if;
  if to_regclass('wallet_archive.wallet_visits') is not null then
    if exists(select from wallet_archive.wallet_visits) then raise exception 'Conservar visitas';end if;
    alter table wallet_archive.wallet_visits drop constraint if exists wallet_visits_credential_fkey;
  end if;
end $$;
drop function public.wallet_manage(uuid,text,text,uuid,text), public.wallet_activate(text,text,text),
  public.wallet_logout(text), public.wallet_profile(uuid), public.wallet_claim(uuid,text,text),
  public.wallet_finish(uuid,timestamptz,text,text,boolean,boolean,boolean);
drop table public.wallet_devices, public.wallet_audit, public.wallet_passes, public.wallet_credentials;
commit;
