import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GAME_MODES, type GameModeId } from "../home/gameModesConfig";
import {
  bulkUpdateJugadoresAdminControlsForOrganizer,
  createJugadorForAdmin,
  fetchOrganizadorAccountSettings,
  listJugadoresForAdmin,
  removeJugadorForAdmin,
  updateJugadorAdminControlsForOrganizer,
  upsertOrganizadorAccountSettings,
  type AdminJugadorRow,
} from "../../lib/admin/accountControls";
import { GAME_MODE_LABELS } from "../../lib/admin/organizadorGameModes";
import { getOfficialRankingsPageUrl } from "../../lib/rivieraOfficialSite";
import { listPremiumManifestOptions } from "../../club-experience/manifestRegistry";
import type { RivieraJugadorCategoria } from "../../lib/rivieraJugadores/types";
import {
  EMAIL_INVALID_MESSAGE,
  EMAIL_REQUIRED_MESSAGE,
  isValidEmailFormat,
  normalizeEmailInput,
} from "../../lib/rivieraJugadores/emailValidation";
import { GrantPlayerAccessModal } from "./GrantPlayerAccessModal";
import { PlayerAccessListModal } from "./PlayerAccessListModal";
import { PublishSelectedPlayersModal } from "./PublishSelectedPlayersModal";
import { UnpublishSelectedPlayersModal } from "./UnpublishSelectedPlayersModal";
import {
  classifyJugadorForPublication,
  classifySelectedForPublication,
  classifySelectedForUnpublication,
  controlPublicacionOficial,
  isAccionableEnModoPublicacion,
  mensajePublicacionIndividual,
  mensajePublicacionMasiva,
  reconcilePublicacionLote,
  reconcileRetiroPublicacionLote,
  type PublicacionLoteIntento,
  type PublicacionLoteResumen,
  type PublicacionSeleccionItem,
  type RetiroLoteIntento,
  type RetiroLoteResumen,
  type RetiroSeleccionItem,
} from "../../lib/admin/publicacionOficial";
import {
  fetchMembershipTiers,
  matchesMembershipFilter,
  membershipSegmentCsv,
  MEMBERSHIP_FILTERS,
  MEMBERSHIP_TIER_LABELS,
  type MembershipFilter,
  type MembershipTier,
} from "../../lib/admin/membershipSegment";
import "./AccountControlsPanel.css";

const PlayerMembershipModal = React.lazy(() => import("./PlayerMembershipModal"));

interface AccountControlsPanelProps {
  organizadorId: string;
  accountLabel: string;
  layout?: "modal" | "page";
  sectionFilter?: "all" | "configuracion" | "jugadores" | "personalizacion";
  onSaved?: () => void;
}

const CATEGORIAS: RivieraJugadorCategoria[] = [
  "open",
  "1ra_fuerza",
  "2da_fuerza",
  "3ra_fuerza",
  "4ta_fuerza",
  "5ta_fuerza",
  "6ta_fuerza",
];

const PREMIUM_MANIFEST_OPTIONS = listPremiumManifestOptions();
const DEFAULT_PREMIUM_MANIFEST_KEY =
  PREMIUM_MANIFEST_OPTIONS[0]?.key ?? "hack-padel";

