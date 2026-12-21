begin;
-- Un reto por identidad. La cookie y el OTP nunca llegan en claro.
create table public.wallet_challenges (
  identity_key uuid primary key references public.riviera_official_player_identity(official_player_key) on delete cascade,
  profile_id uuid not null, rid text not null, revision text not null,
  challenge text not null, proof text, expires timestamptz not null,
  attempts int not null, sent timestamptz not null, window_start timestamptz not null, sends int not null
);
alter table public.wallet_challenges enable row level security;
revoke all on public.wallet_challenges from public,anon,authenticated,service_role;

create function public.wallet_otp(p_rid text,p_challenge text,p_proof text,
  p_email text,p_phone text,p_reference text)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  person record;
  old public.wallet_challenges%rowtype;
  cid uuid;
  fresh boolean;
  ts timestamptz;
begin
  if length(p_challenge) is distinct from 43 or length(p_proof) is distinct from 43 then return null; end if;
  select i.official_player_key k,j.id,j.xmin::text revision,lower(trim(j.email)) mail,
    regexp_replace(trim(j.telefono),'[^0-9]','','g') phone
    into person from public.riviera_official_player_identity i
    join public.riviera_jugadores j on j.id=i.canonical_riviera_jugador_id
    where i.riviera_id=p_rid and j.estado='activo' and j.visible_publico
    for update of i for share of j;
  if not found then return null; end if;
  -- Una revocación administrativa no puede deshacerse por autoservicio.
  select id into cid from public.wallet_credentials where official_player_key=person.k
    and verified_profile=person.id and riviera_id=p_rid and revoked_at is null for update;
  -- La reposición tras baja exige el mismo control presencial que el alta.
  if cid is null and exists(select 1 from public.wallet_credentials
    where (official_player_key=person.k or riviera_id=p_rid) and revoked_at is null) then return null; end if;
  select * into old from public.wallet_challenges where identity_key=person.k for update;
  ts:=clock_timestamp();
  if p_reference is null then
    fresh:=old.window_start is null or old.window_start<=ts-interval '1 hour';
    if person.mail is distinct from p_email or coalesce(person.mail,'')='' or person.mail like '%@padel.local'
      or regexp_replace(person.phone,'^52([0-9]{10})$','\1') is distinct from p_phone
      or coalesce(p_phone,'') !~ '^[0-9]{8,15}$'
      or old.sent>ts-interval '60 seconds' or (not fresh and old.sends>=3) then return null; end if;
    insert into public.wallet_challenges values(person.k,person.id,p_rid,person.revision,p_challenge,p_proof,
      ts+interval '5 minutes',0,ts,case when fresh then ts else old.window_start end,case when fresh then 1 else old.sends+1 end)
    on conflict(identity_key) do update set profile_id=excluded.profile_id,rid=excluded.rid,
      revision=excluded.revision,challenge=excluded.challenge,proof=excluded.proof,expires=excluded.expires,
      attempts=0,sent=ts,window_start=excluded.window_start,sends=excluded.sends;
    return person.mail;
  end if;
  if exists(select 1 from public.wallet_credentials where id=cid and created_at>old.sent) or old.proof is null or old.expires<=ts or old.attempts>=5 or old.rid<>p_rid
    or old.profile_id<>person.id or old.revision<>person.revision or old.challenge<>p_challenge
    or length(p_reference)<>64 then return null; end if;
  update public.wallet_challenges set attempts=attempts+1,
    proof=case when proof=p_proof or attempts>=4 then null else proof end where identity_key=person.k;
  if old.proof<>p_proof then return null; end if;
  -- El correo acreditado NO concede una sesión de emisión.
  update public.wallet_challenges set challenge=p_reference,expires=ts+interval '5 minutes' where identity_key=person.k;
  return 'pending';
end $$;

