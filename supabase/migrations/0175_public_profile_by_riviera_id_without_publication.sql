-- Consultar el perfil con un Riviera ID no exige publicación en el ranking.
-- visible_publico / suma_ranking siguen controlando listados públicos;
-- la identidad activa basta para abrir /ranking/jugador/{Riviera ID}.

CREATE OR REPLACE FUNCTION public.get_public_jugador_id_for_riviera_id(p_riviera_id text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT rj.id
  FROM public.riviera_official_player_identity i
  JOIN public.riviera_jugadores rj
    ON rj.id = i.canonical_riviera_jugador_id
  WHERE upper(trim(i.riviera_id)) = upper(trim(p_riviera_id))
    AND rj.estado = 'activo'
  LIMIT 1;
$$;

COMMENT ON FUNCTION public.get_public_jugador_id_for_riviera_id(text) IS
  'Resuelve el jugador activo de un Riviera ID para abrir el perfil. No exige visible_publico ni suma_ranking.';

GRANT EXECUTE ON FUNCTION public.get_public_jugador_id_for_riviera_id(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
