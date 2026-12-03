-- Reconstruye liga_inscripciones.puntos en ligas individual_rotativo desde
-- marcadores completed de jornadas cerradas + herencia + puntos_ajuste_delta.
-- Corrige acumulados stale tras editar marcadores en rondas intermedias
-- (caso Liga 5ta Challenguer: Eddie 85 vs 80 / Oscar 68 vs 73).

WITH aportes AS (
  SELECT j.liga_id, par.jugador1_id AS jugador_id, COALESCE(p.score_pareja1, 0) AS pts
    FROM public.liga_partidos p
    JOIN public.liga_jornadas j ON j.id = p.jornada_id
    JOIN public.liga_jornada_parejas par ON par.id = p.pareja1_id
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE p.estado = 'completed'
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
      AND NOT EXISTS (
        SELECT 1 FROM public.liga_partidos x
        WHERE x.jornada_id = p.jornada_id
          AND x.estado <> 'completed'
      )
  UNION ALL
  SELECT j.liga_id, par.jugador2_id, COALESCE(p.score_pareja1, 0)
    FROM public.liga_partidos p
    JOIN public.liga_jornadas j ON j.id = p.jornada_id
    JOIN public.liga_jornada_parejas par ON par.id = p.pareja1_id
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE p.estado = 'completed'
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
      AND NOT EXISTS (
        SELECT 1 FROM public.liga_partidos x
        WHERE x.jornada_id = p.jornada_id
          AND x.estado <> 'completed'
      )
  UNION ALL
  SELECT j.liga_id, par.jugador1_id, COALESCE(p.score_pareja2, 0)
    FROM public.liga_partidos p
    JOIN public.liga_jornadas j ON j.id = p.jornada_id
    JOIN public.liga_jornada_parejas par ON par.id = p.pareja2_id
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE p.estado = 'completed'
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
      AND NOT EXISTS (
        SELECT 1 FROM public.liga_partidos x
        WHERE x.jornada_id = p.jornada_id
          AND x.estado <> 'completed'
      )
  UNION ALL
  SELECT j.liga_id, par.jugador2_id, COALESCE(p.score_pareja2, 0)
    FROM public.liga_partidos p
    JOIN public.liga_jornadas j ON j.id = p.jornada_id
    JOIN public.liga_jornada_parejas par ON par.id = p.pareja2_id
    JOIN public.ligas l ON l.id = j.liga_id
    WHERE p.estado = 'completed'
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
      AND NOT EXISTS (
        SELECT 1 FROM public.liga_partidos x
        WHERE x.jornada_id = p.jornada_id
          AND x.estado <> 'completed'
      )
),
raw AS (
  SELECT liga_id, jugador_id, SUM(pts)::integer AS puntos_partidos
  FROM aportes
  GROUP BY liga_id, jugador_id
)
UPDATE public.liga_inscripciones i
SET puntos = GREATEST(
  0,
  COALESCE(r.puntos_partidos, 0)
    + COALESCE(i.puntos_heredados, 0)
    + COALESCE(i.puntos_ajuste_delta, 0)
)
FROM raw r
WHERE r.liga_id = i.liga_id
  AND r.jugador_id = i.jugador_id
  AND EXISTS (
    SELECT 1 FROM public.ligas l
    WHERE l.id = i.liga_id
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
  );

-- Plazas sin partidos completed en jornadas cerradas, pero con herencia/delta.
UPDATE public.liga_inscripciones i
SET puntos = GREATEST(
  0,
  COALESCE(i.puntos_heredados, 0) + COALESCE(i.puntos_ajuste_delta, 0)
)
WHERE EXISTS (
    SELECT 1 FROM public.ligas l
    WHERE l.id = i.liga_id
      AND COALESCE(l.modalidad, 'individual_rotativo') = 'individual_rotativo'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.liga_jornadas j
    JOIN public.liga_jornada_parejas par ON par.jornada_id = j.id
    JOIN public.liga_partidos p ON p.jornada_id = j.id
    WHERE j.liga_id = i.liga_id
      AND p.estado = 'completed'
      AND (par.jugador1_id = i.jugador_id OR par.jugador2_id = i.jugador_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.liga_partidos x
        WHERE x.jornada_id = j.id AND x.estado <> 'completed'
      )
  );
