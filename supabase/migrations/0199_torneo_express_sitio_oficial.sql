-- Sitio oficial · selección explícita de Torneos Express por la cuenta madre.
-- Aditiva e idempotente: no altera es_publico ni la visibilidad interna de Retas New.
-- Toda ficha (existente o futura) inicia sin publicar en el sitio oficial.

alter table public.torneo_express
  add column if not exists publicar_sitio_oficial boolean not null default false;

comment on column public.torneo_express.publicar_sitio_oficial is
  'Publicación en el sitio oficial (rivieraopen.com). Solo la cuenta madre la cambia; independiente de es_publico.';

create or replace function public.admin_set_torneo_express_sitio_oficial(
  p_torneo_id uuid,
  p_publicar boolean
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_publicar boolean;
begin
  if not public.is_master_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_torneo_id is null or p_publicar is null then
    raise exception 'invalid' using errcode = '22023';
  end if;
  update public.torneo_express
     set publicar_sitio_oficial = p_publicar
   where id = p_torneo_id
  returning publicar_sitio_oficial into v_publicar;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_publicar;
end;
$$;

revoke all on function public.admin_set_torneo_express_sitio_oficial(uuid, boolean) from public, anon;
grant execute on function public.admin_set_torneo_express_sitio_oficial(uuid, boolean) to authenticated;
