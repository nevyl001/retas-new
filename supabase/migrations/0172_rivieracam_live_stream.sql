-- 0172 Riviera Cam — URL pública de directo (go2rtc/túnel) por endpoint.
-- Idempotente. live_stream_url solo lo lee el backend con service_role.

ALTER TABLE public.rivieracam_camera_endpoints
  ADD COLUMN IF NOT EXISTS live_stream_url text,
  ADD COLUMN IF NOT EXISTS live_enabled boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'rivieracam_camera_endpoints_live_url_chk'
  ) THEN
    ALTER TABLE public.rivieracam_camera_endpoints
      ADD CONSTRAINT rivieracam_camera_endpoints_live_url_chk
      CHECK (
        live_stream_url IS NULL
        OR live_stream_url ~* '^https://'
      );
  END IF;
END $$;

COMMENT ON COLUMN public.rivieracam_camera_endpoints.live_stream_url IS
  'URL HTTPS del directo (go2rtc HLS/WebRTC vía túnel). Solo service_role / API live.';
COMMENT ON COLUMN public.rivieracam_camera_endpoints.live_enabled IS
  'Si true, la API live puede servir live_stream_url sin depender de CF Stream.';

DROP FUNCTION IF EXISTS public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text
);
DROP FUNCTION IF EXISTS public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text, text, boolean
);

CREATE OR REPLACE FUNCTION public.rivieracam_admin_upsert_camera_endpoint(
  p_camera_id uuid,
  p_club_slug text,
  p_channel integer DEFAULT 0,
  p_rtsp_main_url text DEFAULT NULL,
  p_rtsp_sub_url text DEFAULT NULL,
  p_nvr_host text DEFAULT NULL,
  p_nvr_port integer DEFAULT NULL,
  p_nvr_user text DEFAULT NULL,
  p_nvr_pass text DEFAULT NULL,
  p_timezone text DEFAULT 'America/Mexico_City',
  p_recording_enabled boolean DEFAULT true,
  p_connector_id uuid DEFAULT NULL,
  p_connector_token text DEFAULT NULL,
  p_live_stream_url text DEFAULT NULL,
  p_live_enabled boolean DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club uuid;
BEGIN
  IF NOT public.is_master_admin() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT club_id INTO v_club
  FROM public.rivieracam_cameras
  WHERE id = p_camera_id AND active;
  IF v_club IS NULL THEN
    RAISE EXCEPTION 'camera_not_found';
  END IF;

  INSERT INTO public.rivieracam_camera_endpoints AS e (
    camera_id,
    club_id,
    club_slug,
    channel,
    rtsp_main_url,
    rtsp_sub_url,
    nvr_host,
    nvr_port,
    nvr_user,
    nvr_pass,
    timezone,
    recording_enabled,
    connector_id,
    connector_token,
    live_stream_url,
    live_enabled,
    updated_at
  ) VALUES (
    p_camera_id,
    v_club,
    lower(btrim(p_club_slug)),
    GREATEST(0, LEAST(63, COALESCE(p_channel, 0))),
    NULLIF(btrim(p_rtsp_main_url), ''),
    NULLIF(btrim(p_rtsp_sub_url), ''),
    NULLIF(btrim(p_nvr_host), ''),
    p_nvr_port,
    NULLIF(btrim(p_nvr_user), ''),
    NULLIF(p_nvr_pass, ''),
    COALESCE(NULLIF(btrim(p_timezone), ''), 'America/Mexico_City'),
    COALESCE(p_recording_enabled, true),
    p_connector_id,
    NULLIF(btrim(p_connector_token), ''),
    NULLIF(btrim(p_live_stream_url), ''),
    COALESCE(p_live_enabled, false),
    now()
  )
  ON CONFLICT (camera_id) DO UPDATE SET
    club_slug = EXCLUDED.club_slug,
    channel = EXCLUDED.channel,
    rtsp_main_url = EXCLUDED.rtsp_main_url,
    rtsp_sub_url = EXCLUDED.rtsp_sub_url,
    nvr_host = EXCLUDED.nvr_host,
    nvr_port = EXCLUDED.nvr_port,
    nvr_user = EXCLUDED.nvr_user,
    nvr_pass = COALESCE(EXCLUDED.nvr_pass, e.nvr_pass),
    timezone = EXCLUDED.timezone,
    recording_enabled = EXCLUDED.recording_enabled,
    connector_id = COALESCE(EXCLUDED.connector_id, e.connector_id),
    connector_token = COALESCE(EXCLUDED.connector_token, e.connector_token),
    live_stream_url = COALESCE(EXCLUDED.live_stream_url, e.live_stream_url),
    live_enabled = CASE
      WHEN p_live_enabled IS NULL THEN e.live_enabled
      ELSE p_live_enabled
    END,
    updated_at = now();

  RETURN p_camera_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text, text, boolean
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text, text, boolean
) TO authenticated;
