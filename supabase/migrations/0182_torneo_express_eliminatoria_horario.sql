-- Programación tentativa de la fase eliminatoria para Torneo Express sin Evento.

ALTER TABLE public.torneo_express
  ADD COLUMN IF NOT EXISTS eliminatoria_inicio timestamptz NULL,
  ADD COLUMN IF NOT EXISTS eliminatoria_canchas text[] NULL,
  ADD COLUMN IF NOT EXISTS eliminatoria_duraciones jsonb NULL;

COMMENT ON COLUMN public.torneo_express.eliminatoria_inicio IS
  'Inicio tentativo de la fase eliminatoria (solo torneos sin evento_id).';

COMMENT ON COLUMN public.torneo_express.eliminatoria_canchas IS
  'Canchas para la fase eliminatoria (solo torneos sin evento_id).';

COMMENT ON COLUMN public.torneo_express.eliminatoria_duraciones IS
  'Minutos por ronda {octavos, cuartos, semifinal, final, activas}. NULL = 60 cada una.';
