begin;
set local search_path=pg_catalog,public;
set local lock_timeout='4s';
-- La emisión es selected_at. Antes solo se reserva la sesión, sin tarjeta ni QR.
create unique index wallet_one_permanent_identity on public.wallet_credentials(official_player_key);
create unique index wallet_one_permanent_rid on public.wallet_credentials(riviera_id);
update public.wallet_challenges set proof=null,challenge='',expires=now();
update public.wallet_credentials set code_hash=null,code_until=null,mobile_hash=null where code_hash is not null;
revoke execute on function public.wallet_supervise(uuid,text,uuid,text),public.wallet_activate(text,text,text) from service_role;

create function public.card_status(p_rid text) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select from wallet_credentials c
 join riviera_official_player_identity i on i.official_player_key=c.official_player_key and i.riviera_id=c.riviera_id
 join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id and j.id=c.verified_profile
 where c.riviera_id=p_rid and c.revoked_at is null and c.activated_at is not null and c.selected_at is not null
 and j.estado='activo' and j.visible_publico)
$$;

-- El servicio de correo privado sigue resolviendo el único destino dentro de Postgres.
create or replace function public.membership_pilot_mail(p_rid text,p_proof text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare recipient text;
begin
 perform 1 from membership_pilot_control where enabled for share;
 if not found then return null;end if;
 update wallet_challenges c set delivered_for=c.sent
 from riviera_official_player_identity i join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where i.riviera_id=p_rid and j.visible_publico and j.estado='activo'
 and c.identity_key=i.official_player_key and c.rid=p_rid and c.profile_id=j.id and c.revision=j.xmin::text
 and c.proof=p_proof and length(p_proof)=43 and c.expires>clock_timestamp() and c.attempts<5 and c.sends<=3
 and c.delivered_for is distinct from c.sent
 returning lower(trim(j.email)) into recipient;
 return recipient;
end $$;

-- La misma operación consume el reto y rota la sesión. Nunca devuelve la sesión ni una referencia.
create function public.card_otp(p_rid text,p_challenge text,p_proof text,p_email text,p_phone text,p_session text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare person record; existing wallet_credentials; result text; cid uuid;
begin
 perform 1 from membership_pilot_control where enabled for share;
 if not found then return null; end if;
 select i.official_player_key k,j.id into person from riviera_official_player_identity i
 join riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
 where i.riviera_id=p_rid and j.visible_publico and j.estado='activo' for update of i for share of j;
 if not found then return null; end if;
 select * into existing from wallet_credentials where official_player_key=person.k or riviera_id=p_rid for update;
 if found and (existing.revoked_at is not null or existing.official_player_key is distinct from person.k or
   existing.verified_profile<>person.id or existing.riviera_id<>p_rid) then return null;end if;
 if p_session is not null and (p_session !~ '^[0-9a-f]{64}$' or not exists(
    select from wallet_challenges where identity_key=person.k and delivered_for=sent and proof is not null
 )) then return null;end if;
 -- Reutiliza la comprobación canónica, los límites y la caducidad de 0188.
 result:=wallet_otp(p_rid,p_challenge,p_proof,p_email,p_phone,p_session);
 if p_session is null then return result;end if;
 if result is distinct from 'pending' then return null;end if;
 update wallet_challenges set proof=null,challenge='',expires=clock_timestamp() where identity_key=person.k;
 insert into wallet_credentials(official_player_key,verified_profile,riviera_id,activated_at,session_hash,session_until)
 values(person.k,person.id,p_rid,clock_timestamp(),p_session,clock_timestamp()+interval '8 hours')
 on conflict (official_player_key) do update set session_hash=excluded.session_hash,session_until=excluded.session_until,
 activated_at=coalesce(wallet_credentials.activated_at,excluded.activated_at),mobile_hash=null,code_hash=null,code_until=null
 where wallet_credentials.revoked_at is null and wallet_credentials.verified_profile=excluded.verified_profile
 and wallet_credentials.riviera_id=excluded.riviera_id returning id into strict cid;
 insert into wallet_audit(credential,operation) values(cid,'email_otp_session');
 return 'ok';
end $$;
revoke all on function public.card_status(text),public.card_otp(text,text,text,text,text,text),public.membership_pilot_mail(text,text) from public,anon,authenticated;
grant execute on function public.card_status(text),public.card_otp(text,text,text,text,text,text),public.membership_pilot_mail(text,text) to service_role;
notify pgrst,'reload schema';
commit;
