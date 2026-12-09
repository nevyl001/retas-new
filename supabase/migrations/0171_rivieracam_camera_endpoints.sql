-- 0171 Riviera Cam — endpoints RTSP/NVR secretos para hub VPS multi-club.
-- Solo service_role (RLS deny-all a authenticated/anon). Nunca exponer al cliente web.

CREATE TABLE IF NOT EXISTS public.rivieracam_camera_endpoints (
  camera_id uuid PRIMARY KEY
    REFERENCES public.rivieracam_cameras (id) ON DELETE CASCADE,
  club_id uuid NOT NULL
    REFERENCES public.users (id) ON DELETE CASCADE,
  club_slug text NOT NULL,
  channel integer NOT NULL DEFAULT 0,
  rtsp_main_url text,
  rtsp_sub_url text,
  nvr_host text,
  nvr_port integer,
  nvr_user text,
  nvr_pass text,
  timezone text NOT NULL DEFAULT 'America/Mexico_City',
  recording_enabled boolean NOT NULL DEFAULT true,
  connector_id uuid REFERENCES public.rivieracam_connectors (id) ON DELETE SET NULL,
  connector_token text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_camera_endpoints_slug_nonempty
    CHECK (length(btrim(club_slug)) > 0),
  CONSTRAINT rivieracam_camera_endpoints_channel_chk
    CHECK (channel >= 0 AND channel <= 63),
  CONSTRAINT rivieracam_camera_endpoints_port_chk
    CHECK (nvr_port IS NULL OR (nvr_port > 0 AND nvr_port <= 65535)),
  CONSTRAINT rivieracam_camera_endpoints_rtsp_main_chk
    CHECK (
      rtsp_main_url IS NULL
      OR rtsp_main_url ~* '^rtsps?://'
    ),
  CONSTRAINT rivieracam_camera_endpoints_rtsp_sub_chk
    CHECK (
      rtsp_sub_url IS NULL
      OR rtsp_sub_url ~* '^rtsps?://'
    )
);

CREATE INDEX IF NOT EXISTS rivieracam_camera_endpoints_club_idx
  ON public.rivieracam_camera_endpoints (club_id)
  WHERE recording_enabled;

CREATE INDEX IF NOT EXISTS rivieracam_camera_endpoints_slug_ch_idx
  ON public.rivieracam_camera_endpoints (club_slug, channel)
  WHERE recording_enabled;

COMMENT ON TABLE public.rivieracam_camera_endpoints IS
  'Secretos RTSP/NVR por cámara para el hub VPS multi-club. Solo service_role.';

COMMENT ON COLUMN public.rivieracam_camera_endpoints.connector_token IS
  'Token de rivieracam_connectors del club (para claim de clip jobs). Rotar si se filtra.';

ALTER TABLE public.rivieracam_camera_endpoints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rivieracam_camera_endpoints_deny_all
  ON public.rivieracam_camera_endpoints;
CREATE POLICY rivieracam_camera_endpoints_deny_all
  ON public.rivieracam_camera_endpoints
  FOR ALL TO authenticated, anon
  USING (false) WITH CHECK (false);

-- Upsert master-admin (sin UI completa en esta fase; seed/SQL también válido).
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
  p_connector_token text DEFAULT NULL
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
    updated_at = now();

  RETURN p_camera_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_upsert_camera_endpoint(
  uuid, text, integer, text, text, text, integer, text, text, text, boolean, uuid, text
) TO authenticated;
