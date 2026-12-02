-- 0153 Riviera Cam — acceso verificado de jugadores (etapa 1).
-- Tablas con RLS sin policies (deny-all anon/authenticated).
-- Rate limit: ventana móvil 15 min exclusiva (no modifica check_rate_limit).
-- Aplicar SOLO en Supabase local / preview aislada — no en producción sin autorización.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.rivieracam_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id text NOT NULL UNIQUE,
  jugador_id uuid NOT NULL REFERENCES public.riviera_jugadores(id) ON DELETE CASCADE,
  riviera_id text NOT NULL,
  code_hmac text NOT NULL,
  verify_attempts integer NOT NULL DEFAULT 0
    CHECK (verify_attempts >= 0 AND verify_attempts <= 5),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  blocked_at timestamptz,
  invalidated_at timestamptz,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_challenges_riviera_id_fmt CHECK (
    riviera_id ~ '^RIV-[0-9]{8}$'
  )
);

CREATE INDEX IF NOT EXISTS rivieracam_challenges_jugador_created
  ON public.rivieracam_challenges (jugador_id, created_at DESC);

CREATE INDEX IF NOT EXISTS rivieracam_challenges_riviera_active
  ON public.rivieracam_challenges (riviera_id, created_at DESC)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;

ALTER TABLE public.rivieracam_challenges ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.rivieracam_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hmac text NOT NULL UNIQUE,
  jugador_id uuid NOT NULL REFERENCES public.riviera_jugadores(id) ON DELETE CASCADE,
  challenge_id uuid NOT NULL REFERENCES public.rivieracam_challenges(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS rivieracam_sessions_challenge_unique
  ON public.rivieracam_sessions (challenge_id);

CREATE INDEX IF NOT EXISTS rivieracam_sessions_jugador
  ON public.rivieracam_sessions (jugador_id, created_at DESC);

ALTER TABLE public.rivieracam_sessions ENABLE ROW LEVEL SECURITY;

-- Eventos de ventana móvil (IP / Riviera ID hasheados). No guarda IP ni ID en claro.
CREATE TABLE IF NOT EXISTS public.rivieracam_rate_events (
  id bigserial PRIMARY KEY,
  bucket_hmac text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS rivieracam_rate_events_bucket_created
  ON public.rivieracam_rate_events (bucket_hmac, created_at DESC);

ALTER TABLE public.rivieracam_rate_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.rivieracam_check_sliding_rate_limit(
  p_ip_bucket_hmac text,
  p_id_bucket_hmac text,
  p_ip_max integer,
  p_id_max integer,
  p_window_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_cutoff timestamptz;
  v_ip_count integer;
  v_id_count integer;
  v_lock_a text;
  v_lock_b text;
BEGIN
  IF p_ip_bucket_hmac IS NULL OR length(btrim(p_ip_bucket_hmac)) = 0
     OR p_id_bucket_hmac IS NULL OR length(btrim(p_id_bucket_hmac)) = 0 THEN
    RETURN jsonb_build_object('allowed', false);
  END IF;
  IF p_ip_max IS NULL OR p_ip_max <= 0 OR p_id_max IS NULL OR p_id_max <= 0 THEN
    RETURN jsonb_build_object('allowed', false);
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds <= 0 THEN
    RETURN jsonb_build_object('allowed', false);
  END IF;

  v_cutoff := v_now - make_interval(secs => p_window_seconds);

  -- Orden estable de locks para evitar interbloqueos.
  IF p_ip_bucket_hmac <= p_id_bucket_hmac THEN
    v_lock_a := p_ip_bucket_hmac;
    v_lock_b := p_id_bucket_hmac;
  ELSE
    v_lock_a := p_id_bucket_hmac;
    v_lock_b := p_ip_bucket_hmac;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_lock_a, 0));
  IF v_lock_b <> v_lock_a THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_lock_b, 0));
  END IF;

  -- Limpieza oportunista de eventos fuera de ventana.
  DELETE FROM public.rivieracam_rate_events
  WHERE created_at < v_cutoff
    AND id IN (
      SELECT id FROM public.rivieracam_rate_events
      WHERE created_at < v_cutoff
      ORDER BY id
      LIMIT 1000
    );

  SELECT count(*)::integer INTO v_ip_count
  FROM public.rivieracam_rate_events
  WHERE bucket_hmac = p_ip_bucket_hmac
    AND created_at >= v_cutoff;

  SELECT count(*)::integer INTO v_id_count
  FROM public.rivieracam_rate_events
  WHERE bucket_hmac = p_id_bucket_hmac
    AND created_at >= v_cutoff;

  IF v_ip_count >= p_ip_max OR v_id_count >= p_id_max THEN
    -- No registrar el intento bloqueado (no extender el bloqueo).
    RETURN jsonb_build_object('allowed', false);
  END IF;

  INSERT INTO public.rivieracam_rate_events (bucket_hmac, created_at)
  VALUES
    (p_ip_bucket_hmac, v_now),
    (p_id_bucket_hmac, v_now);

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer)
  TO service_role;

