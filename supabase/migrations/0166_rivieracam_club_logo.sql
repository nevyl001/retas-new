-- 0166: logo por club en Riviera Cam (prioridad sobre logo oficial del branding).
-- Tabla de branding + bucket Storage + RPC admin + catálogo/listado con logoUrl.

CREATE TABLE IF NOT EXISTS public.rivieracam_club_branding (
  club_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  logo_url text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rivieracam_club_branding_logo_url_chk CHECK (
    logo_url IS NULL
    OR (
      length(btrim(logo_url)) > 0
      AND length(btrim(logo_url)) <= 2048
      AND position('/storage/v1/object/public/rivieracam-logos/' IN logo_url) > 0
    )
  )
);

COMMENT ON TABLE public.rivieracam_club_branding IS
  'Logo personalizado de Riviera Cam por club (club_id = users.id). Null = usar logo oficial.';

ALTER TABLE public.rivieracam_club_branding ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rivieracam_club_branding_deny_all ON public.rivieracam_club_branding;
CREATE POLICY rivieracam_club_branding_deny_all
  ON public.rivieracam_club_branding
  FOR ALL
  TO authenticated, anon
  USING (false)
  WITH CHECK (false);

-- Bucket público para logos Riviera Cam (solo master admin escribe).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rivieracam-logos',
  'rivieracam-logos',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS rivieracam_logos_public_select ON storage.objects;
DROP POLICY IF EXISTS rivieracam_logos_admin_insert ON storage.objects;
DROP POLICY IF EXISTS rivieracam_logos_admin_update ON storage.objects;
DROP POLICY IF EXISTS rivieracam_logos_admin_delete ON storage.objects;

CREATE POLICY rivieracam_logos_public_select
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'rivieracam-logos');

CREATE POLICY rivieracam_logos_admin_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'rivieracam-logos'
    AND COALESCE(public.is_master_admin(), false)
  );

CREATE POLICY rivieracam_logos_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'rivieracam-logos'
    AND COALESCE(public.is_master_admin(), false)
  )
  WITH CHECK (
    bucket_id = 'rivieracam-logos'
    AND COALESCE(public.is_master_admin(), false)
  );

CREATE POLICY rivieracam_logos_admin_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'rivieracam-logos'
    AND COALESCE(public.is_master_admin(), false)
  );

CREATE OR REPLACE FUNCTION public.rivieracam_admin_set_club_logo(
  p_club_id uuid,
  p_logo_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.is_master_admin(), false) THEN
    RAISE EXCEPTION 'not_master_admin' USING ERRCODE = '42501';
  END IF;

  IF p_club_id IS NULL OR NOT public.admin_directorio_es_club(p_club_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'club_not_found');
  END IF;

  v_url := NULLIF(btrim(COALESCE(p_logo_url, '')), '');
  IF v_url IS NOT NULL THEN
    IF length(v_url) > 2048
       OR position('/storage/v1/object/public/rivieracam-logos/' IN v_url) = 0
       OR position(p_club_id::text IN v_url) = 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_logo_url');
    END IF;
  END IF;

  INSERT INTO public.rivieracam_club_branding (club_id, logo_url, updated_at)
  VALUES (p_club_id, v_url, now())
  ON CONFLICT (club_id) DO UPDATE
  SET logo_url = EXCLUDED.logo_url,
      updated_at = now();

  PERFORM public.rivieracam_admin_audit(
    NULL,
    NULL,
    NULL,
    p_club_id,
    CASE WHEN v_url IS NULL THEN 'club_logo_cleared' ELSE 'club_logo_set' END,
    jsonb_build_object('logoUrl', v_url)
  );

  RETURN jsonb_build_object('ok', true, 'logoUrl', v_url);
END;
$$;

REVOKE ALL ON FUNCTION public.rivieracam_admin_set_club_logo(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rivieracam_admin_set_club_logo(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.rivieracam_admin_set_club_logo(uuid, text) IS
  'Asocia o quita el logo Riviera Cam de un club. Solo is_master_admin().';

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
        ),
        'logoUrl', b.logo_url
      ) AS row_data
      FROM public.users u
      LEFT JOIN public.rivieracam_club_branding b ON b.club_id = u.id
      WHERE public.admin_directorio_es_club(u.id)
    ) q
  ), '[]'::jsonb);
END;
$$;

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
        'courtCount', court_count,
        'cameraCount', camera_count,
        'logoUrl', logo_url,
        'courts', courts
      ) AS club_row
      FROM (
        SELECT
          u.id AS club_id,
          COALESCE(NULLIF(btrim(u.name), ''), u.email, 'Club') AS club_name,
          COALESCE(
            (
              SELECT c.time_zone
              FROM public.rivieracam_courts c
              WHERE c.club_id = u.id AND c.active
              ORDER BY c.created_at ASC
              LIMIT 1
            ),
            'America/Mexico_City'
          ) AS time_zone,
          (
            SELECT count(*)::int
            FROM public.rivieracam_courts c
            WHERE c.club_id = u.id AND c.active
          ) AS court_count,
          (
            SELECT count(*)::int
            FROM public.rivieracam_camera_assignments a
            JOIN public.rivieracam_cameras cam ON cam.id = a.camera_id
            WHERE a.club_id = u.id
              AND a.valid_to IS NULL
              AND a.published
              AND cam.active
          ) AS camera_count,
          b.logo_url AS logo_url,
          COALESCE((
            SELECT jsonb_agg(court_row ORDER BY court_row->>'name')
            FROM (
              SELECT jsonb_build_object(
                'id', ct.id,
                'name', ct.name,
                'photoUrl', ct.photo_url,
                'cameras', COALESCE((
                  SELECT jsonb_agg(
                    cam_row
                    ORDER BY (cam_row->>'isPrimary')::boolean DESC, cam_row->>'name'
                  )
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
            ) courts_q
          ), '[]'::jsonb) AS courts
        FROM public.users u
        LEFT JOIN public.rivieracam_club_branding b ON b.club_id = u.id
        WHERE EXISTS (
          SELECT 1
          FROM public.rivieracam_courts c
          WHERE c.club_id = u.id
            AND c.active
        )
      ) clubs_inner
      WHERE jsonb_array_length(courts) > 0
    ) clubs_outer
  ), '[]'::jsonb);
END;
$$;

COMMENT ON FUNCTION public.rivieracam_player_published_catalog() IS
  'Catálogo jugador: clubes con canchas activas, logoUrl Riviera Cam opcional, cámaras opcionales.';
