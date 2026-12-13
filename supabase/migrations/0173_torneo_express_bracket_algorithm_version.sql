-- Versionado del motor de cruces eliminatorios.
-- NULL = motor original (V1). No se rellenan torneos existentes.
-- Los torneos nuevos reciben V2 desde el servidor.

ALTER TABLE public.torneo_express
  ADD COLUMN IF NOT EXISTS bracket_algorithm_version smallint NULL;

ALTER TABLE public.torneo_express
  DROP CONSTRAINT IF EXISTS torneo_express_bracket_algorithm_version_check;

ALTER TABLE public.torneo_express
  ADD CONSTRAINT torneo_express_bracket_algorithm_version_check
  CHECK (
    bracket_algorithm_version IS NULL
    OR bracket_algorithm_version IN (1, 2)
  );

COMMENT ON COLUMN public.torneo_express.bracket_algorithm_version IS
  'Motor de cruces: NULL o 1 = V1 original; 2 = V2 para torneos nuevos. No se recalcula al leer.';

CREATE OR REPLACE FUNCTION public.torneo_express_assign_bracket_algorithm_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.bracket_algorithm_version := 2;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.bracket_algorithm_version := OLD.bracket_algorithm_version;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS torneo_express_bracket_algorithm_version
  ON public.torneo_express;

CREATE TRIGGER torneo_express_bracket_algorithm_version
BEFORE INSERT OR UPDATE ON public.torneo_express
FOR EACH ROW
EXECUTE FUNCTION public.torneo_express_assign_bracket_algorithm_version();
