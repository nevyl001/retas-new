-- Solo servidor. Ningún trigger sobre tablas deportivas.
begin;
create table public.wallet_credentials (
  id uuid primary key default gen_random_uuid(),
  official_player_key uuid references public.riviera_official_player_identity(official_player_key) on delete set null,
  -- Fijar la asociación verificada. Una fusión/reasignación no transfiere un pase.
  verified_profile uuid not null,
  riviera_id text not null check (riviera_id ~ '^RIV-[0-9]{8}$'),
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  revoked_at timestamptz,
  code_hash text, code_until timestamptz,
  session_hash text, session_until timestamptz
);
create unique index wallet_one_live on public.wallet_credentials(official_player_key) where revoked_at is null;
create index wallet_by_id on public.wallet_credentials(riviera_id, created_at desc);

create table public.wallet_passes (
  credential uuid references public.wallet_credentials(id) on delete cascade,
  provider text check (provider in ('apple','google')),
  issued_at timestamptz, synced_at timestamptz, installed boolean,
  fingerprint text, changed_at timestamptz not null default now(),
  next_sync timestamptz default now(), lease uuid, lease_until timestamptz,
  attempts integer not null default 0, last_error text,
  primary key (credential, provider)
);
create index wallet_due on public.wallet_passes(next_sync) where next_sync is not null;
create table public.wallet_devices (
  credential uuid not null references public.wallet_credentials(id) on delete cascade,
  device_hash text not null, encrypted_push text not null,
  primary key (credential, device_hash)
);
create index wallet_device_lookup on public.wallet_devices(device_hash);
create table public.wallet_audit (
  id uuid primary key default gen_random_uuid(),
  credential uuid not null references public.wallet_credentials(id),
  at timestamptz not null default clock_timestamp(),
  actor uuid, operation text not null, provider text, error_code text
);
create index wallet_audit_lookup on public.wallet_audit(credential, at desc);

alter table public.wallet_credentials enable row level security;
alter table public.wallet_passes enable row level security;
alter table public.wallet_devices enable row level security;
alter table public.wallet_audit enable row level security;
revoke all on public.wallet_credentials, public.wallet_passes, public.wallet_devices, public.wallet_audit
  from public, anon, authenticated, service_role;
grant select on public.wallet_credentials, public.wallet_passes, public.wallet_audit to service_role;
grant select,insert,update,delete on public.wallet_devices to service_role;

