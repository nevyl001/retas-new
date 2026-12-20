-- Solo el emisor puede leer el origen. wallet_profile valida identidad,
-- activación, estado y revocación antes de añadir los datos del pase.
create function public.wallet_pass_profile(p_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select public.wallet_profile(p_id) || jsonb_build_object(
    'level', j.nivel,
    'photo', case when j.visible_publico and exists (
      select 1 from public.riviera_jugadores src
      where src.id = (avatar.parts)[2]::uuid
        and src.estado = 'activo' and src.visible_publico and src.foto_url = j.foto_url
        and (src.id = j.id or exists (
          select 1 from public.riviera_official_player_profile_link link
          where link.riviera_jugador_id = src.id and link.official_player_key = c.official_player_key
        ))
        and (src.organizador_id = (avatar.parts)[1]::uuid or exists (
          select 1 from public.coach_student_account_links account
          where account.jugador_id = src.id and account.is_active
            and account.auth_user_id = (avatar.parts)[1]::uuid
        ))
    ) then j.foto_url end
  )
  from public.wallet_credentials c
  join public.riviera_jugadores j on j.id = c.verified_profile
  cross join lateral regexp_match(j.foto_url,
    '/jugadores-avatars/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})[.]jpg'
  ) as avatar(parts)
  where c.id = p_id
$$;
revoke all on function public.wallet_pass_profile(uuid) from public, anon, authenticated;
grant execute on function public.wallet_pass_profile(uuid) to service_role;
