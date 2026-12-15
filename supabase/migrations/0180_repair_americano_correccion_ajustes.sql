-- 0180_repair_americano_correccion_ajustes.sql
-- 1) Bloquea DELETE físico de tournaments con carrera americana (además de reta).
-- 2) Elimina ajustes falsos "Corrección Americano Dinámico…" generados por el
--    re-sync que doble-contaba deltas (idempotente).
-- 3) Recalcula jugador_stats / totales oficiales de afectados.
-- Soft-archive (archived_at) ya es el camino de limpieza admin; no se toca.

-- ---------------------------------------------------------------------------
-- 1. Hard-delete guard: tournaments con participaciones reta O americano
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._block_hard_delete_event_with_career()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF TG_TABLE_NAME = 'duelos_2v2' THEN
    SELECT count(*)::int INTO v_count
    FROM public.jugador_participaciones jp
    WHERE jp.tipo_evento::text = 'duelo_2v2'
      AND jp.evento_id::text = OLD.id::text;
  ELSIF TG_TABLE_NAME = 'tournaments' THEN
    SELECT count(*)::int INTO v_count
    FROM public.jugador_participaciones jp
    WHERE jp.tipo_evento::text IN ('reta', 'americano')
      AND jp.evento_id::text = OLD.id::text;
  ELSE
    RETURN OLD;
  END IF;

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'No se puede eliminar definitivamente: hay % participación(es) de carrera. Archiva el evento (archived_at) en su lugar.',
      v_count;
  END IF;

  RETURN OLD;
END;
$$;

COMMENT ON FUNCTION public._block_hard_delete_event_with_career() IS
  'Impide DELETE físico de duelos/tournaments con carrera; usar soft-archive (archived_at).';

-- ---------------------------------------------------------------------------
-- 2. Backup de ajustes falsos (idempotente)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public._backup_0180_americano_correccion_ajustes (
  id uuid PRIMARY KEY,
  jugador_id uuid,
  tipo_evento text,
  evento_id uuid,
  evento_nombre text,
  puntos_obtenidos integer,
  fecha date,
  metadata jsonb,
  created_at timestamptz,
  backed_up_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public._backup_0180_americano_correccion_ajustes (
  id, jugador_id, tipo_evento, evento_id, evento_nombre,
  puntos_obtenidos, fecha, metadata, created_at
)
SELECT
  jp.id,
  jp.jugador_id,
  jp.tipo_evento::text,
  jp.evento_id,
  jp.evento_nombre,
  jp.puntos_obtenidos,
  jp.fecha,
  jp.metadata,
  jp.created_at
FROM public.jugador_participaciones jp
WHERE jp.metadata->>'subtipo' = 'ajuste_manual'
  AND (
    coalesce(jp.metadata->>'motivo', '') ILIKE 'Corrección Americano Dinámico%'
    OR jp.evento_nombre ILIKE '%Corrección Americano Dinámico%'
  )
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Revertir ledger + borrar filas (sin exigir auth.uid del organizador)
-- ---------------------------------------------------------------------------
DO $repair$
DECLARE
  r record;
  v_ledger record;
BEGIN
  -- Reverso manual del ledger (equivalente a reverse_riviera_official_ledger
  -- sin el guard de auth.uid, válido solo en migración SECURITY DEFINER).
  FOR r IN
    SELECT id FROM public._backup_0180_americano_correccion_ajustes
  LOOP
    SELECT
      l.id,
      l.official_player_key
    INTO v_ledger
    FROM public.riviera_official_points_ledger l
    WHERE l.participacion_id = r.id;

    IF FOUND THEN
      DELETE FROM public.riviera_official_points_ledger WHERE id = v_ledger.id;
      IF to_regprocedure('public._recalc_official_player_totals(uuid)') IS NOT NULL THEN
        PERFORM public._recalc_official_player_totals(v_ledger.official_player_key);
      END IF;
    END IF;
  END LOOP;

  -- Evitar que el trigger de reverse falle por auth.uid nulo en SQL editor.
  ALTER TABLE public.jugador_participaciones
    DISABLE TRIGGER reverse_official_ledger_before_participacion_delete;

  DELETE FROM public.jugador_participaciones jp
  WHERE jp.id IN (
    SELECT b.id FROM public._backup_0180_americano_correccion_ajustes b
  )
  AND jp.metadata->>'subtipo' = 'ajuste_manual'
  AND (
    coalesce(jp.metadata->>'motivo', '') ILIKE 'Corrección Americano Dinámico%'
    OR jp.evento_nombre ILIKE '%Corrección Americano Dinámico%'
  );

  ALTER TABLE public.jugador_participaciones
    ENABLE TRIGGER reverse_official_ledger_before_participacion_delete;
END;
$repair$;

-- Refresco explícito de stats.
DO $refresh$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT jugador_id
    FROM public._backup_0180_americano_correccion_ajustes
  LOOP
    IF to_regprocedure('public.refresh_jugador_stats(uuid)') IS NOT NULL THEN
      PERFORM public.refresh_jugador_stats(r.jugador_id);
    END IF;
  END LOOP;
END;
$refresh$;
