import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { moverPartidoAlOtroLado as persistMoverPartidoAlOtroLado } from "../services/torneoExpressMoverLado";
import { buildEliminatoriaLabelMap } from "../lib/torneoExpress/eliminatoriaLabels";
import {
  buildStandingsForGrupo,
  buildStandingsGeneral,
} from "../lib/torneoExpress/standings";
import type { ExpectedPairs, PartidoSetScore, StandingRowExpress, TorneoExpressBundle } from "../lib/torneoExpress/types";
import {
  checkPartidosCanchaColumnAvailable,
  checkPartidosOrdenColumnAvailable,
  checkPartidosProgramadoColumnAvailable,
  fetchTorneoExpressBundle,
  PartidosCanchaColumnMissingError,
  PartidosOrdenColumnMissingError,
  PartidosProgramadoColumnMissingError,
  finalizarTorneoExpressEliminatoria as persistFinalizarTorneoEliminatoria,
  resyncTorneoExpressCareer as persistResyncTorneoExpressCareer,
  reabrirTorneoExpressEliminatoria as persistReabrirTorneoEliminatoria,
  resetEliminatoriaTorneoExpress as persistResetEliminatoria,
  saveEliminatoriaCancha as persistEliminatoriaCancha,
  saveEliminatoriaProgramado as persistEliminatoriaProgramado,
  saveEliminatoriaProgramacion as persistEliminatoriaProgramacion,
  saveEliminatoriaResultado as persistEliminatoriaResultado,
  saveGrupoNombre as persistGrupoNombre,
  savePartidoCancha,
  savePartidoProgramacion,
  savePartidoProgramado,
  savePartidoResultado,
  resetPartidoResultado,
  savePartidosOrden,
  TorneoExpressComposicionCambiadaError,
  rescheduleTorneoExpressGruposPartidos,
  rescheduleTorneoExpressEliminatoriaRonda,
  subscribeTorneoExpress,
  type TeCreateScheduleInput,
} from "../services/torneoExpressService";