create function public.wallet_supervise(p_actor uuid,p_rid text,p_id uuid,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare cid uuid;
begin
  perform 1 from public.riviera_official_player_identity where riviera_id=p_rid for update;
  update public.wallet_challenges t set challenge='',expires=now()
    from public.riviera_jugadores j
    where t.rid=p_rid and t.profile_id=p_id and j.id=p_id and t.revision=j.xmin::text
      and t.proof is null and length(p_reference)=64 and t.challenge=p_reference and t.expires>clock_timestamp()
      and not exists(select 1 from public.wallet_credentials c where c.riviera_id=p_rid and c.revoked_at>=t.sent);
  if not found then return null; end if;
  cid:=public.wallet_manage(p_actor,'authorize',p_rid,p_id,p_reference);
  update public.wallet_credentials set code_until=now()+interval '5 minutes' where id=cid;
  insert into public.wallet_audit(credential,actor,operation) values(cid,p_actor,'phone_verified_in_person');
  return cid;
end $$;
revoke all on function public.wallet_supervise(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.wallet_supervise(uuid,text,uuid,text) to service_role;

create function public.wallet_sports(p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  with base as materialized (
    select public.wallet_pass_profile(p_id) card, j.id,j.pais_codigo,j.categoria,j.genero,j.rating_fiabilidad,c.official_player_key
    from public.wallet_credentials c join public.riviera_jugadores j on j.id=c.verified_profile where c.id=p_id
  ), activity as materialized (
    select p.metadata->>'organizador_id' host,p.tipo_evento::text kind,p.metadata,p.resultado,p.sets_favor,p.sets_contra
    from base b cross join lateral public.riviera_list_participaciones_for_jugador_ids(
      array(select public.get_public_career_jugador_ids(b.id)),2147483647) p
    where b.card is not null and p.metadata->>'subtipo' is distinct from 'ajuste_manual'
      and coalesce(trim(p.evento_nombre),'') not like 'Ajuste manual%'
  )
  select b.card || jsonb_build_object(
    'country',b.pais_codigo,'confidence',b.rating_fiabilidad,
    'pointsUpdated',(select updated_at from public.riviera_official_player_totals where official_player_key=b.official_player_key),'points',case when b.card->>'rank' is not null then public.riviera_official_display_puntos_for_jugador(b.id) end,
    'activity',(select jsonb_agg(jsonb_build_object(
      'tipo_evento',kind,'resultado',resultado,'sets_favor',sets_favor,'sets_contra',sets_contra,
      'metadata',(select jsonb_object_agg(key,value) from jsonb_each(coalesce(metadata,'{}')::jsonb)
       where key in ('subtipo','placement','campeon_torneo','subcampeon_torneo','posicion','posicion_final','posicion_jornada',
        'lugar','lugar_label','partidos_ganados','partidos_perdidos','victorias_ranking','partidos_jugados','partidos','partidos_empatados'))
       )) from activity),
    'wins',s.victorias,'losses',s.derrotas,'draws',s.empates,
    'clubs',coalesce((
      select jsonb_agg(jsonb_build_object('name',public.get_organizador_display_name(u.id),'clubId',u.id,'events',h.events,'category',b.categoria,
          'position',r.posicion,'points',r.puntos) order by public.get_organizador_display_name(u.id),u.id)
      from (
        select host,count(*) events from activity group by host
      ) h join public.users u on u.id::text=h.host
      left join lateral public.riviera_ranking_posicion_jugador_por_organizador(
        u.id,b.id,b.categoria::text,coalesce(b.genero::text,'M')) r on true
    ),'[]'::jsonb))
  from base b left join public.jugador_stats s on s.jugador_id=b.id where b.card is not null
$$;
revoke all on function public.wallet_otp(text,text,text,text,text,text),public.wallet_sports(uuid) from public,anon,authenticated;
grant execute on function public.wallet_otp(text,text,text,text,text,text),public.wallet_sports(uuid) to service_role;
commit;
