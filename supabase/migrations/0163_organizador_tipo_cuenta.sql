-- 0163: clasificación administrativa de cuentas organizadoras.
-- Valores: club | circuito | comunidad | usuario_individual | NULL (sin clasificar).
-- No se deduce por nombre, correo, actividad ni upgrade: solo asignación explícita.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS organizador_tipo text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_organizador_tipo_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_organizador_tipo_check
      CHECK (
        organizador_tipo IS NULL
        OR organizador_tipo IN (
          'club',
          'circuito',
          'comunidad',
          'usuario_individual'
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN public.users.organizador_tipo IS
  'Clasificación administrativa del directorio maestro. NULL = sin clasificar.';

CREATE OR REPLACE FUNCTION public.users_guard_organizador_tipo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.organizador_tipo IS NOT DISTINCT FROM OLD.organizador_tipo THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.organizador_tipo IS NULL THEN
    RETURN NEW;
  END IF;

  IF COALESCE(public.is_master_admin(), false) THEN
    RETURN NEW;
  END IF;

  v_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('role', true), '')
  );

  IF v_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'organizador_tipo_solo_admin'
    USING ERRCODE = '42501',
          MESSAGE = 'Solo un administrador maestro puede cambiar el tipo de cuenta.';
END;
$$;

DROP TRIGGER IF EXISTS trg_users_guard_organizador_tipo ON public.users;
CREATE TRIGGER trg_users_guard_organizador_tipo
  BEFORE INSERT OR UPDATE OF organizador_tipo ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.users_guard_organizador_tipo();

CREATE OR REPLACE FUNCTION public.admin_set_organizador_tipo(
  p_user_id uuid,
  p_tipo text,
  p_expected_updated_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.users%ROWTYPE;
  v_tipo text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_user');
  END IF;

  IF p_tipo IS NULL OR btrim(p_tipo) = '' OR lower(btrim(p_tipo)) IN ('sin_clasificar', 'none', 'null') THEN
    v_tipo := NULL;
  ELSE
    v_tipo := lower(btrim(p_tipo));
    IF v_tipo NOT IN ('club', 'circuito', 'comunidad', 'usuario_individual') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_tipo');
    END IF;
  END IF;

  SELECT * INTO v_row
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF p_expected_updated_at IS NOT NULL
     AND v_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'conflict',
      'organizador_tipo', v_row.organizador_tipo,
      'updated_at', v_row.updated_at
    );
  END IF;

  IF v_row.organizador_tipo IS NOT DISTINCT FROM v_tipo THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'unchanged',
      'user_id', v_row.id,
      'organizador_tipo', v_row.organizador_tipo,
      'updated_at', v_row.updated_at
    );
  END IF;

  UPDATE public.users
  SET organizador_tipo = v_tipo,
      updated_at = now()
  WHERE id = p_user_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'updated',
    'user_id', v_row.id,
    'organizador_tipo', v_row.organizador_tipo,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_organizador_tipo(uuid, text, timestamptz)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_organizador_tipo(uuid, text, timestamptz)
  TO authenticated;

COMMENT ON FUNCTION public.admin_set_organizador_tipo(uuid, text, timestamptz) IS
  'Asigna el tipo de cuenta organizadora. Solo is_master_admin(). Concurrencia vía p_expected_updated_at.';
