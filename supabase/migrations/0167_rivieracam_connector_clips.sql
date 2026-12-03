-- 0167: conector local por club + jobs/clips de grabaciones históricas Riviera Cam.

-- Ampliar source_kind a club_connector.
ALTER TABLE public.rivieracam_cameras
  DROP CONSTRAINT IF EXISTS rivieracam_cameras_source_kind_chk;

ALTER TABLE public.rivieracam_cameras
  ADD CONSTRAINT rivieracam_cameras_source_kind_chk CHECK (
    source_kind IN ('https_playback', 'pending_connector', 'club_connector')
  );

CREATE TABLE IF NOT EXISTS public.rivieracam_connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL,
  token_prefix text NOT NULL,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_connectors_name_nonempty CHECK (length(btrim(name)) > 0),
  CONSTRAINT rivieracam_connectors_token_prefix_chk CHECK (length(token_prefix) >= 6)
);

CREATE UNIQUE INDEX IF NOT EXISTS rivieracam_connectors_token_hash_uidx
  ON public.rivieracam_connectors (token_hash);

CREATE INDEX IF NOT EXISTS rivieracam_connectors_club_idx
  ON public.rivieracam_connectors (club_id)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE public.rivieracam_connectors IS
  'Puentes locales por club. token_hash = HMAC del secreto; meta reporta aliases/canales.';

