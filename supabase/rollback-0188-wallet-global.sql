-- Solo después de retirar 0189. Invalida las referencias y sesiones temporales.
begin;
drop function public.wallet_sports(uuid);
drop function public.wallet_supervise(uuid,text,uuid,text);
drop function public.wallet_otp(text,text,text,text,text,text);
drop table public.wallet_challenges;
update public.wallet_credentials set code_hash=null,code_until=null,session_hash=null,session_until=null;
commit;
