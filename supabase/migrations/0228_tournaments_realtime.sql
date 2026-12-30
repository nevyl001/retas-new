-- 0228: Realtime para los datos de la reta (horario, nombre, sede, categoría).
--
-- Las vistas públicas escuchaban solo marcadores; una corrección de horario
-- en `tournaments` no llegaba hasta recargar. El filtro usa la llave primaria
-- (`id`), así que basta replica identity default. RLS sigue aplicando.

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.tournaments;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