export function useTorneoExpress(
  torneoId: string | null,
  options?: {
    publicMode?: boolean;
    realtime?: boolean;
    /** Recarga en segundo plano (p. ej. 60000 en vistas públicas). */
    pollIntervalMs?: number;
  }
) {
  const publicMode = options?.publicMode ?? false;
  const realtime = options?.realtime ?? true;
  const pollIntervalMs = options?.pollIntervalMs ?? 0;

  const [bundle, setBundle] = useState<TorneoExpressBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const [savingPartidoId, setSavingPartidoId] = useState<string | null>(null);
  const [savingOrden, setSavingOrden] = useState(false);
  const [partidosOrdenDisponible, setPartidosOrdenDisponible] = useState(true);
  const [partidosCanchaDisponible, setPartidosCanchaDisponible] = useState(true);
  const [partidosProgramadoDisponible, setPartidosProgramadoDisponible] =
    useState(true);
  const [savingCanchaId, setSavingCanchaId] = useState<string | null>(null);
  const [savingProgramadoId, setSavingProgramadoId] = useState<string | null>(
    null
  );
  const [savingEliminatoriaId, setSavingEliminatoriaId] = useState<string | null>(
    null
  );
  const [savingEliminatoriaCanchaId, setSavingEliminatoriaCanchaId] = useState<
    string | null
  >(null);
  const [savingEliminatoriaProgramadoId, setSavingEliminatoriaProgramadoId] =
    useState<string | null>(null);
  const [finalizandoTorneo, setFinalizandoTorneo] = useState(false);
  const [reabriendoTorneo, setReabriendoTorneo] = useState(false);
  const [reiniciandoEliminatoria, setReiniciandoEliminatoria] = useState(false);
  const [savingGrupoNombreId, setSavingGrupoNombreId] = useState<string | null>(
    null
  );
  const [savingReprogramacion, setSavingReprogramacion] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const reloadSeq = useRef(0);
  const reload = useCallback(async (opts?: { silent?: boolean }) => {
    if (!torneoId) {
      reloadSeq.current += 1;
      setBundle(null);
      return;
    }
    const seq = ++reloadSeq.current;
    const silent = opts?.silent ?? false;
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const [data, ordenOk, canchaOk, programadoOk] = await Promise.all([
        fetchTorneoExpressBundle(torneoId, publicMode),
        publicMode
          ? Promise.resolve(true)
          : checkPartidosOrdenColumnAvailable(),
        publicMode
          ? Promise.resolve(true)
          : checkPartidosCanchaColumnAvailable(),
        publicMode
          ? Promise.resolve(true)
          : checkPartidosProgramadoColumnAvailable(),
      ]);
      if (seq !== reloadSeq.current) return;
      setBundle(data);
      setPartidosOrdenDisponible(ordenOk);
      setPartidosCanchaDisponible(canchaOk);
      setPartidosProgramadoDisponible(programadoOk);
      setLastRefreshedAt(new Date());
    } catch (e) {
      if (seq !== reloadSeq.current) return;
      setError(e instanceof Error ? e.message : "Error al cargar el torneo");
    } finally {
      if (!silent && seq === reloadSeq.current) {
        setLoading(false);
      }
    }
  }, [torneoId, publicMode]);

  useEffect(() => {
    reload();
  }, [reload]);

  const grupoIdsKey = useMemo(() => {
    const ids = bundle?.grupos.map((g) => g.id) ?? [];
    if (!ids.length) return "";
    return [...ids].sort().join(",");
  }, [bundle]);

  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!torneoId || !realtime) {
      setRealtimeConnected(false);
      return;
    }

    setRealtimeConnected(false);
    const grupoIds = grupoIdsKey ? grupoIdsKey.split(",").filter(Boolean) : [];
    const unsubscribe = subscribeTorneoExpress(
      torneoId,
      grupoIds,
      () => {
        void reloadRef.current({ silent: true });
      },
      (status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      }
    );
    return () => {
      setRealtimeConnected(false);
      unsubscribe();
    };
  }, [torneoId, realtime, grupoIdsKey]);

  useEffect(() => {
    if (!torneoId || pollIntervalMs <= 0) return;

    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void reloadRef.current({ silent: true });
    }, pollIntervalMs);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void reloadRef.current({ silent: true });
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [torneoId, pollIntervalMs]);

  const standingsByGrupo = useMemo(() => {
    if (!bundle) return {} as Record<string, StandingRowExpress[]>;
    const out: Record<string, StandingRowExpress[]> = {};
    const modo = bundle.clasificacion_modo;
    bundle.grupos.forEach((grupo) => {
      out[grupo.id] = buildStandingsForGrupo(
        grupo,
        bundle.parejasPorGrupo[grupo.id] ?? [],
        bundle.partidosPorGrupo[grupo.id] ?? [],
        modo
      );
    });
    return out;
  }, [bundle]);

  const standingsGeneral = useMemo(() => {
    if (!bundle) return [] as StandingRowExpress[];
    return buildStandingsGeneral(
      bundle.grupos,
      bundle.parejasPorGrupo,
      bundle.partidosPorGrupo,
      bundle.clasificacion_modo
    );
  }, [bundle]);

  const eliminatoriaLabelMap = useMemo(() => {
    if (!bundle) return {} as Record<string, string>;
    return buildEliminatoriaLabelMap(bundle);
  }, [bundle]);

  const saveResultado = useCallback(
    async (
      partidoId: string,
      sets: PartidoSetScore[],
      expectedPairs: ExpectedPairs,
      force = false
    ) => {
      setSavingPartidoId(partidoId);
      setError(null);
      try {
        await savePartidoResultado(partidoId, sets, expectedPairs, force);
        await reload();
      } catch (e) {
        if (e instanceof TorneoExpressComposicionCambiadaError) {
          await reload({ silent: true }).catch(() => undefined);
          setError(e.message);
          throw e;
        }
        if (
          e instanceof Error &&
          e.message.includes("sobrescribir") &&
          !force &&
          window.confirm(
            `${e.message}\n\n¿Continuar y guardar tu corrección?`
          )
        ) {
          await savePartidoResultado(partidoId, sets, expectedPairs, true);
          await reload();
          return;
        }
        setError(e instanceof Error ? e.message : "No se pudo guardar el resultado");
        await reload({ silent: true }).catch(() => undefined);
        throw e;
      } finally {
        setSavingPartidoId(null);
      }
    },
    [reload]
  );

  const resetResultado = useCallback(
    async (partidoId: string) => {
      setSavingPartidoId(partidoId);
      setError(null);
      try {
        await resetPartidoResultado(partidoId);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo borrar el resultado"
        );
        await reload({ silent: true }).catch(() => undefined);
        throw e;
      } finally {
        setSavingPartidoId(null);
      }
    },
    [reload]
  );

  const saveCancha = useCallback(
    async (partidoId: string, cancha: string | null) => {
      setSavingCanchaId(partidoId);
      setError(null);
      try {
        await savePartidoCancha(partidoId, cancha);
        await reload();
      } catch (e) {
        if (e instanceof PartidosCanchaColumnMissingError) {
          setPartidosCanchaDisponible(false);
        }
        setError(
          e instanceof Error ? e.message : "No se pudo guardar la cancha"
        );
        throw e;
      } finally {
        setSavingCanchaId(null);
      }
    },
    [reload]
  );

  const saveProgramacion = useCallback(
    async (partidoId: string, programadoEn: string, cancha: string | null) => {
      setSavingCanchaId(partidoId);
      setSavingProgramadoId(partidoId);
      setError(null);
      try {
        await savePartidoProgramacion(partidoId, programadoEn, cancha);
        await reload();
      } catch (e) {
        if (e instanceof PartidosCanchaColumnMissingError) {
          setPartidosCanchaDisponible(false);
        }
        if (e instanceof PartidosProgramadoColumnMissingError) {
          setPartidosProgramadoDisponible(false);
        }
        setError(
          e instanceof Error ? e.message : "No se pudo guardar día, hora y cancha"
        );
        throw e;
      } finally {
        setSavingCanchaId(null);
        setSavingProgramadoId(null);
      }
    },
    [reload]
  );

  const saveProgramado = useCallback(
    async (partidoId: string, programadoEn: string | null) => {
      setSavingProgramadoId(partidoId);
      setError(null);
      try {
        await savePartidoProgramado(partidoId, programadoEn);
        await reload();
      } catch (e) {
        if (e instanceof PartidosProgramadoColumnMissingError) {
          setPartidosProgramadoDisponible(false);
        }
        setError(
          e instanceof Error ? e.message : "No se pudo guardar fecha y hora"
        );
        throw e;
      } finally {
        setSavingProgramadoId(null);
      }
    },
    [reload]
  );

  const rescheduleGruposProgramacion = useCallback(
    async (schedule: TeCreateScheduleInput) => {
      if (!torneoId) return { scheduled: 0, unscheduled: 0 };
      setSavingReprogramacion(true);
      setError(null);
      try {
        const result = await rescheduleTorneoExpressGruposPartidos(
          torneoId,
          schedule
        );
        await reload();
        return result;
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo reprogramar los partidos"
        );
        throw e;
      } finally {
        setSavingReprogramacion(false);
      }
    },
    [torneoId, reload]
  );

  const rescheduleEliminatoriaRonda = useCallback(
    async (ronda: number, schedule: TeCreateScheduleInput) => {
      if (!torneoId) return 0;
      setSavingReprogramacion(true);
      setError(null);
      try {
        const count = await rescheduleTorneoExpressEliminatoriaRonda(
          torneoId,
          ronda,
          schedule
        );
        await reload();
        return count;
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : "No se pudo reprogramar la ronda eliminatoria"
        );
        throw e;
      } finally {
        setSavingReprogramacion(false);
      }
    },
    [torneoId, reload]
  );

  const saveOrden = useCallback(
    async (
      updates: Array<{
        id: string;
        orden: number;
        programado_en?: string | null;
        cancha?: string | null;
      }>
    ) => {
      setSavingOrden(true);
      setError(null);
      try {
        await savePartidosOrden(updates);
        await reload();
      } catch (e) {
        if (e instanceof PartidosOrdenColumnMissingError) {
          setPartidosOrdenDisponible(false);
        }
        setError(
          e instanceof Error ? e.message : "No se pudo guardar el orden"
        );
        throw e;
      } finally {
        setSavingOrden(false);
      }
    },
    [reload]
  );

  const saveEliminatoriaResultado = useCallback(
    async (partidoId: string, sets: PartidoSetScore[]) => {
      setSavingEliminatoriaId(partidoId);
      setError(null);
      try {
        await persistEliminatoriaResultado(partidoId, sets);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo guardar el resultado"
        );
        // Tras fallo de propagación, recargar para no mostrar llave inconsistente.
        await reload({ silent: true }).catch(() => undefined);
        throw e;
      } finally {
        setSavingEliminatoriaId(null);
      }
    },
    [reload]
  );

  const moverPartidoAlOtroLado = useCallback(
    async (partidoId: string) => {
      setSavingEliminatoriaId(partidoId);
      setError(null);
      try {
        await persistMoverPartidoAlOtroLado(partidoId);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo mover el partido."
        );
        throw e;
      } finally {
        setSavingEliminatoriaId(null);
      }
    },
    [reload]
  );

  const saveEliminatoriaCancha = useCallback(
    async (partidoId: string, cancha: string | null) => {
      setSavingEliminatoriaCanchaId(partidoId);
      setError(null);
      try {
        await persistEliminatoriaCancha(partidoId, cancha);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo guardar la cancha"
        );
        throw e;
      } finally {
        setSavingEliminatoriaCanchaId(null);
      }
    },
    [reload]
  );

  const saveEliminatoriaProgramacion = useCallback(
    async (partidoId: string, programadoEn: string, cancha: string) => {
      setSavingEliminatoriaProgramadoId(partidoId);
      setError(null);
      try {
        await persistEliminatoriaProgramacion(partidoId, programadoEn, cancha);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : "No se pudo guardar día, hora y cancha"
        );
        throw e;
      } finally {
        setSavingEliminatoriaProgramadoId(null);
      }
    },
    [reload]
  );

  const saveEliminatoriaProgramado = useCallback(
    async (partidoId: string, programadoEn: string | null) => {
      setSavingEliminatoriaProgramadoId(partidoId);
      setError(null);
      try {
        await persistEliminatoriaProgramado(partidoId, programadoEn);
        await reload();
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo guardar fecha y hora"
        );
        throw e;
      } finally {
        setSavingEliminatoriaProgramadoId(null);
      }
    },
    [reload]
  );

  const finalizarTorneoEliminatoria = useCallback(async () => {
    if (!torneoId) return;
    setFinalizandoTorneo(true);
    setError(null);
    try {
      const outcome = await persistFinalizarTorneoEliminatoria(torneoId);
      await reload();
      if (outcome && outcome.careerSyncOk === false) {
        setError(
          outcome.careerSyncMessage ||
            "El torneo se cerró, pero no se registró el historial de jugadores. Usa «Sincronizar historial» para reintentar sin reabrir el torneo."
        );
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo finalizar el torneo"
      );
      throw e;
    } finally {
      setFinalizandoTorneo(false);
    }
  }, [reload, torneoId]);

  const resyncTorneoCareer = useCallback(async () => {
    if (!torneoId) return;
    setFinalizandoTorneo(true);
    setError(null);
    try {
      const outcome = await persistResyncTorneoExpressCareer(torneoId);
      await reload();
      if (outcome && outcome.careerSyncOk === false) {
        setError(
          outcome.careerSyncMessage ||
            "No se pudo sincronizar el historial. Puedes reintentar sin reabrir el torneo."
        );
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo sincronizar el historial"
      );
      throw e;
    } finally {
      setFinalizandoTorneo(false);
    }
  }, [reload, torneoId]);

  const reabrirTorneoEliminatoria = useCallback(async () => {
    if (!torneoId) return;
    setReabriendoTorneo(true);
    setError(null);
    try {
      await persistReabrirTorneoEliminatoria(torneoId);
      await reload();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo reabrir el torneo"
      );
      throw e;
    } finally {
      setReabriendoTorneo(false);
    }
  }, [reload, torneoId]);

  const resetEliminatoriaTorneo = useCallback(async () => {
    if (!torneoId) return;
    setReiniciandoEliminatoria(true);
    setError(null);
    try {
      await persistResetEliminatoria(torneoId);
      await reload();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Error al reiniciar. Intenta de nuevo."
      );
      throw e;
    } finally {
      setReiniciandoEliminatoria(false);
    }
  }, [reload, torneoId]);

  const saveGrupoNombre = useCallback(
    async (grupoId: string, nombre: string) => {
      setSavingGrupoNombreId(grupoId);
      setError(null);
      try {
        const updated = await persistGrupoNombre(grupoId, nombre);
        setBundle((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            grupos: prev.grupos.map((g) => (g.id === grupoId ? updated : g)),
          };
        });
        void reload({ silent: true });
        return updated;
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "No se pudo guardar el nombre del grupo"
        );
        throw e;
      } finally {
        setSavingGrupoNombreId(null);
      }
    },
    [reload]
  );

  return {
    bundle,
    loading,
    error,
    setError,
    reload,
    lastRefreshedAt,
    realtimeConnected,
    standingsByGrupo,
    standingsGeneral,
    saveResultado,
    resetResultado,
    saveCancha,
    saveProgramacion,
    saveProgramado,
    saveOrden,
    rescheduleGruposProgramacion,
    rescheduleEliminatoriaRonda,
    saveGrupoNombre,
    saveEliminatoriaResultado,
    moverPartidoAlOtroLado,
    saveEliminatoriaCancha,
    saveEliminatoriaProgramado,
    saveEliminatoriaProgramacion,
    finalizarTorneoEliminatoria,
    resyncTorneoCareer,
    reabrirTorneoEliminatoria,
    resetEliminatoriaTorneo,
    eliminatoriaLabelMap,
    savingPartidoId,
    savingCanchaId,
    savingProgramadoId,
    savingEliminatoriaId,
    savingEliminatoriaCanchaId,
    savingEliminatoriaProgramadoId,
    finalizandoTorneo,
    reabriendoTorneo,
    reiniciandoEliminatoria,
    savingOrden,
    savingGrupoNombreId,
    savingReprogramacion,
    partidosOrdenDisponible,
    partidosCanchaDisponible,
    partidosProgramadoDisponible,
  };
}