export const AccountControlsPanel: React.FC<AccountControlsPanelProps> = ({
  organizadorId,
  accountLabel,
  layout = "modal",
  sectionFilter = "all",
  onSaved,
}) => {
  const [modes, setModes] = useState<Record<GameModeId, boolean> | null>(null);
  const [permiteAjustePuntos, setPermiteAjustePuntos] = useState(true);
  const [premiumBrandingEnabled, setPremiumBrandingEnabled] = useState(false);
  const [brandingKey, setBrandingKey] = useState<string>(DEFAULT_PREMIUM_MANIFEST_KEY);
  const [jugadores, setJugadores] = useState<AdminJugadorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingModes, setSavingModes] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newNombre, setNewNombre] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newCategoria, setNewCategoria] =
    useState<RivieraJugadorCategoria>("3ra_fuerza");
  const [addingJugador, setAddingJugador] = useState(false);
  const [busyJugadorId, setBusyJugadorId] = useState<string | null>(null);
  const [playerSearch, setPlayerSearch] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectionMode, setSelectionMode] = useState<"access" | "publish">("access");
  const [selectedJugadorIds, setSelectedJugadorIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedPublishIds, setSelectedPublishIds] = useState<Set<string>>(
    () => new Set()
  );
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [publishSelectedModalOpen, setPublishSelectedModalOpen] = useState(false);
  const [publishingSelected, setPublishingSelected] = useState(false);
  const [publishBatchSummary, setPublishBatchSummary] =
    useState<PublicacionLoteResumen | null>(null);
  const publishingSelectedRef = useRef(false);
  const [unpublishSelectedModalOpen, setUnpublishSelectedModalOpen] =
    useState(false);
  const [unpublishingSelected, setUnpublishingSelected] = useState(false);
  const [unpublishBatchSummary, setUnpublishBatchSummary] =
    useState<RetiroLoteResumen | null>(null);
  const unpublishingSelectedRef = useRef(false);
  const [accessListJugador, setAccessListJugador] = useState<AdminJugadorRow | null>(
    null
  );

  const [membershipTiers, setMembershipTiers] =
    useState<Record<string, MembershipTier> | null>(null);
  const [membershipFilter, setMembershipFilter] =
    useState<MembershipFilter>("all");
  const [membershipJugador, setMembershipJugador] =
    useState<AdminJugadorRow | null>(null);
  const rivieraIdsKey = useMemo(
    () =>
      jugadores
        .map((j) => j.publicacion?.rivieraId)
        .filter(Boolean)
        .sort()
        .join(","),
    [jugadores]
  );
  const loadMembershipTiers = useCallback(async () => {
    if (!rivieraIdsKey) {
      setMembershipTiers(null);
      return;
    }
    try {
      setMembershipTiers(await fetchMembershipTiers(rivieraIdsKey.split(",")));
    } catch {
      setMembershipTiers(null);
    }
  }, [rivieraIdsKey]);
  useEffect(() => {
    if (sectionFilter !== "all" && sectionFilter !== "jugadores") return;
    void loadMembershipTiers();
  }, [loadMembershipTiers, sectionFilter]);
  const tierOfJugador = useCallback(
    (j: AdminJugadorRow): MembershipTier =>
      (j.publicacion?.rivieraId && membershipTiers?.[j.publicacion.rivieraId]) ||
      "NONE",
    [membershipTiers]
  );

  const jugadoresFiltrados = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    return jugadores.filter((j) => {
      if (
        membershipTiers &&
        !matchesMembershipFilter(tierOfJugador(j), membershipFilter)
      )
        return false;
      if (!q) return true;
      const blob = `${j.nombre ?? ""} ${j.publicacion?.rivieraId ?? ""}`.toLowerCase();
      return blob.includes(q);
    });
  }, [jugadores, playerSearch, membershipTiers, membershipFilter, tierOfJugador]);

  const segmentRows = useMemo(
    () =>
      jugadoresFiltrados
        .filter((j) => j.publicacion?.rivieraId)
        .map((j) => ({
          rivieraId: j.publicacion.rivieraId as string,
          tier: tierOfJugador(j),
        })),
    [jugadoresFiltrados, tierOfJugador]
  );

  const copySegmentRivieraIds = async () => {
    try {
      await navigator.clipboard.writeText(
        segmentRows.map((r) => r.rivieraId).join("\n")
      );
      setNotice(`${segmentRows.length} Riviera ID copiados`);
    } catch {
      setError("No se pudo copiar al portapapeles");
    }
  };

  const exportSegmentCsv = () => {
    const url = URL.createObjectURL(
      new Blob([membershipSegmentCsv(segmentRows)], { type: "text/csv" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `riviera-ids-${membershipFilter.toLowerCase()}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const jugadoresEditables = useMemo(
    () => jugadoresFiltrados.filter((j) => j.estado !== "archivado"),
    [jugadoresFiltrados]
  );

  const publicoBulk = useMemo(() => {
    const n = jugadoresEditables.length;
    if (n === 0) return { all: false, some: false, count: 0 };
    const on = jugadoresEditables.filter((j) => j.publicacion.publicadoGlobal).length;
    return { all: on === n, some: on > 0 && on < n, count: on };
  }, [jugadoresEditables]);

  const visibleJugadorIds = useMemo(
    () => jugadoresFiltrados.map((j) => j.id),
    [jugadoresFiltrados]
  );

  const selectionBulk = useMemo(() => {
    const isPublish = selectionMode === "publish";
    const targetIds = isPublish
      ? jugadoresFiltrados
          .filter((j) => isAccionableEnModoPublicacion(j, organizadorId))
          .map((j) => j.id)
      : visibleJugadorIds;
    const activeSet = isPublish ? selectedPublishIds : selectedJugadorIds;
    const selectedVisible = targetIds.filter((id) => activeSet.has(id));
    const n = targetIds.length;
    if (n === 0) {
      return { all: false, some: false, count: 0, targetIds };
    }
    const on = selectedVisible.length;
    return {
      all: on === n,
      some: on > 0 && on < n,
      count: on,
      targetIds,
    };
  }, [
    jugadoresFiltrados,
    organizadorId,
    selectionMode,
    visibleJugadorIds,
    selectedJugadorIds,
    selectedPublishIds,
  ]);

  const selectedJugadoresForGrant = useMemo(
    () => jugadores.filter((j) => selectedJugadorIds.has(j.id)),
    [jugadores, selectedJugadorIds]
  );

  const publishSelectionPlan = useMemo(
    () =>
      classifySelectedForPublication(
        jugadores,
        selectedPublishIds,
        new Set(visibleJugadorIds)
      ),
    [jugadores, selectedPublishIds, visibleJugadorIds]
  );

  const unpublishSelectionPlan = useMemo(
    () =>
      classifySelectedForUnpublication(
        jugadores,
        selectedPublishIds,
        new Set(visibleJugadorIds),
        organizadorId
      ),
    [jugadores, selectedPublishIds, visibleJugadorIds, organizadorId]
  );

  useEffect(() => {
    const accionableSet = new Set(
      jugadores
        .filter((j) => isAccionableEnModoPublicacion(j, organizadorId))
        .map((j) => j.id)
    );
    setSelectedPublishIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (accionableSet.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [jugadores, organizadorId]);

  const toggleJugadorSelection = (jugador: AdminJugadorRow) => {
    if (selectionMode === "publish") {
      if (!isAccionableEnModoPublicacion(jugador, organizadorId)) return;
      setSelectedPublishIds((prev) => {
        const next = new Set(prev);
        if (next.has(jugador.id)) next.delete(jugador.id);
        else next.add(jugador.id);
        return next;
      });
      return;
    }
    setSelectedJugadorIds((prev) => {
      const next = new Set(prev);
      if (next.has(jugador.id)) next.delete(jugador.id);
      else next.add(jugador.id);
      return next;
    });
  };

  const setSelectionForVisible = (selected: boolean) => {
    const setter =
      selectionMode === "publish" ? setSelectedPublishIds : setSelectedJugadorIds;
    setter((prev) => {
      const next = new Set(prev);
      for (const id of selectionBulk.targetIds) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [settings, j] = await Promise.all([
        fetchOrganizadorAccountSettings(organizadorId),
        listJugadoresForAdmin(organizadorId),
      ]);
      setModes(settings.modes);
      setPermiteAjustePuntos(settings.permiteAjustePuntosManuales);
      setPremiumBrandingEnabled(settings.premiumBrandingEnabled);
      setBrandingKey(settings.brandingKey ?? DEFAULT_PREMIUM_MANIFEST_KEY);
      setJugadores(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cargar controles");
    } finally {
      setLoading(false);
    }
  }, [organizadorId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleMode = (modeId: GameModeId) => {
    if (!modes) return;
    setModes({ ...modes, [modeId]: !modes[modeId] });
  };

  const saveSettings = async () => {
    if (!modes) return;
    setSavingModes(true);
    setError("");
    setNotice("");
    try {
      const before = await fetchOrganizadorAccountSettings(organizadorId);
      await upsertOrganizadorAccountSettings(organizadorId, {
        modes,
        permiteAjustePuntosManuales: permiteAjustePuntos,
        visibleRankingOficial: before.visibleRankingOficial,
        premiumBrandingEnabled,
        brandingKey: premiumBrandingEnabled ? brandingKey : null,
      });
      setNotice(
        premiumBrandingEnabled
          ? "Configuración guardada. El upgrade visual aplica al volver a entrar en la cuenta."
          : "Configuración guardada."
      );
      onSaved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar la configuración");
    } finally {
      setSavingModes(false);
    }
  };

  const handleAddJugador = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNombre.trim()) return;
    const email = normalizeEmailInput(newEmail);
    if (!email) {
      setError(EMAIL_REQUIRED_MESSAGE);
      return;
    }
    if (!isValidEmailFormat(email)) {
      setError(EMAIL_INVALID_MESSAGE);
      return;
    }
    setAddingJugador(true);
    setError("");
    try {
      await createJugadorForAdmin(organizadorId, {
        nombre: newNombre,
        email,
        categoria: newCategoria,
      });
      setNewNombre("");
      setNewEmail("");
      setNotice(`Jugador "${newNombre.trim()}" agregado.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo agregar el jugador");
    } finally {
      setAddingJugador(false);
    }
  };

  const patchJugador = async (
    jugador: AdminJugadorRow,
    patch: Parameters<typeof updateJugadorAdminControlsForOrganizer>[2]
  ) => {
    setBusyJugadorId(jugador.id);
    setError("");
    setNotice("");
    try {
      const result = await updateJugadorAdminControlsForOrganizer(
        organizadorId,
        jugador.id,
        patch
      );
      if (result) {
        setNotice(mensajePublicacionIndividual(jugador.nombre, result));
      }
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar el jugador");
    } finally {
      setBusyJugadorId(null);
    }
  };

  const bulkPatchJugadores = async (
    patch: Parameters<typeof bulkUpdateJugadoresAdminControlsForOrganizer>[2]
  ) => {
    const ids = jugadoresEditables.map((j) => j.id);
    if (ids.length === 0) return;

    setBulkBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bulkUpdateJugadoresAdminControlsForOrganizer(
        organizadorId,
        ids,
        patch
      );
      const alcance =
        playerSearch.trim() && jugadoresFiltrados.length < jugadores.length
          ? " Sobre los jugadores visibles."
          : "";
      setNotice(
        `${mensajePublicacionMasiva(result, patch.visible_publico === true)}${alcance}`
      );
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar los jugadores");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleConfirmPublishSelected = async (
    frozenElegibles: PublicacionSeleccionItem[],
    preOmitidosCount: number
  ) => {
    if (publishingSelectedRef.current || frozenElegibles.length === 0) return;

    publishingSelectedRef.current = true;
    setPublishingSelected(true);
    setBulkBusy(true);
    setError("");
    setNotice("");
    setPublishBatchSummary(null);
    setUnpublishBatchSummary(null);

    const intentos: PublicacionLoteIntento[] = [];
    try {
      for (const item of frozenElegibles) {
        try {
          const result = await updateJugadorAdminControlsForOrganizer(
            organizadorId,
            item.jugadorId,
            { visible_publico: true }
          );
          intentos.push({ item, result });
        } catch (err) {
          intentos.push({
            item,
            lostResponse: true,
            errorMessage:
              err instanceof Error
                ? err.message
                : "No se recibió respuesta del servidor.",
          });
        }
      }

      let refreshed = jugadores;
      try {
        refreshed = await listJugadoresForAdmin(organizadorId);
        setJugadores(refreshed);
      } catch (refreshErr) {
        setError(
          refreshErr instanceof Error
            ? `No se pudo reconsultar el estado en el servidor: ${refreshErr.message}`
            : "No se pudo reconsultar el estado en el servidor tras el lote."
        );
      }

      const summary = reconcilePublicacionLote(
        intentos,
        preOmitidosCount,
        refreshed
      );
      setPublishBatchSummary(summary);
      setSelectedPublishIds(new Set(summary.reintentablesIds));
      setPublishSelectedModalOpen(false);
      onSaved?.();
    } finally {
      publishingSelectedRef.current = false;
      setPublishingSelected(false);
      setBulkBusy(false);
    }
  };

  const handleConfirmUnpublishSelected = async (
    frozenRetirables: RetiroSeleccionItem[]
  ) => {
    if (unpublishingSelectedRef.current || frozenRetirables.length === 0) return;

    unpublishingSelectedRef.current = true;
    setUnpublishingSelected(true);
    setBulkBusy(true);
    setError("");
    setNotice("");
    setPublishBatchSummary(null);
    setUnpublishBatchSummary(null);

    const intentos: RetiroLoteIntento[] = [];
    try {
      for (const item of frozenRetirables) {
        try {
          const result = await updateJugadorAdminControlsForOrganizer(
            item.targetOrganizadorId,
            item.targetJugadorId,
            { visible_publico: false }
          );
          intentos.push({ item, result });
        } catch (err) {
          intentos.push({
            item,
            lostResponse: true,
            errorMessage:
              err instanceof Error
                ? err.message
                : "No se recibió respuesta del servidor.",
          });
        }
      }

      let refreshed = jugadores;
      try {
        refreshed = await listJugadoresForAdmin(organizadorId);
        setJugadores(refreshed);
      } catch (refreshErr) {
        setError(
          refreshErr instanceof Error
            ? `No se pudo reconsultar el estado en el servidor: ${refreshErr.message}`
            : "No se pudo reconsultar el estado en el servidor tras retirar del sitio."
        );
      }

      const summary = reconcileRetiroPublicacionLote(
        intentos,
        refreshed,
        organizadorId
      );
      setUnpublishBatchSummary(summary);
      setSelectedPublishIds(new Set(summary.reintentablesIds));
      setUnpublishSelectedModalOpen(false);
      onSaved?.();
    } finally {
      unpublishingSelectedRef.current = false;
      setUnpublishingSelected(false);
      setBulkBusy(false);
    }
  };

  const handleRemoveJugador = async (jugador: AdminJugadorRow) => {
    if (
      !window.confirm(
        `¿Eliminar a "${jugador.nombre}" del registro? Se borra su historial de ranking.`
      )
    ) {
      return;
    }
    setBusyJugadorId(jugador.id);
    setError("");
    try {
      await removeJugadorForAdmin(organizadorId, jugador.id);
      setNotice(`Jugador "${jugador.nombre}" eliminado.`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar el jugador");
    } finally {
      setBusyJugadorId(null);
    }
  };

  if (loading) {
    return (
      <div
        className={`account-controls account-controls--loading${
          layout === "page" ? " account-controls--page" : ""
        }`}
      >
        Cargando controles de cuenta…
      </div>
    );
  }

  const showConfigBlocks =
    sectionFilter === "all" || sectionFilter === "configuracion";
  const showBrandingBlock =
    sectionFilter === "all" || sectionFilter === "personalizacion";
  const showPlayersBlock =
    sectionFilter === "all" || sectionFilter === "jugadores";

  const modesSection =
    showConfigBlocks || showBrandingBlock ? (
      <section className="account-controls__section" aria-labelledby="ac-modes-title">
        {showConfigBlocks ? (
          <>
            <h4 id="ac-modes-title" className="account-controls__title">
              Modos de juego habilitados
            </h4>
            <p className="account-controls__hint">
              Activa o desactiva los formatos deportivos disponibles para esta cuenta en su panel de organizador.
            </p>
            <ul className="account-controls__mode-list">
              {GAME_MODES.map((mode) => (
                <li key={mode.id} className="account-controls__mode-item">
                  <label className="account-controls__toggle">
                    <input
                      type="checkbox"
                      checked={modes?.[mode.id] !== false}
                      onChange={() => toggleMode(mode.id)}
                    />
                    <span className="account-controls__toggle-label">
                      {GAME_MODE_LABELS[mode.id]}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="account-controls__permiso-block">
              <label className="account-controls__toggle account-controls__toggle--block">
                <input
                  type="checkbox"
                  checked={permiteAjustePuntos}
                  onChange={() => setPermiteAjustePuntos((v) => !v)}
                />
                <span className="account-controls__toggle-label">
                  Permitir ajuste manual de puntos en el registro
                </span>
              </label>
              <p className="account-controls__hint account-controls__hint--tight">
                Si lo desactivas, el club solo acumula puntos por partidos registrados
                en la app. No podrá sumar ni restar puntos manualmente.
              </p>
            </div>
          </>
        ) : null}

        {showBrandingBlock ? (
          <div className="account-controls__permiso-block">
            <h4
              id={!showConfigBlocks ? "ac-modes-title" : undefined}
              className="account-controls__title"
            >
              Personalización y upgrade visual
            </h4>
            <label className="account-controls__toggle account-controls__toggle--block">
              <input
                type="checkbox"
                checked={premiumBrandingEnabled}
                onChange={() => setPremiumBrandingEnabled((v) => !v)}
              />
              <span className="account-controls__toggle-label">
                Activar upgrade de estilos, colores y logos del club
              </span>
            </label>
            <p className="account-controls__hint account-controls__hint--tight">
              Habilita la identidad visual personalizada del club (paleta, logo y manifiesto visual) en sus vistas operativas y públicas autorizadas.
            </p>
            {premiumBrandingEnabled && (
              <label className="account-controls__field">
                <span className="account-controls__field-label">Manifiesto visual asignado</span>
                <select
                  className="account-controls__select"
                  value={brandingKey}
                  onChange={(e) => setBrandingKey(e.target.value)}
                >
                  {PREMIUM_MANIFEST_OPTIONS.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ) : null}

        <button
          type="button"
          className="account-controls__btn account-controls__btn--primary"
          onClick={() => void saveSettings()}
          disabled={savingModes || !modes}
        >
          {savingModes
            ? "Guardando…"
            : sectionFilter === "personalizacion"
            ? "Guardar personalización"
            : "Guardar configuración"}
        </button>
      </section>
    ) : null;

  const playersSection = (
    <section className="account-controls__section" aria-labelledby="ac-players-title">
      <h4 id="ac-players-title" className="account-controls__title">
        Jugadores del registro ({jugadores.length})
      </h4>
      <p className="account-controls__hint">
        El ranking interno del club incluye a todos los jugadores activos. En{" "}
        <strong>{getOfficialRankingsPageUrl()}</strong> solo aparece quien marques
        con «Sitio oficial» — funciona igual en todos los clubes, sin configuración
        extra por cuenta.
      </p>
      <p className="account-controls__hint account-controls__hint--tight">
        Puedes otorgar acceso a jugadores de esta cuenta a otro organizador. Quitar
        acceso no borra jugadores ni historial.
      </p>

      <form className="account-controls__add-form" onSubmit={(e) => void handleAddJugador(e)}>
        <input
          type="text"
          className="account-controls__input"
          placeholder="Nombre del jugador"
          value={newNombre}
          onChange={(e) => setNewNombre(e.target.value)}
          disabled={addingJugador}
        />
        <input
          type="email"
          className="account-controls__input"
          placeholder="Correo electrónico *"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          disabled={addingJugador}
          required
        />
        <select
          className="account-controls__select"
          value={newCategoria}
          onChange={(e) =>
            setNewCategoria(e.target.value as RivieraJugadorCategoria)
          }
          disabled={addingJugador}
        >
          {CATEGORIAS.map((c) => (
            <option key={c} value={c}>
              {c.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="account-controls__btn"
          disabled={addingJugador || !newNombre.trim() || !newEmail.trim()}
        >
          {addingJugador ? "Agregando…" : "Agregar jugador"}
        </button>
      </form>

      {jugadores.length === 0 ? (
        <p className="account-controls__empty">Sin jugadores en esta cuenta.</p>
      ) : (
        <>
          <div className="account-controls__bulk-bar">
            <input
              type="search"
              className="account-controls__input account-controls__input--search"
              placeholder="Buscar jugador…"
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              disabled={bulkBusy}
              aria-label="Buscar jugador"
            />
            <p className="account-controls__bulk-meta">
              {jugadoresFiltrados.length === jugadores.length
                ? `${jugadores.length} jugadores`
                : `${jugadoresFiltrados.length} de ${jugadores.length} visibles`}
              {jugadoresEditables.length > 0 ? (
                <>
                  {" · "}
                  {publicoBulk.count}/{jugadoresEditables.length} en sitio oficial
                </>
              ) : null}
            </p>
            {membershipTiers ? (
              <div className="account-controls__membership-bar">
                <div
                  className="account-controls__mode-switch"
                  role="group"
                  aria-label="Filtrar por membresía"
                >
                  {MEMBERSHIP_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`account-controls__mode-btn${
                        membershipFilter === f.id
                          ? " account-controls__mode-btn--active"
                          : ""
                      }`}
                      aria-pressed={membershipFilter === f.id}
                      onClick={() => setMembershipFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="account-controls__btn account-controls__btn--ghost"
                  disabled={segmentRows.length === 0}
                  onClick={() => void copySegmentRivieraIds()}
                >
                  Copiar Riviera ID ({segmentRows.length})
                </button>
                <button
                  type="button"
                  className="account-controls__btn account-controls__btn--ghost"
                  disabled={segmentRows.length === 0}
                  onClick={exportSegmentCsv}
                >
                  Exportar CSV
                </button>
                <p className="account-controls__bulk-meta">
                  Sin correos ni teléfonos: aún no existe consentimiento de
                  promociones.
                </p>
              </div>
            ) : null}
            <div className="account-controls__bulk-actions">
              <label
                className="account-controls__bulk-toggle"
                title={
                  playerSearch.trim()
                    ? "Sitio oficial para todos los jugadores visibles"
                    : "Sitio oficial para todos los jugadores activos"
                }
              >
                <input
                  type="checkbox"
                  checked={publicoBulk.all}
                  ref={(el) => {
                    if (el) el.indeterminate = publicoBulk.some;
                  }}
                  disabled={bulkBusy || jugadoresEditables.length === 0}
                  onChange={() =>
                    void bulkPatchJugadores({
                      visible_publico: !publicoBulk.all,
                    })
                  }
                />
                <span>Todos en sitio oficial</span>
              </label>
            </div>
            <div className="account-controls__bulk-buttons">
              <button
                type="button"
                className="account-controls__btn account-controls__btn--ghost"
                disabled={bulkBusy || jugadoresEditables.length === 0}
                onClick={() =>
                  void bulkPatchJugadores({ visible_publico: true })
                }
              >
                Publicar todos
              </button>
              <button
                type="button"
                className="account-controls__btn account-controls__btn--ghost"
                disabled={bulkBusy || jugadoresEditables.length === 0}
                onClick={() =>
                  void bulkPatchJugadores({ visible_publico: false })
                }
              >
                Quitar del sitio
              </button>
            </div>
            <div className="account-controls__bulk-actions account-controls__bulk-actions--grant">
              <div className="account-controls__selection-left">
                <div
                  className="account-controls__mode-switch"
                  role="group"
                  aria-label="Modo de selección"
                >
                  <button
                    type="button"
                    className={`account-controls__mode-btn${
                      selectionMode === "access"
                        ? " account-controls__mode-btn--active"
                        : ""
                    }`}
                    aria-pressed={selectionMode === "access"}
                    disabled={publishingSelected || unpublishingSelected}
                    onClick={() => setSelectionMode("access")}
                  >
                    Seleccionar para otorgar acceso
                  </button>
                  <button
                    type="button"
                    className={`account-controls__mode-btn${
                      selectionMode === "publish"
                        ? " account-controls__mode-btn--active"
                        : ""
                    }`}
                    aria-pressed={selectionMode === "publish"}
                    disabled={publishingSelected || unpublishingSelected}
                    onClick={() => setSelectionMode("publish")}
                  >
                    Seleccionar para publicar
                  </button>
                </div>
                <label
                  className="account-controls__bulk-toggle"
                  title={
                    selectionMode === "publish"
                      ? "Seleccionar jugadores visibles para publicar o quitar del sitio oficial"
                      : "Seleccionar jugadores visibles para otorgar acceso"
                  }
                >
                  <input
                    type="checkbox"
                    checked={selectionBulk.all}
                    ref={(el) => {
                      if (el) el.indeterminate = selectionBulk.some;
                    }}
                    disabled={bulkBusy || selectionBulk.targetIds.length === 0}
                    onChange={() => setSelectionForVisible(!selectionBulk.all)}
                  />
                  <span>
                    Seleccionar visibles ({selectionBulk.count}/
                    {selectionBulk.targetIds.length})
                  </span>
                </label>
              </div>
              <div className="account-controls__bulk-selected-buttons">
                {selectionMode === "access" ? (
                  <button
                    type="button"
                    className="account-controls__btn account-controls__btn--primary"
                    disabled={
                      bulkBusy ||
                      publishingSelected ||
                      unpublishingSelected ||
                      selectedJugadoresForGrant.length === 0
                    }
                    onClick={() => setGrantModalOpen(true)}
                  >
                    Otorgar acceso
                    {selectedJugadoresForGrant.length > 0
                      ? ` (${selectedJugadoresForGrant.length})`
                      : ""}
                  </button>
                ) : (
                  <>
                    {publishSelectionPlan.elegibles.length > 0 ||
                    publishingSelected ? (
                      <button
                        type="button"
                        className="account-controls__btn account-controls__btn--primary"
                        disabled={
                          bulkBusy ||
                          publishingSelected ||
                          unpublishingSelected ||
                          publishSelectionPlan.elegibles.length === 0
                        }
                        onClick={() => setPublishSelectedModalOpen(true)}
                      >
                        {publishingSelected
                          ? "Publicando…"
                          : `Publicar en sitio oficial (${publishSelectionPlan.elegibles.length})`}
                      </button>
                    ) : null}
                    {unpublishSelectionPlan.retirables.length > 0 ||
                    unpublishingSelected ? (
                      <button
                        type="button"
                        className="account-controls__btn account-controls__btn--unpublish"
                        disabled={
                          bulkBusy ||
                          publishingSelected ||
                          unpublishingSelected ||
                          unpublishSelectionPlan.retirables.length === 0
                        }
                        onClick={() => setUnpublishSelectedModalOpen(true)}
                      >
                        {unpublishingSelected
                          ? "Quitando…"
                          : `Quitar del sitio oficial (${unpublishSelectionPlan.retirables.length})`}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>

          <ul className="account-controls__player-list">
          {jugadoresFiltrados.map((j) => {
            const busy = busyJugadorId === j.id;
            const archivado = j.estado === "archivado";
            const publicacion = controlPublicacionOficial(j.publicacion, archivado);
            const publishClass = classifyJugadorForPublication(j);
            const isPublishMode = selectionMode === "publish";
            const canActInPublishMode = isAccionableEnModoPublicacion(
              j,
              organizadorId
            );
            const isRowSelected = isPublishMode
              ? selectedPublishIds.has(j.id)
              : selectedJugadorIds.has(j.id);
            const isRowSelectDisabled =
              busy || bulkBusy || (isPublishMode && !canActInPublishMode);
            const rowSelectTitle =
              isPublishMode && !canActInPublishMode
                ? publishClass.motivo
                : undefined;
            const meta = [
              j.categoria.replace(/_/g, " "),
              `${j.puntos_totales} pts`,
              j.publicacion.esCedido ? "Cedido" : null,
              j.publicacion.rivieraId,
              archivado ? "archivado" : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li
                key={j.id}
                className={`account-controls__player${
                  archivado ? " account-controls__player--archived" : ""
                }${j.publicacion.esCedido ? " account-controls__player--cedido" : ""}${
                  j.publicacion.conflicto ? " account-controls__player--conflicto" : ""
                }${isRowSelected ? " account-controls__player--selected" : ""}${
                  isPublishMode && !canActInPublishMode
                    ? " account-controls__player--publish-locked"
                    : ""
                }`}
              >
                <div className="account-controls__player-main">
                  <label
                    className={`account-controls__player-select${
                      isRowSelectDisabled
                        ? " account-controls__player-select--disabled"
                        : ""
                    }`}
                    title={rowSelectTitle}
                  >
                    <input
                      type="checkbox"
                      checked={isRowSelected}
                      disabled={isRowSelectDisabled}
                      title={rowSelectTitle}
                      onChange={() => toggleJugadorSelection(j)}
                      aria-label={`Seleccionar ${j.nombre}`}
                    />
                  </label>
                  <div className="account-controls__player-text">
                    <div className="account-controls__player-name-row">
                      <span className="account-controls__player-name">{j.nombre}</span>
                      {membershipTiers ? (
                        <span
                          className={`account-controls__status-pill account-controls__status-pill--tier-${tierOfJugador(
                            j
                          ).toLowerCase()}`}
                        >
                          {MEMBERSHIP_TIER_LABELS[tierOfJugador(j)]}
                        </span>
                      ) : null}
                      {isPublishMode && j.publicacion.publicadoGlobal ? (
                        <span className="account-controls__status-pill account-controls__status-pill--published">
                          Ya publicado
                          {j.publicacion.origenNombre
                            ? ` · ${j.publicacion.origenNombre}`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    <span className="account-controls__player-meta">{meta}</span>
                    {publicacion.nota ? (
                      <span
                        className={`account-controls__player-note${
                          publicacion.notaTono === "conflicto"
                            ? " account-controls__player-note--conflicto"
                            : ""
                        }`}
                      >
                        {publicacion.nota}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="account-controls__player-actions">
                  <label
                    className={`account-controls__mini-toggle${
                      publicacion.disabled ? " account-controls__mini-toggle--locked" : ""
                    }`}
                    title={publicacion.title}
                  >
                    <input
                      type="checkbox"
                      checked={publicacion.checked}
                      disabled={publicacion.disabled || busy || bulkBusy}
                      title={publicacion.title}
                      onChange={() => {
                        if (publicacion.disabled) return;
                        void patchJugador(j, {
                          visible_publico: !publicacion.checked,
                        });
                      }}
                      aria-label={
                        publicacion.checked
                          ? `Sitio oficial de ${j.nombre}`
                          : `Publicar a ${j.nombre} en el sitio oficial`
                      }
                    />
                    <span>Sitio oficial</span>
                  </label>
                  {!archivado ? (
                    <button
                      type="button"
                      className="account-controls__btn account-controls__btn--ghost"
                      disabled={busy}
                      onClick={() => void patchJugador(j, { estado: "archivado" })}
                    >
                      Archivar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="account-controls__btn account-controls__btn--ghost"
                      disabled={busy}
                      onClick={() => void patchJugador(j, { estado: "activo" })}
                    >
                      Activar
                    </button>
                  )}
                  <button
                    type="button"
                    className="account-controls__btn account-controls__btn--ghost"
                    disabled={busy}
                    onClick={() => setAccessListJugador(j)}
                  >
                    Ver accesos
                  </button>
                  {membershipTiers && j.publicacion.rivieraId ? (
                    <button
                      type="button"
                      className="account-controls__btn account-controls__btn--ghost"
                      disabled={busy}
                      onClick={() => setMembershipJugador(j)}
                    >
                      Membresía
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="account-controls__btn account-controls__btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      setSelectedJugadorIds(new Set([j.id]));
                      setGrantModalOpen(true);
                    }}
                  >
                    Otorgar acceso
                  </button>
                  <button
                    type="button"
                    className="account-controls__btn account-controls__btn--danger"
                    disabled={busy}
                    onClick={() => void handleRemoveJugador(j)}
                  >
                    Quitar
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        {jugadoresFiltrados.length === 0 ? (
          <p className="account-controls__empty">Ningún jugador coincide con la búsqueda.</p>
        ) : null}
        </>
      )}
    </section>
  );

  return (
    <>
    <div
      className={`account-controls${
        layout === "page" ? " account-controls--page" : ""
      }`}
    >
      {layout === "modal" ? (
        <p className="account-controls__intro">
          Control maestro para <strong>{accountLabel}</strong>. Los cambios aplican
          de inmediato en la app de esta cuenta.
        </p>
      ) : null}

      {error ? (
        <div className="account-controls__banner account-controls__banner--error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="account-controls__banner account-controls__banner--ok" role="status">
          {notice}
        </div>
      ) : null}
      {publishBatchSummary ? (
        <div
          className={`account-controls__banner ${
            publishBatchSummary.fallidos.length > 0
              ? "account-controls__banner--warn"
              : "account-controls__banner--ok"
          }`}
          role={publishBatchSummary.fallidos.length > 0 ? "alert" : "status"}
        >
          <p className="account-controls__batch-summary-line">
            <strong>Publicación de seleccionados:</strong>{" "}
            {publishBatchSummary.publicados}{" "}
            {publishBatchSummary.publicados === 1 ? "publicado" : "publicados"} ·{" "}
            {publishBatchSummary.omitidos}{" "}
            {publishBatchSummary.omitidos === 1 ? "omitido" : "omitidos"} ·{" "}
            {publishBatchSummary.fallidos.length}{" "}
            {publishBatchSummary.fallidos.length === 1 ? "fallido" : "fallidos"}.
          </p>
          {publishBatchSummary.verificadoTrasPerdidaRespuesta ? (
            <p className="account-controls__batch-summary-note">
              Se verificó el estado actualizado directamente con el servidor.
            </p>
          ) : null}
          {publishBatchSummary.yaPublicadosEnServidor.length > 0 ? (
            <ul className="account-controls__batch-failures">
              {publishBatchSummary.yaPublicadosEnServidor.map((p) => (
                <li key={p.jugadorId}>
                  <strong>{p.nombre}</strong>
                  {p.rivieraId ? ` (${p.rivieraId})` : ""}: Ya publicado
                  {p.origenNombre ? ` · ${p.origenNombre}` : ""}.
                </li>
              ))}
            </ul>
          ) : null}
          {publishBatchSummary.fallidos.length > 0 ? (
            <ul className="account-controls__batch-failures">
              {publishBatchSummary.fallidos.map((f) => (
                <li key={f.jugadorId}>
                  <strong>{f.nombre}</strong>
                  {f.rivieraId ? ` (${f.rivieraId})` : ""}: {f.motivo}
                </li>
              ))}
            </ul>
          ) : null}
          {publishBatchSummary.reintentablesIds.length > 0 ? (
            <p className="account-controls__batch-summary-note">
              Quedaron seleccionados únicamente los{" "}
              {publishBatchSummary.reintentablesIds.length}{" "}
              {publishBatchSummary.reintentablesIds.length === 1
                ? "jugador pendiente que puede reintentarse"
                : "jugadores pendientes que pueden reintentarse"}
              .
            </p>
          ) : null}
        </div>
      ) : null}
      {unpublishBatchSummary ? (
        <div
          className={`account-controls__banner ${
            unpublishBatchSummary.fallidos.length > 0
              ? "account-controls__banner--warn"
              : "account-controls__banner--ok"
          }`}
          role={unpublishBatchSummary.fallidos.length > 0 ? "alert" : "status"}
        >
          <p className="account-controls__batch-summary-line">
            <strong>Retiro del sitio oficial:</strong>{" "}
            {unpublishBatchSummary.retirados}{" "}
            {unpublishBatchSummary.retirados === 1 ? "retirado" : "retirados"} ·{" "}
            {unpublishBatchSummary.omitidos}{" "}
            {unpublishBatchSummary.omitidos === 1 ? "ya fuera" : "ya fuera"} ·{" "}
            {unpublishBatchSummary.fallidos.length}{" "}
            {unpublishBatchSummary.fallidos.length === 1 ? "fallido" : "fallidos"}.
          </p>
          {unpublishBatchSummary.verificadoTrasPerdidaRespuesta ? (
            <p className="account-controls__batch-summary-note">
              Se verificó el estado actualizado directamente con el servidor.
            </p>
          ) : null}
          {unpublishBatchSummary.yaRetiradosEnServidor.length > 0 ? (
            <ul className="account-controls__batch-failures">
              {unpublishBatchSummary.yaRetiradosEnServidor.map((p) => (
                <li key={p.jugadorId}>
                  <strong>{p.nombre}</strong>
                  {p.rivieraId ? ` (${p.rivieraId})` : ""}: Ya estaba fuera del
                  sitio oficial.
                </li>
              ))}
            </ul>
          ) : null}
          {unpublishBatchSummary.fallidos.length > 0 ? (
            <ul className="account-controls__batch-failures">
              {unpublishBatchSummary.fallidos.map((f) => (
                <li key={f.jugadorId}>
                  <strong>{f.nombre}</strong>
                  {f.rivieraId ? ` (${f.rivieraId})` : ""}: {f.motivo}
                </li>
              ))}
            </ul>
          ) : null}
          {unpublishBatchSummary.reintentablesIds.length > 0 ? (
            <p className="account-controls__batch-summary-note">
              Quedaron seleccionados únicamente los{" "}
              {unpublishBatchSummary.reintentablesIds.length}{" "}
              {unpublishBatchSummary.reintentablesIds.length === 1
                ? "jugador pendiente por retirar que puede reintentarse"
                : "jugadores pendientes por retirar que pueden reintentarse"}
              .
            </p>
          ) : null}
        </div>
      ) : null}

      {layout === "page" && sectionFilter === "all" ? (
        <div className="account-controls__sections-grid">
          {modesSection}
          {showPlayersBlock ? playersSection : null}
        </div>
      ) : (
        <>
          {modesSection}
          {showPlayersBlock ? playersSection : null}
        </>
      )}
    </div>
      <GrantPlayerAccessModal
        open={grantModalOpen}
        onClose={() => setGrantModalOpen(false)}
        sourceOrganizadorId={organizadorId}
        jugadorIds={selectedJugadoresForGrant.map((j) => j.id)}
        jugadorLabels={selectedJugadoresForGrant.map((j) => j.nombre)}
        onGranted={(message) => {
          setNotice(message);
          setSelectedJugadorIds(new Set());
        }}
        onError={(message) => setError(message)}
      />
      <PublishSelectedPlayersModal
        open={publishSelectedModalOpen}
        plan={publishSelectionPlan}
        submitting={publishingSelected}
        onCancel={() => {
          if (!publishingSelected) setPublishSelectedModalOpen(false);
        }}
        onConfirm={handleConfirmPublishSelected}
      />
      <UnpublishSelectedPlayersModal
        open={unpublishSelectedModalOpen}
        plan={unpublishSelectionPlan}
        submitting={unpublishingSelected}
        onCancel={() => {
          if (!unpublishingSelected) setUnpublishSelectedModalOpen(false);
        }}
        onConfirm={handleConfirmUnpublishSelected}
      />
      <PlayerAccessListModal
        open={accessListJugador != null}
        onClose={() => setAccessListJugador(null)}
        jugadorId={accessListJugador?.id ?? ""}
        jugadorNombre={accessListJugador?.nombre ?? ""}
        onNotice={(message) => setNotice(message)}
        onError={(message) => setError(message)}
      />
      {membershipJugador?.publicacion.rivieraId ? (
        <React.Suspense fallback={null}>
          <PlayerMembershipModal
            rivieraId={membershipJugador.publicacion.rivieraId}
            jugadorNombre={membershipJugador.nombre}
            onClose={() => setMembershipJugador(null)}
            onChanged={() => void loadMembershipTiers()}
          />
        </React.Suspense>
      ) : null}
    </>
  );
};
