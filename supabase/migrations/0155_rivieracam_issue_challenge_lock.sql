-- 0155: emisión atómica de desafío Riviera Cam (advisory lock por Riviera ID).
-- Evita dos desafíos activos ante doble envío concurrente.
-- Solo local / preview aislada. No aplica en producción sin autorización.

CREATE OR REPLACE FUNCTION public.rivieracam_issue_challenge(
  p_public_id text,
  p_jugador_id uuid,
  p_riviera_id text,
  p_code_hmac text,
  p_expires_at timestamptz,
  p_last_sent_at timestamptz DEFAULT NULL,
  p_resend_gap_seconds integer DEFAULT 60,
  p_now timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := COALESCE(p_now, clock_timestamp());
  v_sent timestamptz := COALESCE(p_last_sent_at, v_now);
  v_gap integer := COALESCE(p_resend_gap_seconds, 60);
  v_recent_sent timestamptz;
  v_id uuid;
BEGIN
  IF p_public_id IS NULL OR length(btrim(p_public_id)) = 0
     OR p_jugador_id IS NULL
     OR p_riviera_id IS NULL OR p_riviera_id !~ '^RIV-[0-9]{8}$'
     OR p_code_hmac IS NULL OR length(btrim(p_code_hmac)) = 0
     OR p_expires_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_args');
  END IF;

  -- Serializa emisiones del mismo Riviera ID (incluye IPs distintas).
  PERFORM pg_advisory_xact_lock(hashtextextended('rivieracam_issue:' || p_riviera_id, 0));

  SELECT c.last_sent_at
    INTO v_recent_sent
  FROM public.rivieracam_challenges c
  WHERE c.riviera_id = p_riviera_id
    AND c.invalidated_at IS NULL
    AND c.consumed_at IS NULL
  ORDER BY c.created_at DESC
  LIMIT 1;

  IF v_recent_sent IS NOT NULL
     AND v_gap > 0
     AND EXTRACT(EPOCH FROM (v_now - v_recent_sent)) < v_gap THEN
    RETURN jsonb_build_object('ok', false, 'error', 'resend_gap');
  END IF;

  UPDATE public.rivieracam_challenges
  SET invalidated_at = v_now
  WHERE riviera_id = p_riviera_id
    AND invalidated_at IS NULL
    AND consumed_at IS NULL;

  INSERT INTO public.rivieracam_challenges (
    public_id,
    jugador_id,
    riviera_id,
    code_hmac,
    expires_at,
    last_sent_at
  ) VALUES (
    p_public_id,
    p_jugador_id,
    p_riviera_id,
    p_code_hmac,
    p_expires_at,
    v_sent
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'public_id', p_public_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_issue_challenge(
  text, uuid, text, text, timestamptz, timestamptz, integer, timestamptz
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rivieracam_issue_challenge(
  text, uuid, text, text, timestamptz, timestamptz, integer, timestamptz
) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_issue_challenge(
  text, uuid, text, text, timestamptz, timestamptz, integer, timestamptz
) TO service_role;
