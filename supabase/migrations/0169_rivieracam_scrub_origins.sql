-- 0169: orígenes de job para scrub progresivo y marca desde histórico.

ALTER TABLE public.rivieracam_clip_jobs
  DROP CONSTRAINT IF EXISTS rivieracam_clip_jobs_origin_chk;

ALTER TABLE public.rivieracam_clip_jobs
  ADD CONSTRAINT rivieracam_clip_jobs_origin_chk CHECK (
    origin IN (
      'dvr',
      'live_mark',
      'admin_test',
      'scrub_play',
      'history_mark'
    )
  );

COMMENT ON COLUMN public.rivieracam_clip_jobs.origin IS
  'dvr=legacy; scrub_play=ventana corta sub para buscar; live_mark/history_mark=descarga de jugada; admin_test=prueba admin';