CREATE TABLE IF NOT EXISTS public.rivieracam_clip_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL,
  assignment_id uuid NOT NULL REFERENCES public.rivieracam_camera_assignments (id) ON DELETE CASCADE,
  club_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  court_id uuid NOT NULL REFERENCES public.rivieracam_courts (id) ON DELETE CASCADE,
  camera_id uuid NOT NULL REFERENCES public.rivieracam_cameras (id) ON DELETE CASCADE,
  connector_id uuid REFERENCES public.rivieracam_connectors (id) ON DELETE SET NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  -- queued | claimed | uploading | ready | failed | expired
  status text NOT NULL DEFAULT 'queued',
  error_code text,
  error_message text,
  claimed_at timestamptz,
  ready_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_clip_jobs_range_chk CHECK (end_at > start_at),
  CONSTRAINT rivieracam_clip_jobs_status_chk CHECK (
    status IN ('queued', 'claimed', 'uploading', 'ready', 'failed', 'expired')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS rivieracam_clip_jobs_dedupe_uidx
  ON public.rivieracam_clip_jobs (dedupe_key);

CREATE INDEX IF NOT EXISTS rivieracam_clip_jobs_club_status_idx
  ON public.rivieracam_clip_jobs (club_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS rivieracam_clip_jobs_claim_idx
  ON public.rivieracam_clip_jobs (club_id, status, created_at ASC)
  WHERE status IN ('queued', 'uploading');

COMMENT ON TABLE public.rivieracam_clip_jobs IS
  'Trabajos de extracción/subida. dedupe_key = assignment|start|end UTC.';

CREATE TABLE IF NOT EXISTS public.rivieracam_clips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES public.rivieracam_clip_jobs (id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  duration_ms integer,
  byte_size bigint,
  sha256 text,
  content_type text NOT NULL DEFAULT 'video/mp4',
  ready_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_clips_path_nonempty CHECK (length(btrim(storage_path)) > 0)
);

CREATE INDEX IF NOT EXISTS rivieracam_clips_expires_idx
  ON public.rivieracam_clips (expires_at);

ALTER TABLE public.rivieracam_connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivieracam_clip_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rivieracam_clips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rivieracam_connectors_deny_all ON public.rivieracam_connectors;
CREATE POLICY rivieracam_connectors_deny_all
  ON public.rivieracam_connectors FOR ALL TO authenticated, anon
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rivieracam_clip_jobs_deny_all ON public.rivieracam_clip_jobs;
CREATE POLICY rivieracam_clip_jobs_deny_all
  ON public.rivieracam_clip_jobs FOR ALL TO authenticated, anon
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS rivieracam_clips_deny_all ON public.rivieracam_clips;
CREATE POLICY rivieracam_clips_deny_all
  ON public.rivieracam_clips FOR ALL TO authenticated, anon
  USING (false) WITH CHECK (false);

-- Bucket privado para clips.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rivieracam-clips',
  'rivieracam-clips',
  false,
  524288000,
  ARRAY['video/mp4', 'application/octet-stream']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS rivieracam_clips_storage_select ON storage.objects;
DROP POLICY IF EXISTS rivieracam_clips_storage_insert ON storage.objects;
DROP POLICY IF EXISTS rivieracam_clips_storage_update ON storage.objects;
DROP POLICY IF EXISTS rivieracam_clips_storage_delete ON storage.objects;

-- Sin políticas públicas: solo service_role (signed URLs desde API).

-- ── Admin: emitir / listar / revocar conectores ─────────────────────────────

CREATE OR REPLACE FUNCTION public.rivieracam_admin_issue_connector(
  p_club_id uuid,
  p_name text DEFAULT 'Puente del club'
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp, extensions
AS $$
DECLARE
  v_id uuid;
  v_token text;
  v_hash text;
  v_prefix text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;
  IF p_club_id IS NULL OR NOT public.admin_directorio_es_club(p_club_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_club');
  END IF;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_prefix := substr(v_token, 1, 8);
  v_hash := encode(digest('rcam_conn|' || v_token, 'sha256'), 'hex');

  INSERT INTO public.rivieracam_connectors (club_id, name, token_hash, token_prefix)
  VALUES (p_club_id, COALESCE(NULLIF(btrim(p_name), ''), 'Puente del club'), v_hash, v_prefix)
  RETURNING id INTO v_id;

  PERFORM public.rivieracam_admin_audit(
    NULL, NULL, NULL, p_club_id, 'connector_issued',
    jsonb_build_object('connectorId', v_id, 'tokenPrefix', v_prefix)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'connectorId', v_id,
    'token', v_token,
    'tokenPrefix', v_prefix
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_issue_connector(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_issue_connector(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_list_connectors(p_club_id uuid)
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
        'id', c.id,
        'clubId', c.club_id,
        'name', c.name,
        'tokenPrefix', c.token_prefix,
        'lastSeenAt', c.last_seen_at,
        'revokedAt', c.revoked_at,
        'meta', c.meta,
        'online', (
          c.revoked_at IS NULL
          AND c.last_seen_at IS NOT NULL
          AND c.last_seen_at > now() - interval '2 minutes'
        )
      ) AS row_data
      FROM public.rivieracam_connectors c
      WHERE c.club_id = p_club_id
    ) q
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_list_connectors(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_list_connectors(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_revoke_connector(p_connector_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_club uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  UPDATE public.rivieracam_connectors
  SET revoked_at = now(), updated_at = now()
  WHERE id = p_connector_id AND revoked_at IS NULL
  RETURNING club_id INTO v_club;

  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found_or_revoked');
  END IF;

  PERFORM public.rivieracam_admin_audit(
    NULL, NULL, NULL, v_club, 'connector_revoked',
    jsonb_build_object('connectorId', p_connector_id)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_revoke_connector(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_revoke_connector(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_enqueue_test_clip(
  p_assignment_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asg record;
  v_key text;
  v_job uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at <= p_start_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;

  SELECT a.id, a.club_id, a.court_id, a.camera_id, a.published, cam.source_kind
  INTO v_asg
  FROM public.rivieracam_camera_assignments a
  JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
  WHERE a.id = p_assignment_id AND a.valid_to IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  v_key := v_asg.id::text || '|' || p_start_at::text || '|' || p_end_at::text;

  INSERT INTO public.rivieracam_clip_jobs (
    dedupe_key, assignment_id, club_id, court_id, camera_id,
    start_at, end_at, status, expires_at
  ) VALUES (
    v_key, v_asg.id, v_asg.club_id, v_asg.court_id, v_asg.camera_id,
    p_start_at, p_end_at, 'queued', now() + interval '7 days'
  )
  ON CONFLICT (dedupe_key) DO UPDATE
  SET updated_at = now(),
      status = CASE
        WHEN public.rivieracam_clip_jobs.status IN ('ready', 'claimed', 'uploading')
          THEN public.rivieracam_clip_jobs.status
        ELSE 'queued'
      END,
      error_code = NULL,
      error_message = NULL
  RETURNING id INTO v_job;

  RETURN jsonb_build_object('ok', true, 'jobId', v_job, 'dedupeKey', v_key);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_enqueue_test_clip(uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_enqueue_test_clip(uuid, timestamptz, timestamptz) TO authenticated;

-- Actualizar link/update para aceptar club_connector.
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
  IF v_kind NOT IN ('https_playback', 'pending_connector', 'club_connector') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source_kind');
  END IF;

  v_url := NULLIF(btrim(p_playback_url), '');
  IF v_url IS NOT NULL AND v_url !~* '^https://' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_must_be_https');
  END IF;
  IF v_kind = 'https_playback' AND v_url IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_required');
  END IF;
  IF v_kind = 'club_connector' AND NULLIF(btrim(p_source_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'source_ref_required');
  END IF;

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
    v_cam, p_court_id, p_club_id, COALESCE(p_is_primary, false), false,
    CASE WHEN v_kind = 'pending_connector' THEN 'needs_config' ELSE 'unknown' END,
    CASE WHEN COALESCE(p_offers_dvr, false) THEN 'pending_dvr' ELSE 'unknown' END,
    v_actor
  ) RETURNING id INTO v_asg;

  PERFORM public.rivieracam_admin_audit(
    v_asg, v_cam, p_court_id, p_club_id, 'camera_linked',
    jsonb_build_object('sourceKind', v_kind, 'sourceRef', p_source_ref)
  );

  RETURN jsonb_build_object('ok', true, 'cameraId', v_cam, 'assignmentId', v_asg);
END;
$$;

CREATE OR REPLACE FUNCTION public.rivieracam_admin_update_camera_source(
  p_assignment_id uuid,
  p_source_kind text DEFAULT NULL,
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
  v_kind text;
  v_url text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_asg FROM public.rivieracam_camera_assignments
  WHERE id = p_assignment_id AND valid_to IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'assignment_not_found');
  END IF;

  SELECT source_kind INTO v_kind FROM public.rivieracam_cameras WHERE id = v_asg.camera_id;
  IF p_source_kind IS NOT NULL THEN
    v_kind := COALESCE(NULLIF(btrim(p_source_kind), ''), v_kind);
  END IF;
  IF v_kind NOT IN ('https_playback', 'pending_connector', 'club_connector') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source_kind');
  END IF;

  IF p_playback_url IS NOT NULL THEN
    v_url := NULLIF(btrim(p_playback_url), '');
    IF v_url IS NOT NULL AND v_url !~* '^https://' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'playback_url_must_be_https');
    END IF;
  ELSE
    SELECT playback_url INTO v_url FROM public.rivieracam_cameras WHERE id = v_asg.camera_id;
  END IF;

  IF v_kind = 'https_playback' AND v_url IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'playback_url_required');
  END IF;

  IF NULLIF(btrim(COALESCE(p_source_ref, '')), '') IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.rivieracam_camera_assignments a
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
  SET
    source_kind = v_kind,
    source_ref = CASE
      WHEN p_source_ref IS NULL THEN source_ref
      ELSE NULLIF(btrim(p_source_ref), '')
    END,
    playback_url = CASE
      WHEN p_playback_url IS NULL THEN playback_url
      ELSE v_url
    END,
    offers_live = COALESCE(p_offers_live, offers_live),
    offers_dvr = COALESCE(p_offers_dvr, offers_dvr),
    updated_at = now()
  WHERE id = v_asg.camera_id;

  UPDATE public.rivieracam_camera_assignments
  SET
    recording_state = CASE
      WHEN COALESCE(p_offers_dvr, false) OR (
        p_offers_dvr IS NULL AND (
          SELECT offers_dvr FROM public.rivieracam_cameras WHERE id = v_asg.camera_id
        )
      ) THEN 'pending_dvr'
      ELSE recording_state
    END,
    updated_at = now()
  WHERE id = v_asg.id;

  PERFORM public.rivieracam_admin_audit(
    v_asg.id, v_asg.camera_id, v_asg.court_id, v_asg.club_id, 'camera_source_updated',
    jsonb_build_object('sourceKind', v_kind)
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Playback: también resuelve clips listos vía job (API usa service_role + signed URL).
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
  v_clip record;
BEGIN
  SELECT
    a.id AS assignment_id,
    a.court_id,
    a.club_id,
    a.camera_id,
    a.valid_from,
    a.valid_to,
    a.published,
    cam.playback_url,
    cam.offers_live,
    cam.offers_dvr,
    cam.source_kind,
    cam.source_ref,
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

  IF p_at < v_row.valid_from OR (v_row.valid_to IS NOT NULL AND p_at >= v_row.valid_to) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'outside_assignment_window');
  END IF;

  IF NOT v_row.published AND v_row.valid_to IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_published');
  END IF;

  IF v_row.source_kind = 'club_connector' THEN
    SELECT cl.storage_path, cl.expires_at, j.status, j.id AS job_id, j.error_code
    INTO v_clip
    FROM public.rivieracam_clip_jobs j
    LEFT JOIN public.rivieracam_clips cl ON cl.job_id = j.id
    WHERE j.assignment_id = v_row.assignment_id
      AND j.start_at <= p_at
      AND j.end_at > p_at
      AND j.status IN ('ready', 'queued', 'claimed', 'uploading', 'failed')
    ORDER BY
      CASE j.status
        WHEN 'ready' THEN 0
        WHEN 'uploading' THEN 1
        WHEN 'claimed' THEN 2
        WHEN 'queued' THEN 3
        ELSE 4
      END,
      j.created_at DESC
    LIMIT 1;

    IF FOUND AND v_clip.status = 'ready' AND v_clip.storage_path IS NOT NULL
       AND v_clip.expires_at > now() THEN
      RETURN jsonb_build_object(
        'ok', true,
        'assignmentId', v_row.assignment_id,
        'courtId', v_row.court_id,
        'clubId', v_row.club_id,
        'cameraId', v_row.camera_id,
        'courtName', v_row.court_name,
        'cameraName', v_row.camera_name,
        'angleLabel', v_row.angle_label,
        'sourceKind', v_row.source_kind,
        'sourceRef', v_row.source_ref,
        'storagePath', v_clip.storage_path,
        'jobId', v_clip.job_id,
        'offersLive', v_row.offers_live,
        'offersDvr', v_row.offers_dvr,
        'timeZone', v_row.time_zone
      );
    END IF;

    IF FOUND AND v_clip.status IN ('queued', 'claimed', 'uploading') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'preparing',
        'jobId', v_clip.job_id,
        'jobStatus', v_clip.status
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'error', 'needs_job',
      'assignmentId', v_row.assignment_id,
      'clubId', v_row.club_id,
      'courtId', v_row.court_id,
      'cameraId', v_row.camera_id,
      'sourceRef', v_row.source_ref,
      'timeZone', v_row.time_zone,
      'offersDvr', v_row.offers_dvr
    );
  END IF;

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
    'timeZone', v_row.time_zone,
    'sourceKind', v_row.source_kind
  );
END;
$$;

-- Publicación: club_connector no exige playback_url HTTPS; sí signal_ok + offers_dvr + source_ref.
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
  v_playable boolean;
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

  IF v_cam.source_kind = 'pending_connector' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'needs_playable_source');
  END IF;

  IF v_cam.source_kind = 'club_connector' THEN
    v_playable :=
      NULLIF(btrim(COALESCE(v_cam.source_ref, '')), '') IS NOT NULL
      AND COALESCE(v_cam.offers_dvr, false);
  ELSE
    v_playable :=
      v_cam.playback_url IS NOT NULL
      AND length(btrim(v_cam.playback_url)) > 0;
  END IF;

  IF NOT v_playable THEN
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
    jsonb_build_object(
      'confirmedVisual', true,
      'sourceKind', v_cam.source_kind
    )
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_confirm_and_publish(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_confirm_and_publish(uuid, boolean) TO authenticated;
