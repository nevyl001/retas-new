-- 0156 Riviera Cam — sesión directa por identidad (sin OTP).
-- challenge_id pasa a ser opcional; nueva RPC de login.
-- Solo local / preview aislada / prod con autorización explícita.

ALTER TABLE public.rivieracam_sessions
  ALTER COLUMN challenge_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.rivieracam_create_login_session(
  p_jugador_id uuid,
  p_token_hmac text,
  p_display_name text,
  p_expires_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.rivieracam_sessions%ROWTYPE;
  v_name text;
BEGIN
  IF p_jugador_id IS NULL
     OR p_token_hmac IS NULL OR length(btrim(p_token_hmac)) = 0
     OR p_expires_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_args');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.riviera_jugadores j WHERE j.id = p_jugador_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'jugador_missing');
  END IF;

  v_name := COALESCE(NULLIF(btrim(p_display_name), ''), 'Jugador');

  INSERT INTO public.rivieracam_sessions (
    token_hmac, jugador_id, challenge_id, display_name, expires_at
  )
  VALUES (
    p_token_hmac,
    p_jugador_id,
    NULL,
    v_name,
    p_expires_at
  )
  RETURNING * INTO v_session;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_session.id,
    'jugador_id', v_session.jugador_id,
    'display_name', v_session.display_name,
    'expires_at', v_session.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_create_login_session(
  uuid, text, text, timestamptz
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rivieracam_create_login_session(
  uuid, text, text, timestamptz
) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_create_login_session(
  uuid, text, text, timestamptz
) TO service_role;

COMMENT ON FUNCTION public.rivieracam_create_login_session(uuid, text, text, timestamptz) IS
  'Crea sesión Riviera Cam tras match de Riviera ID + correo (sin OTP).';
