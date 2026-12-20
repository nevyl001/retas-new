begin;
do $$ begin
 if exists(select from public.membership_pilot_control where enabled) then raise exception 'Cerrar el piloto primero';end if;
end $$;
drop function public.membership_pilot_mail(text,text);
alter table public.wallet_challenges drop column delivered_for;
drop function public.membership_pilot(uuid,text,text,boolean);
drop table public.membership_pilot_players,public.membership_pilot_control;
commit;
