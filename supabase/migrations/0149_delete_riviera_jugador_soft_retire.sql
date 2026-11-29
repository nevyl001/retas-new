-- 0149_delete_riviera_jugador_soft_retire.sql
-- Baja segura, transaccional e idempotente de un jugador del club:
-- - Conserva el ID individual en riviera_jugadores para preservar FKs deportivas
--   (tournament_open_registration_entries, jugador_participaciones, rating_historial,
--   riviera_official_points_ledger, partidos, cuadros y podios).
-- - Retira al jugador de la operación activa del club (estado = 'archivado',
--   visible_publico = false) sin borrar cuentas de acceso, identidad global ni
--   vínculos independientes de otros clubes.
-- - Rechaza bajas desde cuentas sin permiso o sobre jugadores cedidos (que deben
--   usar leave_organizer_membership / «Quitar de este club»).
-- - Impide a nivel servidor nuevas inscripciones en convocatorias abiertas para
--   jugadores dados de baja, incluso desde pestañas abiertas previamente.

CREATE OR REPLACE FUNCTION public.delete_riviera_jugador(
  p_organizador_id uuid,
  p_jugador_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
BEGIN
  IF p_organizador_id IS NULL OR p_jugador_id IS NULL THEN
    RAISE EXCEPTION 'Parámetros incompletos' USING ERRCODE = '22023';
  END IF;

  IF NOT public.is_master_admin() AND auth.uid() IS DISTINCT FROM p_organizador_id THEN
    RAISE EXCEPTION 'Sin permiso para eliminar este jugador' USING ERRCODE = '42501';
  END IF;

  -- Bloqueo de fila para garantizar atomicidad e idempotencia ante doble clic o concurrencia.
  SELECT rj.id, rj.organizador_id, rj.nombre, rj.estado
  INTO v_row
  FROM public.riviera_jugadores rj
  WHERE rj.id = p_jugador_id
    AND rj.organizador_id = p_organizador_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jugador no encontrado o sin permiso para eliminarlo' USING ERRCODE = '42501';
  END IF;

  -- Propiedad verificada por relaciones reales de base de datos:
  -- si existe un acceso activo donde esta fila es clon local cedido, no se elimina aquí.
  IF EXISTS (
    SELECT 1
    FROM public.organizer_player_access opa
    WHERE opa.local_jugador_id = p_jugador_id
      AND opa.is_active = true
  ) THEN
    RAISE EXCEPTION
      'Este jugador pertenece a otro club. Usa «Quitar de este club» para retirar únicamente su vínculo local.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Idempotente: si ya fue dado de baja previamente, responder sin error ni efectos duplicados.
  IF v_row.estado = 'archivado' THEN
    RETURN jsonb_build_object(
      'status', 'deleted',
      'mode', 'already_archived',
      'jugador_id', p_jugador_id,
      'organizador_id', p_organizador_id
    );
  END IF;

  -- Baja lógica: conserva el ID histórico y todas las referencias deportivas,
  -- retira del directorio activo y de la publicación oficial (el trigger
  -- trg_riviera_jugadores_publicacion_unica limpia riviera_official_publication).
  UPDATE public.riviera_jugadores
  SET estado = 'archivado',
      visible_publico = false,
      updated_at = now()
  WHERE id = p_jugador_id
    AND organizador_id = p_organizador_id;

  RETURN jsonb_build_object(
    'status', 'deleted',
    'mode', 'archived',
    'jugador_id', p_jugador_id,
    'organizador_id', p_organizador_id
  );
END;
$$;

COMMENT ON FUNCTION public.delete_riviera_jugador(uuid, uuid) IS
  'Da de baja lógica (estado = archivado, visible_publico = false) a un jugador propio del club preservando su ID y todo el historial deportivo de compañeros y rivales.';

REVOKE ALL ON FUNCTION public.delete_riviera_jugador(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_riviera_jugador(uuid, uuid) TO authenticated;

-- Impedir a nivel servidor que una pestaña desactualizada inscriba a un jugador dado de baja
-- en nuevas convocatorias abiertas.
CREATE OR REPLACE FUNCTION public.guard_open_registration_not_archived()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.riviera_jugador_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.riviera_jugadores rj
    WHERE rj.id = NEW.riviera_jugador_id
      AND rj.estado = 'archivado'
  ) THEN
    RAISE EXCEPTION 'Este jugador fue dado de baja y no puede inscribirse en nuevas convocatorias.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_open_registration_not_archived() FROM PUBLIC;

DO $$
BEGIN
  IF to_regclass('public.tournament_open_registration_entries') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_open_reg_block_archived_jugador
      ON public.tournament_open_registration_entries;
    CREATE TRIGGER trg_open_reg_block_archived_jugador
      BEFORE INSERT
      ON public.tournament_open_registration_entries
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_open_registration_not_archived();
  END IF;
END;
$$;
