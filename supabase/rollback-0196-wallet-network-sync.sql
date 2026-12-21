begin;
drop trigger wallet_visit_signal on public.wallet_visits;
drop function public.wallet_notify_visit();
drop table public.wallet_network_signal;
drop function public.wallet_can_read_signal(uuid);
drop function public.wallet_geocode_slot(text,uuid,jsonb);
drop table public.wallet_geocode_cache;
commit;
