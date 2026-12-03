-- 0168: directo Riviera Cam (Cloudflare Stream) + clips de jugador con límite.

ALTER TABLE public.rivieracam_cameras
  ADD COLUMN IF NOT EXISTS live_input_id text,
  ADD COLUMN IF NOT EXISTS live_playback_id text,
  ADD COLUMN IF NOT EXISTS live_status text NOT NULL DEFAULT 'offline',
  ADD COLUMN IF NOT EXISTS live_last_at timestamptz,
  ADD COLUMN IF NOT EXISTS live_latency_ms integer NOT NULL DEFAULT 8000;

ALTER TABLE public.rivieracam_cameras
  DROP CONSTRAINT IF EXISTS rivieracam_cameras_live_status_chk;

ALTER TABLE public.rivieracam_cameras
  ADD CONSTRAINT rivieracam_cameras_live_status_chk CHECK (
    live_status IN ('offline', 'starting', 'live', 'error', 'needs_media_service')
  );

COMMENT ON COLUMN public.rivieracam_cameras.live_input_id IS
  'Cloudflare Stream Live Input uid (sin secretos).';
COMMENT ON COLUMN public.rivieracam_cameras.live_playback_id IS
  'Uid de playback HLS asociado al Live Input / live video.';

-- Jobs de clip pueden originarse en live (marca de jugador).
ALTER TABLE public.rivieracam_clip_jobs
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'dvr';

ALTER TABLE public.rivieracam_clip_jobs
  DROP CONSTRAINT IF EXISTS rivieracam_clip_jobs_origin_chk;

ALTER TABLE public.rivieracam_clip_jobs
  ADD CONSTRAINT rivieracam_clip_jobs_origin_chk CHECK (
    origin IN ('dvr', 'live_mark', 'admin_test')
  );

-- Límite configurable de duración de clip (segundos) por club branding/meta o default.
CREATE TABLE IF NOT EXISTS public.rivieracam_clip_limits (
  club_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  max_clip_sec integer NOT NULL DEFAULT 120,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_clip_limits_max_chk CHECK (max_clip_sec BETWEEN 15 AND 600)
);

ALTER TABLE public.rivieracam_clip_limits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rivieracam_clip_limits_deny_all ON public.rivieracam_clip_limits;
CREATE POLICY rivieracam_clip_limits_deny_all
  ON public.rivieracam_clip_limits FOR ALL TO authenticated, anon
  USING (false) WITH CHECK (false);

-- Heartbeat del conector puede actualizar live_status de cámaras del club.
CREATE OR REPLACE FUNCTION public.rivieracam_admin_set_live_binding(
  p_assignment_id uuid,
  p_live_input_id text,
  p_live_playback_id text DEFAULT NULL,
  p_offers_live boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cam uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  SELECT camera_id INTO v_cam
  FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;

  IF v_cam IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  UPDATE public.rivieracam_cameras
  SET live_input_id = NULLIF(btrim(p_live_input_id), ''),
      live_playback_id = NULLIF(btrim(COALESCE(p_live_playback_id, '')), ''),
      offers_live = COALESCE(p_offers_live, true),
      live_status = CASE
        WHEN NULLIF(btrim(p_live_input_id), '') IS NULL THEN 'needs_media_service'
        ELSE live_status
      END,
      updated_at = now()
  WHERE id = v_cam;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_set_live_binding(uuid, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_set_live_binding(uuid, text, text, boolean) TO authenticated;