-- Consumo / fallo atómico de un desafío (HMAC ya calculado en servidor).
CREATE OR REPLACE FUNCTION public.rivieracam_attempt_challenge(
  p_public_id text,
  p_code_hmac text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.rivieracam_challenges%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_public_id IS NULL OR p_code_hmac IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  SELECT * INTO v_row
  FROM public.rivieracam_challenges
  WHERE public_id = p_public_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF v_row.invalidated_at IS NOT NULL
     OR v_row.consumed_at IS NOT NULL
     OR v_row.blocked_at IS NOT NULL
     OR v_row.expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF v_row.verify_attempts >= 5 THEN
    UPDATE public.rivieracam_challenges
    SET blocked_at = COALESCE(blocked_at, v_now)
    WHERE id = v_row.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF v_row.code_hmac = p_code_hmac THEN
    UPDATE public.rivieracam_challenges
    SET
      verify_attempts = verify_attempts + 1,
      consumed_at = v_now
    WHERE id = v_row.id
      AND consumed_at IS NULL
      AND blocked_at IS NULL
      AND invalidated_at IS NULL
      AND expires_at > v_now
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'challenge_id', v_row.id,
      'jugador_id', v_row.jugador_id,
      'riviera_id', v_row.riviera_id
    );
  END IF;

  UPDATE public.rivieracam_challenges
  SET
    verify_attempts = verify_attempts + 1,
    blocked_at = CASE
      WHEN verify_attempts + 1 >= 5 THEN v_now
      ELSE blocked_at
    END
  WHERE id = v_row.id;

  RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_attempt_challenge(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_attempt_challenge(text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.rivieracam_create_session(
  p_challenge_id uuid,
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
  v_challenge public.rivieracam_challenges%ROWTYPE;
  v_session public.rivieracam_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_challenge
  FROM public.rivieracam_challenges
  WHERE id = p_challenge_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_challenge.consumed_at IS NULL
     OR v_challenge.invalidated_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  INSERT INTO public.rivieracam_sessions (
    token_hmac, jugador_id, challenge_id, display_name, expires_at
  )
  VALUES (
    p_token_hmac,
    v_challenge.jugador_id,
    v_challenge.id,
    COALESCE(NULLIF(btrim(p_display_name), ''), 'Jugador'),
    p_expires_at
  )
  ON CONFLICT (challenge_id) DO NOTHING
  RETURNING * INTO v_session;

  IF NOT FOUND THEN
    -- Ya existía sesión para este desafío (carrera concurrente).
    SELECT * INTO v_session
    FROM public.rivieracam_sessions
    WHERE challenge_id = p_challenge_id;

    IF v_session.token_hmac = p_token_hmac
       AND v_session.revoked_at IS NULL
       AND v_session.expires_at > clock_timestamp() THEN
      RETURN jsonb_build_object(
        'ok', true,
        'session_id', v_session.id,
        'jugador_id', v_session.jugador_id,
        'display_name', v_session.display_name,
        'expires_at', v_session.expires_at,
        'reused', true
      );
    END IF;

    RETURN jsonb_build_object('ok', false, 'reason', 'already_used');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_session.id,
    'jugador_id', v_session.jugador_id,
    'display_name', v_session.display_name,
    'expires_at', v_session.expires_at,
    'reused', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_create_session(uuid, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_create_session(uuid, text, text, timestamptz)
  TO service_role;

COMMENT ON TABLE public.rivieracam_challenges IS
  'Desafíos OTP Riviera Cam. Solo hash HMAC del código; sin acceso browser.';
COMMENT ON TABLE public.rivieracam_sessions IS
  'Sesiones Riviera Cam. Solo hash del token; sin acceso browser.';
COMMENT ON TABLE public.rivieracam_rate_events IS
  'Eventos de rate limit ventana móvil 15m. Claves HMAC; sin IP/ID en claro.';
COMMENT ON FUNCTION public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer) IS
  'COMPROMISO: quien conozca un Riviera ID puede agotar el cupo de ese ID y bloquear temporalmente al jugador (15 min).';
