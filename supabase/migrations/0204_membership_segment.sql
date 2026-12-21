-- Estado de membresía por lote para la vista Jugadores del panel maestro.
-- Solo lectura: reutiliza membership_state como fuente de verdad y no expone contacto.
create or replace function public.membership_segment(p_actor uuid,p_rids text[])
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from admin_users where user_id=p_actor) then raise exception 'forbidden';end if;
 if coalesce(cardinality(p_rids),0)>1000 then raise exception 'too_many';end if;
 return coalesce((
  select jsonb_object_agg(i.riviera_id,jsonb_build_object(
   'plan',membership_state(i.official_player_key,now())->>'plan',
   'card',exists(select 1 from wallet_credentials c where c.official_player_key=i.official_player_key
     and c.activated_at is not null and c.selected_at is not null and c.revoked_at is null)))
  from riviera_official_player_identity i
  where i.riviera_id=any(p_rids)),'{}'::jsonb);
end $$;
revoke all on function public.membership_segment(uuid,text[]) from public,anon,authenticated;
grant execute on function public.membership_segment(uuid,text[]) to service_role;
