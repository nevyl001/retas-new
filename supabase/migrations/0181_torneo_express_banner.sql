-- Soporte opcional y retrocompatible para banner / flyer horizontal en Torneo Express.

ALTER TABLE public.torneo_express
  ADD COLUMN IF NOT EXISTS banner_url text NULL,
  ADD COLUMN IF NOT EXISTS banner_fit text NULL,
  ADD COLUMN IF NOT EXISTS banner_position_y smallint NULL;

ALTER TABLE public.torneo_express
  DROP CONSTRAINT IF EXISTS torneo_express_banner_fit_check;

ALTER TABLE public.torneo_express
  ADD CONSTRAINT torneo_express_banner_fit_check
  CHECK (banner_fit IS NULL OR banner_fit IN ('cover', 'contain'));

ALTER TABLE public.torneo_express
  DROP CONSTRAINT IF EXISTS torneo_express_banner_position_y_check;

ALTER TABLE public.torneo_express
  ADD CONSTRAINT torneo_express_banner_position_y_check
  CHECK (
    banner_position_y IS NULL
    OR (banner_position_y >= 0 AND banner_position_y <= 100)
  );

COMMENT ON COLUMN public.torneo_express.banner_url IS
  'URL pública del banner/flyer horizontal del torneo (opcional).';

COMMENT ON COLUMN public.torneo_express.banner_fit IS
  'Modo de encuadre del banner público: cover (cubrir banner) o contain (mostrar flyer completo).';

COMMENT ON COLUMN public.torneo_express.banner_position_y IS
  'Posición vertical (0-100) para el recorte cuando banner_fit = cover (default 50).';
