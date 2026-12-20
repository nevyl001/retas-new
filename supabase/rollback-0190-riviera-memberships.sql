-- Solo antes de abrir el piloto. Con datos, detener y preparar una reversión con archivo.
begin;
do $$ begin
 if exists(select from membership_events) or exists(select from membership_benefits) or exists(select from wallet_visits where qr_digest is not null)
 then raise exception 'Archivar el historial antes de revertir';end if;
end $$;
drop function membership_expiry(uuid),wallet_activity(uuid,text,text,jsonb), wallet_network(uuid,text,jsonb),membership_manage(uuid,uuid,text),
 membership_player(text,text,text),membership_admin(uuid,text,jsonb),membership_state(uuid,timestamptz),wallet_manage(uuid,text,text,uuid,text);
alter function wallet_manage_v1(uuid,text,text,uuid,text) rename to wallet_manage;
alter function wallet_activity_v1(uuid,text,text,jsonb) rename to wallet_activity;
alter function wallet_network_v1(uuid,text,jsonb) rename to wallet_network;
grant execute on function wallet_activity(uuid,text,text,jsonb),wallet_network(uuid,text,jsonb),wallet_manage(uuid,text,text,uuid,text) to service_role;
drop index membership_grants,membership_visits,wallet_permanent,wallet_permanent_rid;
alter table wallet_credentials drop column selected_at;
alter table wallet_visits drop column plan,drop column qr_digest;
drop table membership_events,membership_benefits,membership_periods,membership_orders,membership_gifts,membership_plans;
commit;
