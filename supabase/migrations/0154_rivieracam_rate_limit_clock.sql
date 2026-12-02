-- 0154: reloj opcional (p_now) para pruebas de ventana móvil Riviera Cam.
-- Solo local / preview aislada. No modifica check_rate_limit.

DROP FUNCTION IF EXISTS public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer);

CREATE OR REPLACE FUNCTION public.rivieracam_check_sliding_rate_limit(
  p_ip_bucket_hmac text,
  p_id_bucket_hmac text,
  p_ip_max integer,
  p_id_max integer,
  p_window_seconds integer DEFAULT 900,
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
    RETURN jsonb_build_object('allowed', false);
  END IF;

  INSERT INTO public.rivieracam_rate_events (bucket_hmac, created_at)
  VALUES
    (p_ip_bucket_hmac, v_now),
    (p_id_bucket_hmac, v_now);

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rivieracam_check_sliding_rate_limit(text, text, integer, integer, integer, timestamptz)
  TO service_role;
