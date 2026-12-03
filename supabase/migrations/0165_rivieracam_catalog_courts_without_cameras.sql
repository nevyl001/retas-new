-- 0165: catálogo jugador incluye clubes con canchas activas.
-- Las cámaras/asignaciones publicadas son opcionales: permiten reproducir,
-- pero no condicionan la selección de club ni cancha.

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
  'Catálogo jugador: clubes con canchas activas. Cámaras publicadas opcionales.';