-- Eventos administrativos con actor validado por Auth en API y por rol en SQL.
create function public.wallet_manage(p_actor uuid, p_op text, p_rid text, p_id uuid, p_hash text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  k uuid;
  j uuid;
  cid uuid;
begin
  if not exists(select 1 from public.admin_users where user_id=p_actor) then
    raise exception 'forbidden';
  end if;
  if p_op='authorize' and length(p_hash)=64 then
    select i.official_player_key, r.id into strict k,j
      from public.riviera_official_player_identity i
      join public.riviera_jugadores r on r.id=i.canonical_riviera_jugador_id
      where i.riviera_id=p_rid and r.estado='activo' and r.id=p_id
      for update of i;
    insert into public.wallet_credentials(official_player_key,verified_profile,riviera_id,code_hash,code_until)
    values (k,j,p_rid,p_hash,now()+interval '10 minutes')
    on conflict (official_player_key) where revoked_at is null do update
      set code_hash=excluded.code_hash, code_until=excluded.code_until,
          session_hash=null, session_until=null
      where wallet_credentials.verified_profile=j and wallet_credentials.riviera_id=p_rid
    returning id into strict cid;
    -- Recuperar el acceso cierra la sesión anterior y cancela sus respuestas pendientes.
    update public.wallet_passes set changed_at=clock_timestamp(), next_sync=now()
      where credential=cid and lease is not null;
  elsif p_op='verify' then
    select id into strict cid from public.wallet_credentials where id=p_id and revoked_at is null and activated_at is not null;
  elsif p_op in ('revoke','sync') then
    select id into strict cid from public.wallet_credentials where id=p_id for update;
    if p_op='revoke' then
      update public.wallet_credentials set revoked_at=coalesce(revoked_at,now()),
        session_hash=null,code_hash=null,session_until=null,code_until=null where id=cid;
    end if;
    -- Conservar el arrendamiento en curso. Su resultado no puede cerrar una orden posterior.
    update public.wallet_passes set next_sync=now(), attempts=0, fingerprint=null,
      changed_at=clock_timestamp() where credential=cid;
  else
    raise exception 'invalid_operation';
  end if;
  insert into public.wallet_audit(credential,actor,operation) values(cid,p_actor,p_op);
  return cid;
end $$;

create function public.wallet_activate(p_rid text, p_code text, p_session text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare cid uuid;
begin
  if length(p_session) is distinct from 64 then return null; end if;
  update public.wallet_credentials c set code_hash=null, code_until=null,
    session_hash=p_session, session_until=now()+interval '8 hours', activated_at=coalesce(activated_at,now())
  from public.riviera_official_player_identity i join public.riviera_jugadores j
    on j.id=i.canonical_riviera_jugador_id
  where c.official_player_key=i.official_player_key and c.verified_profile=j.id and j.estado='activo'
    and c.riviera_id=i.riviera_id and c.riviera_id=p_rid and c.revoked_at is null
    and c.code_hash=p_code and c.code_until>now()
  returning c.id into cid;
  if cid is not null then
    insert into public.wallet_audit(credential,operation) values(cid,'activate');
  end if;
  return cid;
end $$;

create function public.wallet_logout(p_session text)
returns void language sql security definer set search_path = pg_catalog, public as $$
  update public.wallet_credentials set session_hash=null,session_until=null where session_hash=p_session
$$;
create index wallet_session_lookup on public.wallet_credentials(session_hash) where session_hash is not null;
create index wallet_pass_lease on public.wallet_passes(lease) where lease is not null;

-- Una misma lectura para web, validación y actualizaciones de proveedores.
create function public.wallet_profile(p_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('rid',i.riviera_id,'name',j.nombre,'category',j.categoria,
    'gender',j.genero,'rank',case when j.genero in ('M','F') and j.visible_publico and j.suma_ranking
      then public.riviera_ranking_posicion_sitio_oficial_global(j.id,j.categoria,j.genero) end)
  from public.wallet_credentials c join public.riviera_official_player_identity i
    on i.official_player_key=c.official_player_key and i.riviera_id=c.riviera_id
  join public.riviera_jugadores j on j.id=i.canonical_riviera_jugador_id and j.id=c.verified_profile
  where c.id=p_id and c.revoked_at is null and c.activated_at is not null and j.estado='activo'
$$;

-- p_id nulo reclama el próximo trabajo de la cola. En emisión se exige sesión vigente.
create function public.wallet_claim(p_id uuid, p_provider text, p_session text)
returns public.wallet_passes language plpgsql security definer set search_path = pg_catalog, public as $$
declare job public.wallet_passes;
begin
  if p_id is not null then
    if not exists(select 1 from public.wallet_credentials where id=p_id and session_hash=p_session
      and session_until>now() and revoked_at is null and activated_at is not null for update)
      then raise exception 'forbidden'; end if;
    insert into public.wallet_passes(credential,provider) values(p_id,p_provider) on conflict do nothing;
  end if;
  select * into job from public.wallet_passes where
    (lease_until is null or lease_until<now()) and
    ((p_id is null and next_sync<=now()) or (credential=p_id and provider=p_provider))
    order by next_sync limit 1 for update skip locked;
  if not found then return null; end if;
  update public.wallet_passes set lease=gen_random_uuid(),lease_until=now()+interval '2 minutes',
    next_sync=now()
    where credential=job.credential and provider=job.provider returning * into job;
  return job;
end $$;

create function public.wallet_finish(p_lease uuid, p_version timestamptz, p_hash text, p_error text,
  p_issue boolean, p_installed boolean, p_terminal boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  job public.wallet_passes;
  fresh boolean;
begin
  select * into job from public.wallet_passes where lease=p_lease and lease_until>now() for update;
  if not found then return false; end if;
  fresh := job.changed_at=p_version;
  update public.wallet_passes set lease=null,lease_until=null,
    last_error=case when fresh then p_error end,
    attempts=case when fresh and p_error is not null then attempts+1 else 0 end,
    next_sync=case when not fresh then now()
      when p_error is not null and attempts>=5 then null
      when p_error is not null then now()+interval '1 minute'*power(2,attempts)
      when p_terminal then null else now()+interval '30 minutes' end,
    issued_at=case when fresh and p_issue and p_error is null then coalesce(issued_at,now()) else issued_at end,
    synced_at=case when fresh and p_error is null then now() else synced_at end,
    installed=coalesce(p_installed,installed),
    changed_at=case when fresh and p_error is null and fingerprint is distinct from p_hash
      then clock_timestamp() else changed_at end,
    fingerprint=case when fresh and p_error is null then p_hash else fingerprint end
    where lease=p_lease;
  -- El sondeo sin cambios conserva synced_at sin multiplicar la bitácora.
  if p_issue or not fresh or p_error is not null or job.last_error is not null
    or job.fingerprint is distinct from p_hash or job.installed is distinct from p_installed then
    insert into public.wallet_audit(credential,provider,operation,error_code)
      values(job.credential,job.provider,case when not fresh then 'superseded'
        when p_issue then 'issue' else 'sync' end,p_error);
  end if;
  return fresh;
end $$;

revoke all on function public.wallet_manage(uuid,text,text,uuid,text), public.wallet_activate(text,text,text),
  public.wallet_logout(text), public.wallet_profile(uuid), public.wallet_claim(uuid,text,text), public.wallet_finish(uuid,timestamptz,text,text,boolean,boolean,boolean)
  from public, anon, authenticated;
grant execute on function public.wallet_manage(uuid,text,text,uuid,text), public.wallet_activate(text,text,text),
  public.wallet_logout(text), public.wallet_profile(uuid), public.wallet_claim(uuid,text,text), public.wallet_finish(uuid,timestamptz,text,text,boolean,boolean,boolean)
  to service_role;
commit;
