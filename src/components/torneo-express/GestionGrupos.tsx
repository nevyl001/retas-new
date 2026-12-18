import { useClubModeEyebrow } from "../../club-experience";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useUser } from "../../contexts/UserContext";
import { useMobileViewport } from "../../hooks/useMobileViewport";
import { useTorneoExpress } from "../../hooks/useTorneoExpress";
import { eliminatoriaUltimaRondaCompleta, eliminatoriaBracketSize, eliminatoriaThirdPlaceMatchEnabled } from "../../lib/torneoExpress/bracketRounds";
import { isGrupoPartidosCompletos } from "../../lib/torneoExpress/grupoCompletion";
import {
  copyToClipboard,
  fetchCourtCheckPartidosForTorneo,
  publicEliminatoriaUrl,
  publicEnVivoUrl,
  publicGeneralUrl,
  publicGrupoUrl,
  publicJugadoresUrl,
} from "../../services/torneoExpressService";
import {
  courtSlotsFromPartidos,
  type TeCourtCheckPartido,
} from "../../lib/torneoExpress/courtCheckScope";
import { formatTorneoExpressCategoria } from "../../lib/torneoExpress/formatCategoria";
import {
  torneoExpressEstadoLabel,
  torneoExpressFaseLabel,
} from "../../lib/torneoExpress/labels";
import {
  earliestProgramadoEnFromPartidos,
  resolveTorneoExpressDisplayEstado,
} from "../../lib/torneoExpress/resolveDisplayEstado";
import { GrupoBadge } from "./GrupoBadge";
import { GestionEliminatoria } from "./GestionEliminatoria";
import { PartidosGrupo } from "./PartidosGrupo";
import { TablaGrupo } from "./TablaGrupo";
import { TePageShell } from "./TePageShell";
import { TorneoExpressBracketModal } from "./TorneoExpressBracketModal";
import { TorneoExpressNotificacionesPanel } from "./TorneoExpressNotificacionesPanel";
import { TorneoExpressResetEliminatoriaModal } from "./TorneoExpressResetEliminatoriaModal";
import { TeProgramacionMenu } from "./TeProgramacionMenu";
import { TeReiniciarFaseGruposAction } from "./TeReiniciarFaseGruposAction";
import { TeEliminatoriaPlanModal } from "./TeEliminatoriaPlanModal";
import { TeProgramarGrupoModal } from "./TeProgramarGrupoModal";
import { DefinirParejaVirtualModal } from "./DefinirParejaVirtualModal";
import { CambiarJugadorParejaModal } from "./CambiarJugadorParejaModal";
import { CambiarParejasGrupoModal } from "./CambiarParejasGrupoModal";
import { NuevoGrupoModal } from "./NuevoGrupoModal";
import { puedeReiniciarFaseDeGrupos } from "../../lib/torneoExpress/resetFaseGrupos";
import { TeReprogramarProgramacionModal } from "./TeReprogramarProgramacionModal";
import type { ScheduleMode } from "../../lib/torneoExpress/schedulePendingGroup";
import { torneoEstadoBadgeVariant } from "./teEstadoBadge";
import {
  navigateTorneoExpress,
  setTorneoExpressGeneralBack,
} from "./torneoExpressNav";
import type { TorneoExpressGrupo } from "../../lib/torneoExpress/types";
import { Badge, Button, Modal } from "../ui";
import { TorneoExpressBannerManager } from "./TorneoExpressBannerManager";
import { ActionBar } from "../platform/ActionBar";
import {
  EmptyState,
  ModeEventHeader,
  ModeSectionPanel,
  ModeSectionTabs,
  MobileStickyActionFooter,
} from "../platform";
import {
  resolveTeNextAction,
  resolveTeStatusLabel,
  resolveTeSummary,
  type TeMobileTabId,
} from "../../lib/modePresentation/teNextAction";
import { TablerIcon } from "../ui/TablerIcon";
import "./te-gestion-page.css";
import "./te-fondos.css";

// Temporal: panel de Notificaciones en pruebas de funcionalidad, oculto para
// todas las cuentas salvo la de Riviera Open mientras se valida. Quitar este
// gate cuando termine la prueba.
const NOTIF_PANEL_TEST_ACCOUNT_EMAIL = "nrm001sm@hotmail.com";

