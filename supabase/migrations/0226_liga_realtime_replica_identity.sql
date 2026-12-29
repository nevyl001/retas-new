-- Realtime filtra liga_partidos por jornada_id y liga_jornadas por liga_id.
-- Con replica identity default esas columnas no viajan en UPDATE/DELETE,
-- así que la vista pública no se entera de marcadores, rondas ni cierre
-- de jornada hasta el poll. FULL deja pasar el evento filtrado.

alter table public.liga_partidos replica identity full;
alter table public.liga_jornadas replica identity full;
