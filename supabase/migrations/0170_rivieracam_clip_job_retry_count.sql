-- Contador de reintentos transitorios para clip jobs (scrub y descarga).
-- Los errores permanentes no re-encolan; los transitorios permiten hasta N reintentos.

ALTER TABLE public.rivieracam_clip_jobs
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.rivieracam_clip_jobs
  DROP CONSTRAINT IF EXISTS rivieracam_clip_jobs_retry_count_chk;

ALTER TABLE public.rivieracam_clip_jobs
  ADD CONSTRAINT rivieracam_clip_jobs_retry_count_chk
  CHECK (retry_count >= 0 AND retry_count <= 20);

COMMENT ON COLUMN public.rivieracam_clip_jobs.retry_count IS
  'Reintentos tras failed transitorio. Errores permanentes no incrementan ni re-encolan.';
