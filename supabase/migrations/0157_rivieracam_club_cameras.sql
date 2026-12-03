-- 0157 Riviera Cam — canchas de club, cámaras, asignaciones con vigencia y auditoría.
-- Solo administrador maestro (is_master_admin). El jugador consume vía API con service_role.

CREATE TABLE IF NOT EXISTS public.rivieracam_courts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  name text NOT NULL,
  photo_url text,
  time_zone text NOT NULL DEFAULT 'America/Mexico_City',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_courts_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS rivieracam_courts_club_name_uidx
  ON public.rivieracam_courts (club_id, lower(btrim(name)))
  WHERE active;

CREATE INDEX IF NOT EXISTS rivieracam_courts_club_idx
  ON public.rivieracam_courts (club_id)
  WHERE active;

COMMENT ON TABLE public.rivieracam_courts IS
  'Canchas durables por club (organizador) para Riviera Cam.';

-- Cámara como entidad estable (sobrevive reasignaciones de cancha).
CREATE TABLE IF NOT EXISTS public.rivieracam_cameras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  name text NOT NULL,
  angle_label text,
  -- https_playback | pending_connector
  source_kind text NOT NULL DEFAULT 'pending_connector',
  -- Identificador no secreto del proveedor/canal (nunca credenciales).
  source_ref text,
  -- Solo URLs HTTPS reproducibles en web. RTSP/IP privada no se aceptan aquí.
  playback_url text,
  offers_live boolean NOT NULL DEFAULT false,
  offers_dvr boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_cameras_name_nonempty CHECK (length(btrim(name)) > 0),
  CONSTRAINT rivieracam_cameras_source_kind_chk CHECK (
    source_kind IN ('https_playback', 'pending_connector')
  ),
  CONSTRAINT rivieracam_cameras_playback_https_chk CHECK (
    playback_url IS NULL
    OR playback_url ~* '^https://'
  )
);

CREATE INDEX IF NOT EXISTS rivieracam_cameras_club_idx
  ON public.rivieracam_cameras (club_id)
  WHERE active;

COMMENT ON TABLE public.rivieracam_cameras IS
  'Cámaras estables por club. playback_url solo HTTPS web-compatible.';

-- Asignación con vigencia: al reasignar se cierra (valid_to) y se abre otra.
CREATE TABLE IF NOT EXISTS public.rivieracam_camera_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  camera_id uuid NOT NULL REFERENCES public.rivieracam_cameras (id) ON DELETE CASCADE,
  court_id uuid NOT NULL REFERENCES public.rivieracam_courts (id) ON DELETE CASCADE,
  club_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  published boolean NOT NULL DEFAULT false,
  -- unknown | ok | no_signal | needs_config
  signal_state text NOT NULL DEFAULT 'needs_config',
  -- unknown | available | pending_dvr | none
  recording_state text NOT NULL DEFAULT 'unknown',
  last_checked_at timestamptz,
  verified_at timestamptz,
  verified_by uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  published_at timestamptz,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  created_by uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_assign_signal_chk CHECK (
    signal_state IN ('unknown', 'ok', 'no_signal', 'needs_config')
  ),
  CONSTRAINT rivieracam_assign_recording_chk CHECK (
    recording_state IN ('unknown', 'available', 'pending_dvr', 'none')
  ),
  CONSTRAINT rivieracam_assign_valid_range_chk CHECK (
    valid_to IS NULL OR valid_to > valid_from
  )
);

CREATE INDEX IF NOT EXISTS rivieracam_assign_court_active_idx
  ON public.rivieracam_camera_assignments (court_id)
  WHERE valid_to IS NULL;

CREATE INDEX IF NOT EXISTS rivieracam_assign_camera_active_idx
  ON public.rivieracam_camera_assignments (camera_id)
  WHERE valid_to IS NULL;

CREATE INDEX IF NOT EXISTS rivieracam_assign_club_published_idx
  ON public.rivieracam_camera_assignments (club_id)
  WHERE published AND valid_to IS NULL;