export const GestionGrupos: React.FC<{ torneoId: string }> = ({ torneoId }) => {
  const modeEyebrow = useClubModeEyebrow();
  const { user } = useUser();
  const showNotifPanel =
    user?.email?.toLowerCase() === NOTIF_PANEL_TEST_ACCOUNT_EMAIL;
  const {
    bundle,
    loading,
    error,
    reload,
    standingsByGrupo,
    saveResultado,
    resetResultado,
    saveOrden,
    savingPartidoId,
    savingOrden,
    partidosOrdenDisponible,
    partidosCanchaDisponible,
    partidosProgramadoDisponible,
    saveProgramacion,
    savingCanchaId,
    savingProgramadoId,
    eliminatoriaLabelMap,
    saveEliminatoriaResultado,
    moverPartidoAlOtroLado,
    saveEliminatoriaProgramacion,
    savingEliminatoriaId,
    savingEliminatoriaCanchaId,
    savingEliminatoriaProgramadoId,
    finalizarTorneoEliminatoria,
    resyncTorneoCareer,
    reabrirTorneoEliminatoria,
    resetEliminatoriaTorneo,
    finalizandoTorneo,
    reabriendoTorneo,
    reiniciandoEliminatoria,
    saveGrupoNombre,
    savingGrupoNombreId,
    rescheduleGruposProgramacion,
    rescheduleEliminatoriaRonda,
    savingReprogramacion,
  } = useTorneoExpress(torneoId, { publicMode: false, realtime: true });

  const [activeGrupoId, setActiveGrupoId] = useState<string | null>(null);
  const [editingGrupoId, setEditingGrupoId] = useState<string | null>(null);
  const [draftGrupoNombre, setDraftGrupoNombre] = useState("");
  const [copyMsg, setCopyMsg] = useState("");
  const [primaryCopied, setPrimaryCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const primaryCopyTimerRef = useRef<number | null>(null);
  const [bannerModalOpen, setBannerModalOpen] = useState(false);
  const [elimPlanOpen, setElimPlanOpen] = useState(false);
  const [bracketOpen, setBracketOpen] = useState(false);
  const [resetElimOpen, setResetElimOpen] = useState(false);
  const [reprogramOpen, setReprogramOpen] = useState(false);
  const [programarMode, setProgramarMode] = useState<ScheduleMode | null>(null);
  const [virtualSlot, setVirtualSlot] = useState<{
    parejaId: string;
    label: string;
  } | null>(null);
  const [pairsOpen, setPairsOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [playerChangeOpen, setPlayerChangeOpen] = useState(false);
  const [vista, setVista] = useState<"grupos" | "eliminatoria">("grupos");
  const [mobileTab, setMobileTab] = useState<TeMobileTabId>("resumen");
  const isMobile = useMobileViewport(767);
  const [confirmFinalizar, setConfirmFinalizar] = useState(false);
  const [actionToast, setActionToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  const faseTorneo = bundle?.torneo.fase_torneo ?? "grupos";
  const canDefineVirtualPair =
    faseTorneo === "grupos" && bundle?.torneo.estado !== "finalizado";
  const enEliminatoria =
    faseTorneo === "eliminatoria" || faseTorneo === "cerrado";

  const occupiedPlayerIds = useMemo(() => {
    const ids = new Set<string>();
    if (!bundle) return ids;
    for (const rows of Object.values(bundle.parejasPorGrupo)) {
      for (const row of rows) {
        if (row.player1_id) ids.add(row.player1_id);
        if (row.player2_id) ids.add(row.player2_id);
      }
    }
    return ids;
  }, [bundle]);

  const grupoId = activeGrupoId ?? bundle?.grupos[0]?.id ?? null;
  const grupo = bundle?.grupos.find((g) => g.id === grupoId);

  useEffect(() => {
    if (
      bundle?.torneo.fase_torneo === "eliminatoria" ||
      bundle?.torneo.fase_torneo === "cerrado"
    ) {
      setVista("eliminatoria");
    }
  }, [bundle?.torneo.fase_torneo, bundle?.torneo.id]);

  const titleTorneoNombre = bundle?.torneo.nombre?.trim() || "";
  const titleCategoria = formatTorneoExpressCategoria(
    bundle?.torneo.categoria
  );
  useEffect(() => {
    if (!titleTorneoNombre) return;
    const prev = document.title;
    const catSuffix = titleCategoria ? ` · ${titleCategoria}` : "";
    document.title = `${titleTorneoNombre}${catSuffix} | Riviera Open`;
    return () => {
      document.title = prev;
    };
  }, [titleCategoria, titleTorneoNombre]);

  const fasePill = useMemo(
    () => torneoExpressFaseLabel(faseTorneo),
    [faseTorneo]
  );

  const puedeEditarProgramacion =
    faseTorneo === "grupos" &&
    bundle?.torneo.estado !== "finalizado" &&
    partidosProgramadoDisponible &&
    partidosCanchaDisponible;

  const allTorneoPartidos = useMemo(
    () =>
      bundle
        ? Object.values(bundle.partidosPorGrupo).flat()
        : [],
    [bundle]
  );

  const [eventoCourtScope, setEventoCourtScope] = useState<TeCourtCheckPartido[]>(
    []
  );

  useEffect(() => {
    const torneoIdForScope = bundle?.torneo.id;
    if (!torneoIdForScope) {
      setEventoCourtScope([]);
      return;
    }
    let cancelled = false;
    void fetchCourtCheckPartidosForTorneo(torneoIdForScope)
      .then((rows) => {
        if (!cancelled) setEventoCourtScope(rows);
      })
      .catch(() => {
        if (!cancelled) setEventoCourtScope([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bundle]);

  const courtCheckScope = useMemo(() => {
    if (eventoCourtScope.length > 0) return eventoCourtScope;
    return allTorneoPartidos;
  }, [eventoCourtScope, allTorneoPartidos]);

  const occupiedForGruposReschedule = useMemo(() => {
    const pendingIds = new Set(
      allTorneoPartidos
        .filter((p) => p.estado !== "jugado")
        .map((p) => p.id)
    );
    return courtSlotsFromPartidos(courtCheckScope, { excludeIds: pendingIds });
  }, [allTorneoPartidos, courtCheckScope]);

  const occupiedForGroupSchedule = useMemo(() => {
    const ownIds = new Set(
      (grupoId ? bundle?.partidosPorGrupo[grupoId] ?? [] : []).map((partido) => partido.id)
    );
    return courtSlotsFromPartidos(courtCheckScope, { excludeIds: ownIds }).map((slot) => ({
      programadoEn: slot.programado_en,
      cancha: slot.cancha,
    }));
  }, [bundle, courtCheckScope, grupoId]);

  const renderReiniciarFase = () =>
    bundle && puedeReiniciarFaseGrupos ? (
      <TeReiniciarFaseGruposAction
        grupos={bundle.grupos.map((grupo) => ({
          id: grupo.id,
          orden: grupo.orden,
          version: typeof grupo.version === "number" ? grupo.version : null,
        }))}
        onReload={() => reload()}
        onDone={(message) => setActionToast({ message, type: "success" })}
      />
    ) : null;

  const renderProgramarEliminatoria = () =>
    bundle && !bundle.torneo.evento_id?.trim() && faseTorneo !== "cerrado" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="te-btn-tabla-general"
        onClick={() => setElimPlanOpen(true)}
      >
        Programar eliminatoria
      </Button>
    ) : null;

  const renderProgramacionMenu = () =>
    puedeEditarProgramacion ? (
      <TeProgramacionMenu
        onProgramarFaltantes={() => setProgramarMode("faltantes")}
        onReorganizar={() => setProgramarMode("reorganizar")}
        onEditarCalendario={() => setReprogramOpen(true)}
      />
    ) : null;

  const renderPartidosTools = () =>
    faseTorneo === "grupos" && bundle?.torneo.estado !== "finalizado" ? (
      <div className="te-gestion-partidos-tools">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setPairsOpen(true)}
        >
          Cambiar parejas
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setNewGroupOpen(true)}
        >
          Nuevo grupo
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setPlayerChangeOpen(true)}
        >
          Cambiar jugador
        </Button>
        {renderProgramacionMenu()}
      </div>
    ) : (
      renderProgramacionMenu()
    );

  const puedeFinalizarTorneo = useMemo(() => {
    if (!bundle || faseTorneo !== "eliminatoria") return false;
    const fase = bundle.torneo.fase_eliminacion;
    if (!fase) return false;
    return eliminatoriaUltimaRondaCompleta(
      bundle.eliminatoriaPartidos,
      fase,
      eliminatoriaBracketSize(fase, bundle.torneo.bracket_slots),
      eliminatoriaThirdPlaceMatchEnabled(bundle.torneo.bracket_slots)
    );
  }, [bundle, faseTorneo]);

  const puedeResyncCareer = faseTorneo === "cerrado";

  const cancelEditGrupo = () => {
    setEditingGrupoId(null);
    setDraftGrupoNombre("");
  };

  const startEditGrupo = (g: TorneoExpressGrupo) => {
    setEditingGrupoId(g.id);
    setDraftGrupoNombre(g.nombre);
    setActiveGrupoId(g.id);
  };

  const commitEditGrupo = async (grupoId: string) => {
    const nombre = draftGrupoNombre.trim();
    if (!nombre) {
      setActionToast({
        message: "El nombre del grupo no puede estar vacío",
        type: "error",
      });
      return;
    }
    const current = bundle?.grupos.find((g) => g.id === grupoId);
    if (current?.nombre === nombre) {
      cancelEditGrupo();
      return;
    }
    try {
      await saveGrupoNombre(grupoId, nombre);
      cancelEditGrupo();
      setActionToast({
        message: "Nombre del grupo actualizado",
        type: "success",
      });
    } catch (e) {
      setActionToast({
        message:
          e instanceof Error ? e.message : "No se pudo guardar el nombre",
        type: "error",
      });
    }
  };

  const puedeReanudarEliminatoria = useMemo(() => {
    if (!bundle?.torneo.fase_eliminacion) return false;
    const fase = bundle.torneo.fase_eliminacion;
    const cerradoOFinalizado =
      faseTorneo === "cerrado" || bundle.torneo.estado === "finalizado";
    if (!cerradoOFinalizado) return false;
    return !eliminatoriaUltimaRondaCompleta(
      bundle.eliminatoriaPartidos,
      fase,
      eliminatoriaBracketSize(fase, bundle.torneo.bracket_slots),
      eliminatoriaThirdPlaceMatchEnabled(bundle.torneo.bracket_slots)
    );
  }, [bundle, faseTorneo]);

  const puedeReiniciarEliminatoria =
    faseTorneo === "eliminatoria" && bundle?.torneo.estado !== "finalizado";

  const puedeReiniciarFaseGrupos = bundle
    ? puedeReiniciarFaseDeGrupos({
        faseTorneo,
        estado: bundle.torneo.estado,
        eliminatoriaCount: bundle.eliminatoriaPartidos.length,
        gruposCount: bundle.grupos.length,
      })
    : false;

  useEffect(() => {
    if (!bundle || !activeGrupoId) return;
    if (!bundle.grupos.some((grupo) => grupo.id === activeGrupoId)) {
      setActiveGrupoId(null);
    }
  }, [bundle, activeGrupoId]);

  const hasPendingGrupoPartidos = useMemo(() => {
    if (!bundle || faseTorneo !== "grupos") return false;
    return Object.values(bundle.partidosPorGrupo)
      .flat()
      .some((p) => p.estado === "pendiente");
  }, [bundle, faseTorneo]);

  const allGruposCompletos = useMemo(() => {
    if (!bundle || faseTorneo !== "grupos") return false;
    const grupos = Object.values(bundle.partidosPorGrupo);
    return (
      grupos.length > 0 &&
      grupos.every((partidos) => isGrupoPartidosCompletos(partidos))
    );
  }, [bundle, faseTorneo]);

  const teStatus = resolveTeStatusLabel({
    faseTorneo,
    estado: bundle?.torneo.estado ?? "pendiente",
  });

  const teNextAction = bundle
    ? resolveTeNextAction({
        faseTorneo,
        estado: bundle.torneo.estado,
        puedeFinalizarTorneo,
        hasPendingGrupoPartidos,
        allGruposCompletos,
      })
    : null;

  const teSummary = bundle
    ? resolveTeSummary({
        gruposCount: bundle.grupos.length,
        faseTorneo,
        estado: bundle.torneo.estado,
      })
    : "";

  const teMobileTabs = useMemo(
    () => [
      { id: "resumen", label: "Resumen" },
      { id: "grupos", label: "Grupos" },
      { id: "partidos", label: "Partidos" },
      { id: "eliminacion", label: "Eliminación" },
      { id: "configuracion", label: "Config." },
    ],
    []
  );

  const renderGrupoSelector = () => (
    <div
      className="te-grupos-card__tabs"
      role="tablist"
      aria-label="Seleccionar grupo"
    >
      {bundle!.grupos.map((g) => (
        <div key={g.id} className="te-grupos-tab-item">
          {editingGrupoId === g.id ? (
            <div
              className="te-grupos-tab-edit"
              role="group"
              aria-label={`Renombrar ${g.nombre}`}
            >
              <input
                type="text"
                className="te-grupos-tab-edit__input"
                value={draftGrupoNombre}
                onChange={(e) => setDraftGrupoNombre(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void commitEditGrupo(g.id);
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelEditGrupo();
                  }
                }}
                disabled={savingGrupoNombreId === g.id}
                maxLength={80}
                autoFocus
                aria-label="Nuevo nombre del grupo"
              />
              <button
                type="button"
                className="te-grupos-tab-edit__btn te-grupos-tab-edit__btn--ok"
                onClick={() => void commitEditGrupo(g.id)}
                disabled={savingGrupoNombreId === g.id}
                aria-label="Guardar nombre"
              >
                ✓
              </button>
              <button
                type="button"
                className="te-grupos-tab-edit__btn"
                onClick={cancelEditGrupo}
                disabled={savingGrupoNombreId === g.id}
                aria-label="Cancelar"
              >
                ✕
              </button>
            </div>
          ) : (
            <div
              className={`te-grupos-tab-item__row${
                g.id === grupoId ? " te-grupos-tab-item__row--active" : ""
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={g.id === grupoId}
                className={`te-grupos-tab${
                  g.id === grupoId ? " te-grupos-tab--active" : ""
                }`}
                onClick={() => setActiveGrupoId(g.id)}
              >
                <GrupoBadge nombre={g.nombre} orden={g.orden} />
              </button>
              <button
                type="button"
                className="te-grupos-tab__edit"
                onClick={() => startEditGrupo(g)}
                aria-label={`Renombrar ${g.nombre}`}
                title="Renombrar grupo"
              >
                <TablerIcon name="pencil" size={14} aria-hidden={false} />
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );

  const renderPartidosBlock = () => {
    if (!grupo) {
      return (
        <EmptyState
          title="Sin grupo seleccionado"
          description="Selecciona un grupo para ver los partidos."
        />
      );
    }

    return (
      <>
        <h3 className="te-grupos-card__active-name te-label-section">
          {grupo.nombre}
        </h3>
        <h3 className="te-grupos-card__partidos-title te-label-section">
          Partidos
        </h3>
        <div className="te-gestion-section-head te-gestion-section-head--partidos">
          <p className="te-grupos-card__partidos-hint">
            Captura resultados, horarios y canchas de cada juego. También puedes
            reprogramar todos los partidos pendientes.
          </p>
          {renderPartidosTools()}
        </div>
        {faseTorneo !== "grupos" ? (
          <p className="te-partidos-migration-hint" role="status">
            La eliminatoria ya fue generada. Para corregir resultados de grupos
            primero debes reiniciar la fase eliminatoria.
            {/* TODO(transaccional): reiniciar eliminatoria + reabrir edición de
                grupos de forma atómica. Archivos: torneoExpressService.ts
                (resetEliminatoriaTorneoExpress), GestionGrupos.tsx,
                TorneoExpressResetEliminatoriaModal.tsx. Campos: fase_torneo,
                fase_eliminacion, bracket_slots, torneo_express_eliminatoria_partidos. */}
          </p>
        ) : null}
        {(!partidosOrdenDisponible ||
          !partidosCanchaDisponible ||
          !partidosProgramadoDisponible) && (
          <div className="te-partidos-migration-hint" role="alert">
            <p>
              Faltan columnas en Supabase para{" "}
              {[
                !partidosOrdenDisponible && "orden",
                !partidosCanchaDisponible && "cancha",
                !partidosProgramadoDisponible && "programado_en",
              ]
                .filter(Boolean)
                .join(", ")}
              .
            </p>
            <p className="te-partidos-migration-hint__sql">
              Revisa el esquema de <strong>torneo_express_partidos</strong> en
              Supabase y recarga.
            </p>
          </div>
        )}
        <PartidosGrupo
          partidos={bundle!.partidosPorGrupo[grupo.id] ?? []}
          parejas={bundle!.parejasPorGrupo[grupo.id] ?? []}
          partidosCourtCheckScope={courtCheckScope}
          editable={faseTorneo === "grupos"}
          allowReorder={partidosOrdenDisponible}
          canchaEditable={partidosCanchaDisponible}
          horarioEditable={partidosProgramadoDisponible}
          partidoFormato={bundle!.partido_formato}
          savingPartidoId={savingPartidoId}
          savingCanchaId={savingCanchaId}
          savingProgramadoId={savingProgramadoId}
          savingOrden={savingOrden}
          onSaveResultado={faseTorneo === "grupos" ? saveResultado : undefined}
          onResetResultado={faseTorneo === "grupos" ? resetResultado : undefined}
          onSaveProgramacion={
            faseTorneo === "grupos" &&
            partidosCanchaDisponible &&
            partidosProgramadoDisponible
              ? saveProgramacion
              : undefined
          }
          onSaveOrden={
            faseTorneo === "grupos" && partidosOrdenDisponible
              ? saveOrden
              : undefined
          }
          onDefineVirtualPair={
            canDefineVirtualPair
              ? (parejaId, label) => setVirtualSlot({ parejaId, label })
              : undefined
          }
        />
      </>
    );
  };

  const renderConfigActions = () => (
    <div className="te-gestion-config-panel">
      <ActionBar className="te-header__actions te-gestion-header__actions te-gestion-config-panel__actions">
        {faseTorneo === "grupos" && bundle!.torneo.estado !== "finalizado" ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            className="te-btn-finalizar-fase te-btn-fase-cta"
            disabled={!allGruposCompletos}
            title={
              allGruposCompletos
                ? undefined
                : "Faltan resultados. Termina los partidos de grupos para finalizar la fase."
            }
            onClick={() => {
              if (!allGruposCompletos) return;
              setBracketOpen(true);
            }}
          >
            Finalizar fase
            <span className="te-btn-fase-cta__arrow" aria-hidden>
              →
            </span>
          </Button>
        ) : null}
        {puedeReanudarEliminatoria ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="te-btn-finalizar-fase"
            loading={reabriendoTorneo}
            disabled={reabriendoTorneo}
            onClick={() => {
              void reabrirTorneoEliminatoria();
            }}
          >
            Reanudar eliminatoria
          </Button>
        ) : null}
        {puedeReiniciarEliminatoria ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            className="te-btn-finalizar-fase"
            disabled={reiniciandoEliminatoria}
            onClick={() => setResetElimOpen(true)}
          >
            <span className="te-btn-icon" aria-hidden>
              ↻
            </span>
            Reiniciar eliminatoria
          </Button>
        ) : null}
        {puedeFinalizarTorneo ? (
          confirmFinalizar ? (
            <div className="te-gestion-finalizar-confirm">
              <p className="te-gestion-finalizar-confirm__text">
                ¿Confirmas que el torneo ha terminado? Esta acción no se puede
                deshacer.
              </p>
              <div className="te-gestion-finalizar-confirm__actions">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={finalizandoTorneo}
                  disabled={finalizandoTorneo}
                  onClick={() => {
                    void finalizarTorneoEliminatoria().finally(() =>
                      setConfirmFinalizar(false)
                    );
                  }}
                >
                  Sí, finalizar torneo
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={finalizandoTorneo}
                  onClick={() => setConfirmFinalizar(false)}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="te-btn-finalizar-fase"
              onClick={() => setConfirmFinalizar(true)}
            >
              Finalizar torneo
            </Button>
          )
        ) : null}
        {puedeResyncCareer ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="te-btn-finalizar-fase"
            loading={finalizandoTorneo}
            disabled={finalizandoTorneo}
            title="Completa historial Riviera faltante sin reabrir el torneo"
            onClick={() => {
              void resyncTorneoCareer();
            }}
          >
            Sincronizar historial
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="te-btn-tabla-general"
          onClick={() => {
            setTorneoExpressGeneralBack(
              torneoId,
              `/torneo-express/${torneoId}/gestionar`
            );
            navigateTorneoExpress(`/torneo-express/${torneoId}/general`);
          }}
        >
          Ver tabla general
        </Button>
        {renderProgramarEliminatoria()}
        {renderReiniciarFase()}
      </ActionBar>
      {showNotifPanel && (
        <TorneoExpressNotificacionesPanel torneoExpressId={torneoId} />
      )}
    </div>
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      if (primaryCopyTimerRef.current != null) {
        window.clearTimeout(primaryCopyTimerRef.current);
      }
    };
  }, []);

  const showActionToast = (
    message: string,
    type: "success" | "error"
  ) => {
    setActionToast({ message, type });
    window.setTimeout(() => setActionToast(null), 4500);
  };

  const copyLink = async (url: string) => {
    const ok = await copyToClipboard(url);
    setCopyMsg(ok ? "Enlace copiado" : "No se pudo copiar");
    if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyMsg(""), 2000);
  };

  const copyPrimaryLink = async (url: string) => {
    const ok = await copyToClipboard(url);
    if (ok) {
      setPrimaryCopied(true);
      if (primaryCopyTimerRef.current != null) {
        window.clearTimeout(primaryCopyTimerRef.current);
      }
      primaryCopyTimerRef.current = window.setTimeout(
        () => setPrimaryCopied(false),
        2000
      );
      setCopyMsg("Enlace de Vista para jugadores copiado");
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyMsg(""), 2000);
    } else {
      setCopyMsg("No se pudo copiar");
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyMsg(""), 2000);
    }
  };

  if (loading && !bundle) {
    return (
      <TePageShell className="te-gestion-page">
        <p>Cargando torneo…</p>
      </TePageShell>
    );
  }

  if (!bundle) {
    return (
      <TePageShell className="te-gestion-page">
        <p className="te-error">
          {error ?? "Torneo no encontrado."}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigateTorneoExpress("/torneo-express")}
        >
          Volver a todos los torneos
        </Button>
      </TePageShell>
    );
  }

  const mostrarEliminatoria = enEliminatoria && vista === "eliminatoria";
  const stickyActionLabel = isMobile && teNextAction ? teNextAction.label : null;
  const parentEventoId = bundle.torneo.evento_id?.trim() || null;
  const isStandalone = !parentEventoId;
  const categoriaLabel = formatTorneoExpressCategoria(bundle.torneo.categoria);
  const headerTitle = isStandalone
    ? bundle.torneo.nombre
    : categoriaLabel || bundle.torneo.nombre;
  const headerEventName =
    !isStandalone &&
    categoriaLabel &&
    categoriaLabel !== bundle.torneo.nombre
      ? bundle.torneo.nombre
      : null;
  const hasBanner = Boolean(bundle.torneo.banner_url?.trim());
  const backHref = parentEventoId
    ? `/torneo-express/evento/${parentEventoId}`
    : "/torneo-express/lista";
  const backLabel = parentEventoId
    ? "← Volver a categorías del evento"
    : "← Volver a Torneos Express";
  const allPartidosForSchedule = Object.values(bundle.partidosPorGrupo).flat();
  const displayEstado = resolveTorneoExpressDisplayEstado({
    estado: bundle.torneo.estado,
    earliestProgramadoEn:
      earliestProgramadoEnFromPartidos(allPartidosForSchedule),
  });

  const vistaJugadoresUrl = publicJugadoresUrl(torneoId);

  const publicLinks = (
    <div
      className="te-public-links-compact"
      role="group"
      aria-label="Enlaces públicos"
    >
      <div className="te-public-links-compact__head">
        <div className="te-public-links-compact__heading">
          <p className="te-public-links-compact__label">Enlaces públicos</p>
          <p className="te-public-links-compact__hint">
            Comparte <strong>Vista para jugadores</strong> en WhatsApp para que
            todos vean el flyer, las parejas y sus grupos.
          </p>
        </div>
        {isStandalone ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="te-banner-trigger-btn"
            onClick={() => setBannerModalOpen(true)}
          >
            <TablerIcon name={hasBanner ? "photo" : "photo-up"} size={15} />
            <span>
              {hasBanner ? "Editar banner / flyer" : "Banner / Flyer del evento"}
            </span>
          </Button>
        ) : null}
      </div>
      <div className="te-public-links-compact__row">
        <div className="te-public-link-primary">
          <a
            href={vistaJugadoresUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="te-public-link-primary__open"
          >
            <TablerIcon name="users" size={16} />
            <span className="te-public-link-primary__title">
              Vista para jugadores
            </span>
            <span className="te-public-link-primary__tag">Principal</span>
          </a>
          <span className="te-public-link-primary__sep" aria-hidden="true" />
          <button
            type="button"
            className={`te-public-link-primary__copy${
              primaryCopied ? " is-copied" : ""
            }`}
            aria-label="Copiar enlace de Vista para jugadores"
            onClick={() => void copyPrimaryLink(vistaJugadoresUrl)}
          >
            <TablerIcon name={primaryCopied ? "check" : "copy"} size={15} />
            <span>{primaryCopied ? "✓ Copiado" : "Copiar enlace"}</span>
          </button>
        </div>
        {enEliminatoria ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="te-public-link-btn"
            onClick={() => copyLink(publicEliminatoriaUrl(torneoId))}
          >
            <span className="te-public-link-btn__icon" aria-hidden>
              ⎘
            </span>
            <span className="te-public-link-btn__text">Cuadro eliminatorio</span>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="te-public-link-btn"
          onClick={() => copyLink(publicGeneralUrl(torneoId))}
        >
          <span className="te-public-link-btn__icon" aria-hidden>
            ⎘
          </span>
          <span className="te-public-link-btn__text">Tabla general</span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="te-public-link-btn"
          onClick={() => copyLink(publicEnVivoUrl(torneoId))}
        >
          <span className="te-public-link-btn__icon" aria-hidden>
            ⎘
          </span>
          <span className="te-public-link-btn__text">Pantalla de canchas</span>
        </Button>
        {grupo && !mostrarEliminatoria ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="te-public-link-btn"
            onClick={() => copyLink(publicGrupoUrl(torneoId, grupo.id))}
          >
            <span className="te-public-link-btn__icon" aria-hidden>
              ⎘
            </span>
            <span className="te-public-link-btn__text">Grupo activo</span>
          </Button>
        ) : null}
      </div>
      <span
        className="te-copy-ok"
        role="status"
        aria-live="polite"
      >
        {copyMsg}
      </span>
    </div>
  );

  return (
    <TePageShell
      className={`te-gestion-page${
        stickyActionLabel ? " has-mobile-sticky-action" : ""
      }`}
    >
      <ActionBar className="te-gestion-back-toolbar riviera-back-toolbar">
        <Button
          type="button"
          variant="back"
          onClick={() => navigateTorneoExpress(backHref)}
        >
          {backLabel}
        </Button>
      </ActionBar>

      {isMobile ? (
        <div className="mode-mobile-shell mode-mobile-shell--tabbed te-mobile-shell">
          <ModeEventHeader
            eyebrow={modeEyebrow}
            title={headerTitle}
            modality={[
              isStandalone ? categoriaLabel : headerEventName,
              fasePill,
            ]
              .filter(Boolean)
              .join(" · ")}
            statusLabel={teStatus.label}
            statusVariant={teStatus.variant}
            summary={teSummary}
            nextActionLabel={teNextAction?.label}
            onNextAction={
              teNextAction
                ? () => setMobileTab(teNextAction.tabId)
                : undefined
            }
          />
          <ModeSectionTabs
            tabs={teMobileTabs}
            activeId={mobileTab}
            onChange={(id) => setMobileTab(id as TeMobileTabId)}
            ariaLabel="Secciones del torneo express"
          />

          <ModeSectionPanel id="resumen" activeId={mobileTab}>
            {publicLinks}
            {error ? <p className="te-error">{error}</p> : null}
            {actionToast ? (
              <div
                className={`te-gestion-toast te-gestion-toast--${actionToast.type}`}
                role="status"
                aria-live="polite"
              >
                {actionToast.message}
              </div>
            ) : null}
          </ModeSectionPanel>

          <ModeSectionPanel id="grupos" activeId={mobileTab}>
            <div className="torneo-express-card te-grupos-card te-gestion-card">
              <h2 className="te-grupos-card__title te-label-section">Grupos</h2>
              {renderGrupoSelector()}
              {grupo ? (
                <>
                  <h3 className="te-grupos-card__active-name te-label-section">
                    {grupo.nombre}
                  </h3>
                  <p className="te-grupos-card__standings-hint">
                    Se actualiza sola al guardar resultados en los partidos.
                  </p>
                  <TablaGrupo
                    rows={standingsByGrupo[grupo.id] ?? []}
                    scoringHelpVariant="express"
                    clasificacionModo={bundle?.clasificacion_modo}
                  />
                </>
              ) : (
                <EmptyState
                  title="Sin grupos"
                  description="Todavía no hay grupos en este torneo."
                />
              )}
            </div>
          </ModeSectionPanel>

          <ModeSectionPanel id="partidos" activeId={mobileTab}>
            <div className="torneo-express-card te-grupos-card te-gestion-card">
              {renderGrupoSelector()}
              {renderPartidosBlock()}
            </div>
          </ModeSectionPanel>

          <ModeSectionPanel id="eliminacion" activeId={mobileTab}>
            {enEliminatoria ? (
              <GestionEliminatoria
                bundle={bundle}
                labelMap={eliminatoriaLabelMap}
                editable={faseTorneo === "eliminatoria"}
                savingEliminatoriaId={savingEliminatoriaId}
                savingEliminatoriaCanchaId={savingEliminatoriaCanchaId}
                savingEliminatoriaProgramadoId={savingEliminatoriaProgramadoId}
                savingEliminatoriaReprogramacion={savingReprogramacion}
                courtCheckScope={courtCheckScope}
                onSaveResultado={saveEliminatoriaResultado}
                onMoverLado={moverPartidoAlOtroLado}
                onSaveProgramacion={saveEliminatoriaProgramacion}
                onRescheduleRonda={rescheduleEliminatoriaRonda}
                onRescheduleToast={showActionToast}
              />
            ) : (
              <EmptyState
                title="Eliminatoria pendiente"
                description="Finaliza la fase de grupos para configurar el cuadro eliminatorio."
              />
            )}
          </ModeSectionPanel>

          <ModeSectionPanel id="configuracion" activeId={mobileTab}>
            {renderConfigActions()}
          </ModeSectionPanel>

          {stickyActionLabel ? (
            <MobileStickyActionFooter>
              <Button
                type="button"
                variant="primary"
                onClick={() => {
                  if (!teNextAction) return;
                  if (
                    teNextAction.label === "Finalizar fase" ||
                    (teNextAction.label === "Finalizar torneo" &&
                      !confirmFinalizar)
                  ) {
                    if (teNextAction.label === "Finalizar fase") {
                      setBracketOpen(true);
                    } else {
                      setConfirmFinalizar(true);
                    }
                    setMobileTab("configuracion");
                    return;
                  }
                  setMobileTab(teNextAction.tabId);
                }}
              >
                {stickyActionLabel}
              </Button>
            </MobileStickyActionFooter>
          ) : null}
        </div>
      ) : (
        <>
      <header className="te-header te-gestion-header rv-mode-header">
        {modeEyebrow ? (
          <p className="rv-mode-header__eyebrow te-gestion-header__eyebrow">
            {modeEyebrow}
          </p>
        ) : null}
        <div className="te-gestion-header__brand">
          <h1 className="te-title te-gestion-title">{headerTitle}</h1>
          {headerEventName ? (
            <p className="te-gestion-header__event">{headerEventName}</p>
          ) : null}
          <div className="te-gestion-header__pills">
            {isStandalone && categoriaLabel ? (
              <Badge variant="scheduled" className="te-categoria-pill te-categoria-pill--neutral">
                {categoriaLabel}
              </Badge>
            ) : null}
            {fasePill ? (
              <Badge variant="scheduled" className="te-gestion-fase-pill">
                {fasePill}
              </Badge>
            ) : null}
            <Badge
              variant={torneoEstadoBadgeVariant(displayEstado)}
              className="te-gestion-estado-pill"
            >
              {torneoExpressEstadoLabel(displayEstado)}
            </Badge>
          </div>
        </div>
        <ActionBar className="te-header__actions te-gestion-header__actions">
          {faseTorneo === "grupos" && bundle.torneo.estado !== "finalizado" ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="te-btn-finalizar-fase te-btn-fase-cta"
              disabled={!allGruposCompletos}
              title={
                allGruposCompletos
                  ? undefined
                  : "Faltan resultados. Termina los partidos de grupos para finalizar la fase."
              }
              onClick={() => {
                if (!allGruposCompletos) return;
                setBracketOpen(true);
              }}
            >
              Finalizar fase
              <span className="te-btn-fase-cta__arrow" aria-hidden>
                →
              </span>
            </Button>
          ) : null}
          {puedeReanudarEliminatoria ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="te-btn-finalizar-fase"
              loading={reabriendoTorneo}
              disabled={reabriendoTorneo}
              onClick={() => {
                void reabrirTorneoEliminatoria();
              }}
            >
              Reanudar eliminatoria
            </Button>
          ) : null}
          {puedeReiniciarEliminatoria ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              className="te-btn-finalizar-fase"
              disabled={reiniciandoEliminatoria}
              onClick={() => setResetElimOpen(true)}
            >
              <span className="te-btn-icon" aria-hidden>
                ↻
              </span>
              Reiniciar eliminatoria
            </Button>
          ) : null}
          {puedeFinalizarTorneo ? (
            confirmFinalizar ? (
              <div className="te-gestion-finalizar-confirm">
                <p className="te-gestion-finalizar-confirm__text">
                  ¿Confirmas que el torneo ha terminado? Esta acción no se puede
                  deshacer.
                </p>
                <div className="te-gestion-finalizar-confirm__actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={finalizandoTorneo}
                    disabled={finalizandoTorneo}
                    onClick={() => {
                      void finalizarTorneoEliminatoria().finally(() =>
                        setConfirmFinalizar(false)
                      );
                    }}
                  >
                    Sí, finalizar torneo
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={finalizandoTorneo}
                    onClick={() => setConfirmFinalizar(false)}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="te-btn-finalizar-fase"
                onClick={() => setConfirmFinalizar(true)}
              >
                Finalizar torneo
              </Button>
            )
          ) : null}
          {puedeResyncCareer ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="te-btn-finalizar-fase"
              loading={finalizandoTorneo}
              disabled={finalizandoTorneo}
              title="Completa historial Riviera faltante sin reabrir el torneo"
              onClick={() => {
                void resyncTorneoCareer();
              }}
            >
              Sincronizar historial
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="te-btn-tabla-general"
            onClick={() => {
              setTorneoExpressGeneralBack(
                torneoId,
                `/torneo-express/${torneoId}/gestionar`
              );
              navigateTorneoExpress(`/torneo-express/${torneoId}/general`);
            }}
          >
            Ver tabla general
          </Button>
          {renderProgramarEliminatoria()}
          {renderReiniciarFase()}
        </ActionBar>
      </header>

      {publicLinks}

      {error && <p className="te-error">{error}</p>}

      {actionToast ? (
        <div
          className={`te-gestion-toast te-gestion-toast--${actionToast.type}`}
          role="status"
          aria-live="polite"
        >
          {actionToast.message}
        </div>
      ) : null}

      {enEliminatoria ? (
        <div
          className="te-grupos-card__tabs te-gestion-vista-tabs"
          role="tablist"
          aria-label="Vista del torneo"
        >
          <button
            type="button"
            role="tab"
            aria-selected={vista === "grupos"}
            className={`te-grupos-tab${
              vista === "grupos" ? " te-grupos-tab--active" : ""
            }`}
            onClick={() => setVista("grupos")}
          >
            Fase de grupos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={vista === "eliminatoria"}
            className={`te-grupos-tab${
              vista === "eliminatoria" ? " te-grupos-tab--active" : ""
            }`}
            onClick={() => setVista("eliminatoria")}
          >
            Eliminatoria
          </button>
        </div>
      ) : null}

      {mostrarEliminatoria ? (
        <GestionEliminatoria
          bundle={bundle}
          labelMap={eliminatoriaLabelMap}
          editable={faseTorneo === "eliminatoria"}
          savingEliminatoriaId={savingEliminatoriaId}
          savingEliminatoriaCanchaId={savingEliminatoriaCanchaId}
          savingEliminatoriaProgramadoId={savingEliminatoriaProgramadoId}
          savingEliminatoriaReprogramacion={savingReprogramacion}
          courtCheckScope={courtCheckScope}
          onSaveResultado={saveEliminatoriaResultado}
          onMoverLado={moverPartidoAlOtroLado}
          onSaveProgramacion={saveEliminatoriaProgramacion}
          onRescheduleRonda={rescheduleEliminatoriaRonda}
          onRescheduleToast={showActionToast}
        />
      ) : (
        <div className="torneo-express-card te-grupos-card te-gestion-card te-gestion-card--ops">
          <h2 className="te-grupos-card__title te-label-section">Grupos</h2>
          <div
            className="te-grupos-card__tabs"
            role="tablist"
            aria-label="Seleccionar grupo"
          >
            {bundle.grupos.map((g) => (
              <div key={g.id} className="te-grupos-tab-item">
                {editingGrupoId === g.id ? (
                  <div
                    className="te-grupos-tab-edit"
                    role="group"
                    aria-label={`Renombrar ${g.nombre}`}
                  >
                    <input
                      type="text"
                      className="te-grupos-tab-edit__input"
                      value={draftGrupoNombre}
                      onChange={(e) => setDraftGrupoNombre(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void commitEditGrupo(g.id);
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          cancelEditGrupo();
                        }
                      }}
                      disabled={savingGrupoNombreId === g.id}
                      maxLength={80}
                      autoFocus
                      aria-label="Nuevo nombre del grupo"
                    />
                    <button
                      type="button"
                      className="te-grupos-tab-edit__btn te-grupos-tab-edit__btn--ok"
                      onClick={() => void commitEditGrupo(g.id)}
                      disabled={savingGrupoNombreId === g.id}
                      aria-label="Guardar nombre"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      className="te-grupos-tab-edit__btn"
                      onClick={cancelEditGrupo}
                      disabled={savingGrupoNombreId === g.id}
                      aria-label="Cancelar"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <div
                    className={`te-grupos-tab-item__row${
                      g.id === grupoId ? " te-grupos-tab-item__row--active" : ""
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={g.id === grupoId}
                      className={`te-grupos-tab${
                        g.id === grupoId ? " te-grupos-tab--active" : ""
                      }`}
                      onClick={() => setActiveGrupoId(g.id)}
                    >
                      <GrupoBadge nombre={g.nombre} orden={g.orden} />
                    </button>
                    <button
                      type="button"
                      className="te-grupos-tab__edit"
                      onClick={() => startEditGrupo(g)}
                      aria-label={`Renombrar ${g.nombre}`}
                      title="Renombrar grupo"
                    >
                      <TablerIcon name="pencil" size={14} aria-hidden={false} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {grupo && (
            <div className="te-grupos-card__body te-gestion-layout te-gestion-layout--stack">
              <section className="te-gestion-layout__partidos">
                <div className="te-gestion-section-head">
                  <div>
                    <h3 className="te-grupos-card__partidos-title te-label-section">
                      Partidos del grupo
                    </h3>
                    <p className="te-grupos-card__partidos-hint">
                      Captura resultados, horarios y canchas de cada juego.
                      También puedes reprogramar todos los partidos pendientes.
                    </p>
                  </div>
                  {renderPartidosTools()}
                </div>
                {faseTorneo !== "grupos" ? (
                  <p className="te-partidos-migration-hint" role="status">
                    La eliminatoria ya fue generada. Para corregir resultados de
                    grupos primero debes reiniciar la fase eliminatoria.
                    {/* TODO(transaccional): reiniciar eliminatoria + reabrir
                        edición de grupos de forma atómica. Archivos:
                        torneoExpressService.ts (resetEliminatoriaTorneoExpress),
                        GestionGrupos.tsx, TorneoExpressResetEliminatoriaModal.tsx.
                        Campos: fase_torneo, fase_eliminacion, bracket_slots,
                        torneo_express_eliminatoria_partidos. */}
                  </p>
                ) : null}
                {(!partidosOrdenDisponible ||
                  !partidosCanchaDisponible ||
                  !partidosProgramadoDisponible) && (
                  <div className="te-partidos-migration-hint" role="alert">
                    <p>
                      Faltan columnas en Supabase para{" "}
                      {[
                        !partidosOrdenDisponible && "orden",
                        !partidosCanchaDisponible && "cancha",
                        !partidosProgramadoDisponible && "programado_en",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      .
                    </p>
                    <p className="te-partidos-migration-hint__sql">
                      Revisa el esquema de <strong>torneo_express_partidos</strong> en
                      Supabase y recarga.
                    </p>
                  </div>
                )}
                <PartidosGrupo
                  partidos={bundle.partidosPorGrupo[grupo.id] ?? []}
                  parejas={bundle.parejasPorGrupo[grupo.id] ?? []}
                  partidosCourtCheckScope={courtCheckScope}
                  editable={faseTorneo === "grupos"}
                  allowReorder={partidosOrdenDisponible}
                  canchaEditable={partidosCanchaDisponible}
                  horarioEditable={partidosProgramadoDisponible}
                  partidoFormato={bundle.partido_formato}
                  savingPartidoId={savingPartidoId}
                  savingCanchaId={savingCanchaId}
                  savingProgramadoId={savingProgramadoId}
                  savingOrden={savingOrden}
                  onSaveResultado={
                    faseTorneo === "grupos" ? saveResultado : undefined
                  }
                  onResetResultado={
                    faseTorneo === "grupos" ? resetResultado : undefined
                  }
                  onSaveProgramacion={
                    faseTorneo === "grupos" &&
                    partidosCanchaDisponible &&
                    partidosProgramadoDisponible
                      ? saveProgramacion
                      : undefined
                  }
                  onSaveOrden={
                    faseTorneo === "grupos" && partidosOrdenDisponible
                      ? saveOrden
                      : undefined
                  }
                  onDefineVirtualPair={
                    canDefineVirtualPair
                      ? (parejaId, label) => setVirtualSlot({ parejaId, label })
                      : undefined
                  }
                />
              </section>

              <section className="te-gestion-layout__standings">
                <div className="te-gestion-section-head">
                  <h3 className="te-grupos-card__standings-title te-label-section">
                    Clasificación
                  </h3>
                  <p className="te-grupos-card__standings-hint">
                    Se actualiza sola al guardar resultados en los partidos.
                  </p>
                </div>
                <TablaGrupo
                  rows={standingsByGrupo[grupo.id] ?? []}
                  scoringHelpVariant="express"
                  clasificacionModo={bundle.clasificacion_modo}
                />
              </section>
            </div>
          )}
        </div>
      )}

      {showNotifPanel && (
        <TorneoExpressNotificacionesPanel torneoExpressId={torneoId} />
      )}
        </>
      )}

      <TorneoExpressResetEliminatoriaModal
        open={resetElimOpen}
        resetting={reiniciandoEliminatoria}
        onCancel={() => setResetElimOpen(false)}
        onConfirm={() => {
          void resetEliminatoriaTorneo()
            .then(() => {
              setResetElimOpen(false);
              setVista("grupos");
              setConfirmFinalizar(false);
              setBracketOpen(true);
              showActionToast(
                "Eliminatoria reiniciada. Puedes configurarla de nuevo.",
                "success"
              );
            })
            .catch(() => {
              showActionToast(
                "Error al reiniciar. Intenta de nuevo.",
                "error"
              );
            });
        }}
      />

      <TorneoExpressBracketModal
        torneoId={torneoId}
        torneoNombre={bundle.torneo.nombre}
        open={bracketOpen}
        onClose={() => setBracketOpen(false)}
        onConfirmed={() => {
          setBracketOpen(false);
          setVista("eliminatoria");
          void reload();
          showActionToast(
            "Eliminatoria confirmada. Los avisos por email se envían automáticamente.",
            "success"
          );
        }}
      />

      {pairsOpen && bundle ? (
        <CambiarParejasGrupoModal
          open
          torneoId={torneoId}
          grupos={bundle.grupos}
          parejasPorGrupo={bundle.parejasPorGrupo}
          partidosPorGrupo={bundle.partidosPorGrupo}
          onClose={() => setPairsOpen(false)}
          onSaved={async () => {
            await reload({ silent: true });
            showActionToast("Parejas de grupo actualizadas.", "success");
          }}
        />
      ) : null}

      {newGroupOpen && bundle && user?.id ? (
        <NuevoGrupoModal
          open
          torneoId={torneoId}
          sourceTournamentId={bundle.torneo.source_tournament_id}
          userId={user.id}
          grupos={bundle.grupos}
          parejasPorGrupo={bundle.parejasPorGrupo}
          partidosPorGrupo={bundle.partidosPorGrupo}
          occupiedPlayerIds={occupiedPlayerIds}
          onClose={() => setNewGroupOpen(false)}
          onCreated={async (message) => {
            await reload({ silent: true });
            showActionToast(message, "success");
          }}
        />
      ) : null}

      {playerChangeOpen && bundle && user?.id ? (
        <CambiarJugadorParejaModal
          open
          userId={user.id}
          grupos={bundle.grupos}
          parejasPorGrupo={bundle.parejasPorGrupo}
          occupiedPlayerIds={occupiedPlayerIds}
          onClose={() => setPlayerChangeOpen(false)}
          onChanged={async (message) => {
            await reload({ silent: true });
            showActionToast(message, "success");
          }}
          onStale={() => reload({ silent: true })}
        />
      ) : null}

      {virtualSlot && user?.id ? (
        <DefinirParejaVirtualModal
          open
          torneoId={torneoId}
          parejaId={virtualSlot.parejaId}
          label={virtualSlot.label}
          userId={user.id}
          occupiedPlayerIds={occupiedPlayerIds}
          onClose={() => setVirtualSlot(null)}
          onResolved={(display) => {
            setVirtualSlot(null);
            void reload();
            showActionToast(`${display} ya ocupa esa plaza.`, "success");
          }}
        />
      ) : null}

      {grupo && programarMode ? (
        <TeProgramarGrupoModal
          open
          mode={programarMode}
          grupoId={grupo.id}
          grupoVersion={typeof grupo.version === "number" ? grupo.version : null}
          partidos={bundle.partidosPorGrupo[grupo.id] ?? []}
          parejas={bundle.parejasPorGrupo[grupo.id] ?? []}
          occupied={occupiedForGroupSchedule}
          onClose={() => setProgramarMode(null)}
          onReload={() => {
            void reload();
          }}
          onApplied={(changed) => {
            setProgramarMode(null);
            void reload();
            showActionToast(
              changed === 0
                ? "La programación ya estaba así."
                : `Programación actualizada en ${changed} partido${changed === 1 ? "" : "s"}.`,
              "success"
            );
          }}
        />
      ) : null}

      <TeReprogramarProgramacionModal
        open={reprogramOpen}
        saving={savingReprogramacion}
        bundle={bundle}
        occupiedCourtSlots={occupiedForGruposReschedule}
        onCancel={() => setReprogramOpen(false)}
        onConfirm={(schedule) => {
          void rescheduleGruposProgramacion(schedule)
            .then((result) => {
              setReprogramOpen(false);
              const placed =
                result.scheduled === 1
                  ? "1 partido"
                  : `${result.scheduled} partidos`;
              const pending =
                result.unscheduled > 0
                  ? ` ${result.unscheduled} quedan por programar.`
                  : "";
              showActionToast(
                `Programación actualizada en ${placed}.${pending}`,
                "success"
              );
            })
            .catch((e) => {
              showActionToast(
                e instanceof Error
                  ? e.message
                  : "No se pudo aplicar la programación. Revisa los datos.",
                "error"
              );
            });
        }}
      />

      <Modal
        open={bannerModalOpen}
        onClose={() => setBannerModalOpen(false)}
        title="Banner / Flyer del evento"
        size="lg"
      >
        <TorneoExpressBannerManager
          torneoId={torneoId}
          torneoNombre={bundle.torneo.nombre}
          initialBannerUrl={bundle.torneo.banner_url ?? null}
          initialBannerFit={bundle.torneo.banner_fit ?? null}
          initialBannerPositionY={bundle.torneo.banner_position_y ?? 50}
          onClose={() => setBannerModalOpen(false)}
          onSaved={({ removed }) => {
            setBannerModalOpen(false);
            void reload({ silent: true });
            showActionToast(
              removed
                ? "Banner eliminado del torneo."
                : "Banner guardado y publicado.",
              "success"
            );
          }}
        />
      </Modal>

      {elimPlanOpen ? (
        <TeEliminatoriaPlanModal
          open={elimPlanOpen}
          torneo={bundle.torneo}
          onClose={() => setElimPlanOpen(false)}
          onSaved={() => {
            setElimPlanOpen(false);
            void reload({ silent: true });
            showActionToast("Eliminatoria programada.", "success");
          }}
        />
      ) : null}

    </TePageShell>
  );
};
