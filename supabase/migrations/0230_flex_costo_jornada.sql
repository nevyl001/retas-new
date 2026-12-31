-- MXN por jugador. NULL hereda liga_flex_config.participacion_jornada_mxn.
-- 0 indica Gratis incluso si la liga tiene un precio positivo.
BEGIN;

ALTER TABLE public.liga_jornada_flex
  ADD COLUMN IF NOT EXISTS costo_mxn numeric(10,2)
  CHECK (costo_mxn >= 0 AND costo_mxn <= 99999999.99);

COMMENT ON COLUMN public.liga_jornada_flex.costo_mxn IS
  'MXN por jugador. NULL hereda participacion_jornada_mxn de la liga, 0 es gratis. Sin cobro integrado.';

-- Conservar la firma anterior para clientes antiguos y cambios de horario desde WhatsApp.
-- La configuración y el importe se guardan en la misma transacción.
CREATE OR REPLACE FUNCTION public.flex_programar_jornada_con_costo(
  p_jornada_id uuid, p_fecha date, p_inicio time, p_fin time,
  p_canchas integer, p_rondas integer, p_duracion integer, p_descanso integer,
  p_costo_mxn numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_resultado jsonb;
BEGIN
  IF p_costo_mxn IS NOT NULL AND
     (p_costo_mxn < 0 OR p_costo_mxn > 99999999.99 OR p_costo_mxn <> round(p_costo_mxn, 2)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Escribe un importe de cero o más en MXN con hasta dos decimales.');
  END IF;

  PERFORM 1
    FROM public.liga_jornadas j
    JOIN public.liga_jornada_flex f ON f.jornada_id = j.id AND f.liga_id = j.liga_id
    WHERE j.id = p_jornada_id AND auth.uid() IS NOT NULL AND public.flex_league_can_write(j.liga_id)
    FOR UPDATE OF j, f;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes permiso para configurar esta jornada.');
  END IF;

  v_resultado := public.flex_programar_jornada(
    p_jornada_id, p_fecha, p_inicio, p_fin, p_canchas, p_rondas, p_duracion, p_descanso
  );
  IF (v_resultado->>'ok')::boolean IS NOT TRUE THEN
    RETURN v_resultado;
  END IF;

  UPDATE public.liga_jornada_flex SET costo_mxn = p_costo_mxn
  WHERE jornada_id = p_jornada_id AND costo_mxn IS DISTINCT FROM p_costo_mxn;
  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.flex_programar_jornada_con_costo(uuid,date,time,time,integer,integer,integer,integer,numeric)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.flex_programar_jornada_con_costo(uuid,date,time,time,integer,integer,integer,integer,numeric)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