COMMENT ON TABLE public.rivieracam_camera_assignments IS
  'Asignación cámara↔cancha con vigencia. Historial de grabaciones sigue la cancha de la vigencia.';

CREATE TABLE IF NOT EXISTS public.rivieracam_assignment_audit (
  id bigserial PRIMARY KEY,
  assignment_id uuid REFERENCES public.rivieracam_camera_assignments (id) ON DELETE SET NULL,
  camera_id uuid,
  court_id uuid,
  club_id uuid,
  actor_admin_id uuid REFERENCES public.admin_users (id) ON DELETE SET NULL,
  action text NOT NULL,
  -- Metadatos sin secretos ni playback_url completo si se desea; solo claves no sensibles.
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rivieracam_assign_audit_club_idx
  ON public.rivieracam_assignment_audit (club_id, created_at DESC);

ALTER TABLE public.rivieracam_courts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivieracam_cameras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivieracam_camera_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivieracam_assignment_audit ENABLE ROW LEVEL SECURITY;

-- Sin políticas para anon/authenticated → solo service_role / SECURITY DEFINER.

CREATE OR REPLACE FUNCTION public.rivieracam_admin_actor_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RETURN NULL;
  END IF;
  SELECT a.id INTO v_id FROM public.admin_users a WHERE a.user_id = auth.uid() LIMIT 1;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_actor_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_actor_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_audit(
  p_assignment_id uuid,
  p_camera_id uuid,
  p_court_id uuid,
  p_club_id uuid,
  p_action text,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.rivieracam_assignment_audit (
    assignment_id, camera_id, court_id, club_id, actor_admin_id, action, meta
  ) VALUES (
    p_assignment_id,
    p_camera_id,
    p_court_id,
    p_club_id,
    public.rivieracam_admin_actor_id(),
    p_action,
    COALESCE(p_meta, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_audit(uuid, uuid, uuid, uuid, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_list_clubs()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_data ORDER BY row_data->>'name')
    FROM (
      SELECT jsonb_build_object(
        'id', u.id,
        'name', COALESCE(NULLIF(btrim(u.name), ''), u.email, 'Club'),
        'email', u.email,
        'courtCount', (
          SELECT count(*)::int FROM public.rivieracam_courts c
          WHERE c.club_id = u.id AND c.active
        ),
        'publishedCameraCount', (
          SELECT count(*)::int FROM public.rivieracam_camera_assignments a
          WHERE a.club_id = u.id AND a.published AND a.valid_to IS NULL
        )
      ) AS row_data
      FROM public.users u
      WHERE public.admin_directorio_es_club(u.id)
    ) q
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_list_clubs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_list_clubs() TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_list_court_rows(p_club_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  IF p_club_id IS NULL OR NOT public.admin_directorio_es_club(p_club_id) THEN
    RAISE EXCEPTION 'invalid_club' USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(court_row ORDER BY court_row->>'name')
    FROM (
      SELECT jsonb_build_object(
        'id', c.id,
        'clubId', c.club_id,
        'name', c.name,
        'photoUrl', c.photo_url,
        'timeZone', c.time_zone,
        'active', c.active,
        'cameras', COALESCE((
          SELECT jsonb_agg(cam_row ORDER BY (cam_row->>'isPrimary')::boolean DESC, cam_row->>'name')
          FROM (
            SELECT jsonb_build_object(
              'assignmentId', a.id,
              'cameraId', cam.id,
              'name', cam.name,
              'angleLabel', cam.angle_label,
              'sourceKind', cam.source_kind,
              'sourceRef', cam.source_ref,
              'hasPlaybackUrl', (cam.playback_url IS NOT NULL AND length(btrim(cam.playback_url)) > 0),
              'offersLive', cam.offers_live,
              'offersDvr', cam.offers_dvr,
              'isPrimary', a.is_primary,
              'published', a.published,
              'signalState', a.signal_state,
              'recordingState', a.recording_state,
              'lastCheckedAt', a.last_checked_at,
              'verifiedAt', a.verified_at,
              'publishedAt', a.published_at
            ) AS cam_row
            FROM public.rivieracam_camera_assignments a
            JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
            WHERE a.court_id = c.id
              AND a.valid_to IS NULL
              AND cam.active
          ) cams
        ), '[]'::jsonb)
      ) AS court_row
      FROM public.rivieracam_courts c
      WHERE c.club_id = p_club_id AND c.active
    ) q
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_list_court_rows(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_list_court_rows(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_upsert_court(
  p_club_id uuid,
  p_name text,
  p_court_id uuid DEFAULT NULL,
  p_photo_url text DEFAULT NULL,
  p_time_zone text DEFAULT 'America/Mexico_City'
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_name text;
  v_tz text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  IF p_club_id IS NULL OR NOT public.admin_directorio_es_club(p_club_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_club');
  END IF;
  v_name := NULLIF(btrim(p_name), '');
  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_name');
  END IF;
  v_tz := COALESCE(NULLIF(btrim(p_time_zone), ''), 'America/Mexico_City');

  IF p_court_id IS NOT NULL THEN
    UPDATE public.rivieracam_courts
    SET name = v_name,
        photo_url = NULLIF(btrim(p_photo_url), ''),
        time_zone = v_tz,
        updated_at = now()
    WHERE id = p_court_id AND club_id = p_club_id AND active
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'court_not_found');
    END IF;
  ELSE
    INSERT INTO public.rivieracam_courts (club_id, name, photo_url, time_zone)
    VALUES (p_club_id, v_name, NULLIF(btrim(p_photo_url), ''), v_tz)
    RETURNING id INTO v_id;
  END IF;

  PERFORM public.rivieracam_admin_audit(
    NULL, NULL, v_id, p_club_id, 'court_upsert',
    jsonb_build_object('name', v_name)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_upsert_court(uuid, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_upsert_court(uuid, text, uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_link_camera(
  p_club_id uuid,
  p_court_id uuid,
  p_name text,
  p_angle_label text DEFAULT NULL,
  p_is_primary boolean DEFAULT false,
  p_source_kind text DEFAULT 'pending_connector',
  p_source_ref text DEFAULT NULL,
  p_playback_url text DEFAULT NULL,
  p_offers_live boolean DEFAULT false,
  p_offers_dvr boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cam uuid;
  v_asg uuid;
  v_kind text;
  v_url text;
  v_actor uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  v_actor := public.rivieracam_admin_actor_id();

  IF p_club_id IS NULL OR NOT public.admin_directorio_es_club(p_club_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_club');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rivieracam_courts c
    WHERE c.id = p_court_id AND c.club_id = p_club_id AND c.active
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'court_not_in_club');
  END IF;

  IF NULLIF(btrim(p_name), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_name');
  END IF;

  v_kind := COALESCE(NULLIF(btrim(p_source_kind), ''), 'pending_connector');
  IF v_kind NOT IN ('https_playback', 'pending_connector') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source_kind');
  END IF;

  v_url := NULLIF(btrim(p_playback_url), '');
  IF v_url IS NOT NULL AND v_url !~* '^https://' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_must_be_https');
  END IF;
  IF v_kind = 'https_playback' AND v_url IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_required');
  END IF;

  -- Canal incompatible: mismo source_ref activo en otra cancha del club.
  IF NULLIF(btrim(p_source_ref), '') IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.rivieracam_camera_assignments a
    JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
    WHERE a.club_id = p_club_id
      AND a.valid_to IS NULL
      AND cam.active
      AND cam.source_ref IS NOT NULL
      AND lower(btrim(cam.source_ref)) = lower(btrim(p_source_ref))
      AND a.court_id <> p_court_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'channel_already_assigned');
  END IF;

  IF p_is_primary THEN
    UPDATE public.rivieracam_camera_assignments a
    SET is_primary = false, updated_at = now()
    WHERE a.court_id = p_court_id AND a.valid_to IS NULL AND a.is_primary;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.rivieracam_camera_assignments a
    WHERE a.court_id = p_court_id AND a.valid_to IS NULL AND a.is_primary
  ) THEN
    p_is_primary := true;
  END IF;

  INSERT INTO public.rivieracam_cameras (
    club_id, name, angle_label, source_kind, source_ref, playback_url,
    offers_live, offers_dvr
  ) VALUES (
    p_club_id,
    btrim(p_name),
    NULLIF(btrim(p_angle_label), ''),
    v_kind,
    NULLIF(btrim(p_source_ref), ''),
    v_url,
    COALESCE(p_offers_live, false),
    COALESCE(p_offers_dvr, false)
  ) RETURNING id INTO v_cam;

  INSERT INTO public.rivieracam_camera_assignments (
    camera_id, court_id, club_id, is_primary, published,
    signal_state, recording_state, created_by
  ) VALUES (
    v_cam,
    p_court_id,
    p_club_id,
    COALESCE(p_is_primary, false),
    false,
    CASE WHEN v_kind = 'pending_connector' THEN 'needs_config' ELSE 'unknown' END,
    CASE
      WHEN COALESCE(p_offers_dvr, false) THEN 'pending_dvr'
      WHEN COALESCE(p_offers_live, false) THEN 'none'
      ELSE 'unknown'
    END,
    v_actor
  ) RETURNING id INTO v_asg;

  PERFORM public.rivieracam_admin_audit(
    v_asg, v_cam, p_court_id, p_club_id, 'camera_link',
    jsonb_build_object(
      'name', btrim(p_name),
      'sourceKind', v_kind,
      'hasPlaybackUrl', v_url IS NOT NULL,
      'isPrimary', COALESCE(p_is_primary, false)
    )
  );

  RETURN jsonb_build_object('ok', true, 'cameraId', v_cam, 'assignmentId', v_asg);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_link_camera(uuid, uuid, text, text, boolean, text, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_link_camera(uuid, uuid, text, text, boolean, text, text, text, boolean, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_update_camera_source(
  p_assignment_id uuid,
  p_source_kind text,
  p_source_ref text DEFAULT NULL,
  p_playback_url text DEFAULT NULL,
  p_offers_live boolean DEFAULT NULL,
  p_offers_dvr boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg public.rivieracam_camera_assignments%ROWTYPE;
  v_url text;
  v_kind text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_asg
  FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  v_kind := COALESCE(NULLIF(btrim(p_source_kind), ''), 'pending_connector');
  IF v_kind NOT IN ('https_playback', 'pending_connector') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source_kind');
  END IF;
  v_url := NULLIF(btrim(p_playback_url), '');
  IF v_url IS NOT NULL AND v_url !~* '^https://' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_must_be_https');
  END IF;
  IF v_kind = 'https_playback' AND v_url IS NULL THEN
    SELECT playback_url INTO v_url FROM public.rivieracam_cameras WHERE id = v_asg.camera_id;
    IF v_url IS NULL OR length(btrim(v_url)) = 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'playback_url_required');
    END IF;
  END IF;

  IF NULLIF(btrim(p_source_ref), '') IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.rivieracam_camera_assignments a
    JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
    WHERE a.club_id = v_asg.club_id
      AND a.valid_to IS NULL
      AND a.id <> v_asg.id
      AND cam.source_ref IS NOT NULL
      AND lower(btrim(cam.source_ref)) = lower(btrim(p_source_ref))
      AND a.court_id <> v_asg.court_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'channel_already_assigned');
  END IF;

  UPDATE public.rivieracam_cameras
  SET source_kind = v_kind,
      source_ref = COALESCE(NULLIF(btrim(p_source_ref), ''), source_ref),
      playback_url = CASE WHEN v_kind = 'pending_connector' THEN NULL ELSE v_url END,
      offers_live = COALESCE(p_offers_live, offers_live),
      offers_dvr = COALESCE(p_offers_dvr, offers_dvr),
      updated_at = now()
  WHERE id = v_asg.camera_id;

  -- Cambio de fuente invalida verificación y publicación.
  UPDATE public.rivieracam_camera_assignments
  SET published = false,
      published_at = NULL,
      verified_at = NULL,
      verified_by = NULL,
      signal_state = CASE WHEN v_kind = 'pending_connector' THEN 'needs_config' ELSE 'unknown' END,
      recording_state = CASE
        WHEN COALESCE(p_offers_dvr, false) THEN 'pending_dvr'
        WHEN COALESCE(p_offers_live, false) THEN 'none'
        ELSE recording_state
      END,
      updated_at = now()
  WHERE id = v_asg.id;

  PERFORM public.rivieracam_admin_audit(
    v_asg.id, v_asg.camera_id, v_asg.court_id, v_asg.club_id, 'source_update',
    jsonb_build_object('sourceKind', v_kind, 'hasPlaybackUrl', v_url IS NOT NULL)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_update_camera_source(uuid, text, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_update_camera_source(uuid, text, text, text, boolean, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_set_signal_state(
  p_assignment_id uuid,
  p_signal_state text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg public.rivieracam_camera_assignments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  IF p_signal_state NOT IN ('unknown', 'ok', 'no_signal', 'needs_config') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_signal_state');
  END IF;

  SELECT * INTO v_asg FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  UPDATE public.rivieracam_camera_assignments
  SET signal_state = p_signal_state,
      last_checked_at = now(),
      updated_at = now()
  WHERE id = v_asg.id;

  PERFORM public.rivieracam_admin_audit(
    v_asg.id, v_asg.camera_id, v_asg.court_id, v_asg.club_id, 'signal_check',
    jsonb_build_object('signalState', p_signal_state)
  );

  RETURN jsonb_build_object('ok', true, 'lastCheckedAt', now());
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_set_signal_state(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_set_signal_state(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_confirm_and_publish(
  p_assignment_id uuid,
  p_confirm_visual boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg public.rivieracam_camera_assignments%ROWTYPE;
  v_cam public.rivieracam_cameras%ROWTYPE;
  v_actor uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(p_confirm_visual, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'visual_confirm_required');
  END IF;
  v_actor := public.rivieracam_admin_actor_id();

  SELECT * INTO v_asg FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  SELECT * INTO v_cam FROM public.rivieracam_cameras WHERE id = v_asg.camera_id;
  IF v_cam.source_kind = 'pending_connector'
     OR v_cam.playback_url IS NULL
     OR length(btrim(v_cam.playback_url)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'needs_playable_source');
  END IF;
  IF v_asg.signal_state <> 'ok' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'signal_not_ok');
  END IF;

  UPDATE public.rivieracam_camera_assignments
  SET verified_at = now(),
      verified_by = v_actor,
      published = true,
      published_at = now(),
      updated_at = now()
  WHERE id = v_asg.id;

  PERFORM public.rivieracam_admin_audit(
    v_asg.id, v_asg.camera_id, v_asg.court_id, v_asg.club_id, 'publish',
    jsonb_build_object('confirmedVisual', true)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_confirm_and_publish(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_confirm_and_publish(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_deactivate_assignment(
  p_assignment_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg public.rivieracam_camera_assignments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_asg FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  UPDATE public.rivieracam_camera_assignments
  SET valid_to = now(),
      published = false,
      updated_at = now()
  WHERE id = v_asg.id;

  UPDATE public.rivieracam_cameras
  SET active = false, updated_at = now()
  WHERE id = v_asg.camera_id;

  PERFORM public.rivieracam_admin_audit(
    v_asg.id, v_asg.camera_id, v_asg.court_id, v_asg.club_id, 'deactivate',
    '{}'::jsonb
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_deactivate_assignment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_deactivate_assignment(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_reassign_camera(
  p_assignment_id uuid,
  p_new_court_id uuid,
  p_is_primary boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg public.rivieracam_camera_assignments%ROWTYPE;
  v_new uuid;
  v_actor uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  v_actor := public.rivieracam_admin_actor_id();

  SELECT * INTO v_asg FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.rivieracam_courts c
    WHERE c.id = p_new_court_id AND c.club_id = v_asg.club_id AND c.active
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'court_not_in_club');
  END IF;

  IF p_new_court_id = v_asg.court_id THEN
    RETURN jsonb_build_object('ok', true, 'assignmentId', v_asg.id, 'unchanged', true);
  END IF;

  -- Cierra vigencia anterior (historial queda bajo cancha vieja).
  UPDATE public.rivieracam_camera_assignments
  SET valid_to = now(), published = false, updated_at = now()
  WHERE id = v_asg.id;

  IF p_is_primary THEN
    UPDATE public.rivieracam_camera_assignments
    SET is_primary = false, updated_at = now()
    WHERE court_id = p_new_court_id AND valid_to IS NULL AND is_primary;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.rivieracam_camera_assignments
    WHERE court_id = p_new_court_id AND valid_to IS NULL AND is_primary
  ) THEN
    p_is_primary := true;
  END IF;

  INSERT INTO public.rivieracam_camera_assignments (
    camera_id, court_id, club_id, is_primary, published,
    signal_state, recording_state, created_by
  ) VALUES (
    v_asg.camera_id,
    p_new_court_id,
    v_asg.club_id,
    COALESCE(p_is_primary, false),
    false,
    'unknown',
    v_asg.recording_state,
    v_actor
  ) RETURNING id INTO v_new;

  PERFORM public.rivieracam_admin_audit(
    v_new, v_asg.camera_id, p_new_court_id, v_asg.club_id, 'reassign',
    jsonb_build_object(
      'fromCourtId', v_asg.court_id,
      'toCourtId', p_new_court_id,
      'previousAssignmentId', v_asg.id
    )
  );

  RETURN jsonb_build_object('ok', true, 'assignmentId', v_new, 'previousAssignmentId', v_asg.id);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_reassign_camera(uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_reassign_camera(uuid, uuid, boolean) TO authenticated;

-- Preview admin: devuelve playback_url solo a maestro (no al cliente anónimo).
CREATE OR REPLACE FUNCTION public.rivieracam_admin_get_preview(p_assignment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  SELECT
    a.id AS assignment_id,
    a.club_id,
    a.court_id,
    a.signal_state,
    a.published,
    cam.id AS camera_id,
    cam.name AS camera_name,
    cam.angle_label,
    cam.source_kind,
    cam.playback_url,
    cam.offers_live,
    cam.offers_dvr,
    c.name AS court_name,
    COALESCE(NULLIF(btrim(u.name), ''), u.email) AS club_name
  INTO v_row
  FROM public.rivieracam_camera_assignments a
  JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
  JOIN public.rivieracam_courts c ON c.id = a.court_id
  JOIN public.users u ON u.id = a.club_id
  WHERE a.id = p_assignment_id AND a.valid_to IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'assignmentId', v_row.assignment_id,
    'clubId', v_row.club_id,
    'clubName', v_row.club_name,
    'courtId', v_row.court_id,
    'courtName', v_row.court_name,
    'cameraId', v_row.camera_id,
    'cameraName', v_row.camera_name,
    'angleLabel', v_row.angle_label,
    'sourceKind', v_row.source_kind,
    'playbackUrl', v_row.playback_url,
    'offersLive', v_row.offers_live,
    'offersDvr', v_row.offers_dvr,
    'signalState', v_row.signal_state,
    'published', v_row.published
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_get_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_get_preview(uuid) TO authenticated;

-- Catálogo publicado para jugadores (solo service_role desde API).
CREATE OR REPLACE FUNCTION public.rivieracam_player_published_catalog()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(club_row ORDER BY club_row->>'name')
    FROM (
      SELECT jsonb_build_object(
        'id', club_id,
        'name', club_name,
        'timeZone', time_zone,
        'courts', courts
      ) AS club_row
      FROM (
        SELECT
          u.id AS club_id,
          COALESCE(NULLIF(btrim(u.name), ''), u.email, 'Club') AS club_name,
          COALESCE(
            (
              SELECT c.time_zone FROM public.rivieracam_courts c
              WHERE c.club_id = u.id AND c.active
              ORDER BY c.created_at ASC
              LIMIT 1
            ),
            'America/Mexico_City'
          ) AS time_zone,
          COALESCE((
            SELECT jsonb_agg(court_row ORDER BY court_row->>'name')
            FROM (
              SELECT jsonb_build_object(
                'id', ct.id,
                'name', ct.name,
                'photoUrl', ct.photo_url,
                'cameras', COALESCE((
                  SELECT jsonb_agg(cam_row ORDER BY (cam_row->>'isPrimary')::boolean DESC, cam_row->>'name')
                  FROM (
                    SELECT jsonb_build_object(
                      'id', cam.id,
                      'assignmentId', a.id,
                      'name', cam.name,
                      'angleLabel', cam.angle_label,
                      'isPrimary', a.is_primary,
                      'offersLive', cam.offers_live,
                      'offersDvr', cam.offers_dvr
                    ) AS cam_row
                    FROM public.rivieracam_camera_assignments a
                    JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
                    WHERE a.court_id = ct.id
                      AND a.valid_to IS NULL
                      AND a.published
                      AND cam.active
                  ) cams
                ), '[]'::jsonb)
              ) AS court_row
              FROM public.rivieracam_courts ct
              WHERE ct.club_id = u.id
                AND ct.active
                AND EXISTS (
                  SELECT 1 FROM public.rivieracam_camera_assignments a2
                  WHERE a2.court_id = ct.id AND a2.valid_to IS NULL AND a2.published
                )
            ) courts_q
          ), '[]'::jsonb) AS courts
        FROM public.users u
        WHERE EXISTS (
          SELECT 1 FROM public.rivieracam_camera_assignments a
          WHERE a.club_id = u.id AND a.valid_to IS NULL AND a.published
        )
      ) clubs_inner
      WHERE jsonb_array_length(courts) > 0
    ) clubs_outer
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_player_published_catalog() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rivieracam_player_published_catalog() FROM anon;
REVOKE ALL ON FUNCTION public.rivieracam_player_published_catalog() FROM authenticated;
-- Ejecutable solo por service_role (API).

CREATE OR REPLACE FUNCTION public.rivieracam_player_playback(
  p_assignment_id uuid,
  p_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
BEGIN
  SELECT
    a.id AS assignment_id,
    a.court_id,
    a.club_id,
    a.valid_from,
    a.valid_to,
    a.published,
    cam.playback_url,
    cam.offers_live,
    cam.offers_dvr,
    cam.source_kind,
    cam.name AS camera_name,
    cam.angle_label,
    c.name AS court_name,
    c.time_zone
  INTO v_row
  FROM public.rivieracam_camera_assignments a
  JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
  JOIN public.rivieracam_courts c ON c.id = a.court_id
  WHERE a.id = p_assignment_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- Vigencia histórica: p_at debe caer en [valid_from, valid_to).
  IF p_at < v_row.valid_from OR (v_row.valid_to IS NOT NULL AND p_at >= v_row.valid_to) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outside_assignment_window');
  END IF;

  IF NOT v_row.published AND v_row.valid_to IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_published');
  END IF;

  -- Para historial cerrado (reasignada), permitir lectura si hubo publicación en su día.
  -- Simplificación: exige playback HTTPS y (publicado vigente O asignación histórica).
  IF v_row.playback_url IS NULL OR length(btrim(v_row.playback_url)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_playable_video');
  END IF;

  IF v_row.source_kind = 'pending_connector' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pending_connector');
  END IF;

  IF NOT v_row.offers_dvr AND NOT v_row.offers_live THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_capabilities');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'assignmentId', v_row.assignment_id,
    'courtId', v_row.court_id,
    'clubId', v_row.club_id,
    'courtName', v_row.court_name,
    'cameraName', v_row.camera_name,
    'angleLabel', v_row.angle_label,
    'playbackUrl', v_row.playback_url,
    'offersLive', v_row.offers_live,
    'offersDvr', v_row.offers_dvr,
    'timeZone', v_row.time_zone
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_player_playback(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rivieracam_player_playback(uuid, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.rivieracam_player_playback(uuid, timestamptz) FROM authenticated;
