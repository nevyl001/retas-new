import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TablerIcon } from "../ui/TablerIcon";
import {
  adminConfirmAndPublish,
  adminDeactivateAssignment,
  adminEnqueueTestClip,
  adminGetPreview,
  adminIssueConnector,
  adminLinkCamera,
  adminListCamClubs,
  adminListConnectors,
  adminListCourtRows,
  adminLoadLivePreview,
  adminReassignCamera,
  adminSetClubLogo,
  adminSetLiveBinding,
  adminSetSignalState,
  adminUpdateCameraSource,
  adminUpsertCourt,
  buildClubConnectorSourceRef,
  parseClubConnectorSourceRef,
  type RivieraCamAdminCameraRow,
  type RivieraCamAdminClub,
  type RivieraCamAdminConnector,
  type RivieraCamAdminCourtRow,
} from "../../lib/rivieracam/adminCamerasApi";
import { resolveOfficialClubLogoUrl } from "../../lib/rivieracam/clubVisuals";
import { formatCourtCount } from "../../lib/rivieracam/playerCatalogNormalize";
import {
  removeRivieraCamClubLogoFiles,
  uploadRivieraCamClubLogo,
  validateRivieraCamLogoFile,
} from "../../lib/rivieracam/uploadClubLogo";
import { RivieraCamClubLogoFrame } from "../rivieracam/RivieraCamClubLogoFrame";
import { RivieraCamLivePlayer } from "../rivieracam/RivieraCamLivePlayer";
import "../rivieracam/rivieracam.css";
import "./AdminRivieraCamPanel.css";

type WizardStep = "ubicacion" | "fuente" | "prueba";

function signalLabel(state: string): string {
  if (state === "ok") return "Se recibió video";
  if (state === "no_signal") return "Sin señal";
  if (state === "needs_config") return "Falta configurar";
  return "Sin comprobar";
}

function recordingLabel(state: string, offersLive: boolean, offersDvr: boolean): string {
  if (state === "available") return "Historial disponible";
  if (state === "pending_dvr") return "Grabaciones pendientes de configurar";
  if (offersLive && !offersDvr) return "Solo señal en vivo";
  if (state === "none") return "Sin historial";
  return "Desconocido";
}

function pubLabel(published: boolean): string {
  return published ? "Publicada" : "No publicada";
}

function formatChecked(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleString("es-MX", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Solo nombres del catálogo seleccionado. No mostrar referencias, URL ni credenciales.
function sourceSummary(
  cam: RivieraCamAdminCameraRow,
  connectors: RivieraCamAdminConnector[],
  clubId: string
): string {
  if (cam.sourceKind === "https_playback") return "Reproducción HTTPS";
  if (cam.sourceKind !== "club_connector") return "Conector pendiente";
  const { connectorId, channel } = parseClubConnectorSourceRef(cam.sourceRef);
  const connector = connectors.find(
    (item) => item.clubId === clubId && item.id === connectorId
  );
  if (!connector) return "Conector sin identificar";
  // El parser usa 0 por defecto, pero el canal 0 también es un canal real.
  const hasChannel = cam.sourceRef?.split("|").includes(`ch:${channel}`);
  return hasChannel && Number.isSafeInteger(channel) && channel >= 0
    ? `${connector.name} · Canal ${channel}`
    : `${connector.name} · Canal sin definir`;
}

export const AdminRivieraCamPanel: React.FC = () => {
  const [clubs, setClubs] = useState<RivieraCamAdminClub[]>([]);
  const [clubId, setClubId] = useState("");
  const [courts, setCourts] = useState<RivieraCamAdminCourtRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [addCourtOpen, setAddCourtOpen] = useState(false);
  const [newCourtName, setNewCourtName] = useState("");

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>("ubicacion");
  const [wizardCourtId, setWizardCourtId] = useState("");
  const [wizardAssignmentId, setWizardAssignmentId] = useState<string | null>(
    null
  );
  const [camName, setCamName] = useState("Cámara 1");
  const [angleLabel, setAngleLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(true);
  const [sourceKind, setSourceKind] = useState<
    "https_playback" | "pending_connector" | "club_connector"
  >("club_connector");
  const [sourceRef, setSourceRef] = useState("");
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [offersLive, setOffersLive] = useState(false);
  const [offersDvr, setOffersDvr] = useState(true);
  const [connectors, setConnectors] = useState<RivieraCamAdminConnector[]>([]);
  const [selectedConnectorId, setSelectedConnectorId] = useState("");
  const [recorderAlias, setRecorderAlias] = useState("riviera-piloto-17");
  const [channelIndex, setChannelIndex] = useState(0);
  const [liveInputId, setLiveInputId] = useState("");
  const [livePlaybackId, setLivePlaybackId] = useState("");
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [bridgeChecks, setBridgeChecks] = useState<{
    lastSeen: boolean;
    recorder: boolean;
    recordings: boolean;
    clip: boolean;
  }>({ lastSeen: false, recorder: false, recordings: false, clip: false });
  const [confirmVisual, setConfirmVisual] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [livePreviewError, setLivePreviewError] = useState("");
  const [liveReceiving, setLiveReceiving] = useState(false);
  const [previewMeta, setPreviewMeta] = useState<{
    clubName: string;
    courtName: string;
    cameraName: string;
    angleLabel: string | null;
  } | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editCam, setEditCam] = useState<RivieraCamAdminCameraRow | null>(null);
  const [editCourtId, setEditCourtId] = useState("");

  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoDraftFile, setLogoDraftFile] = useState<File | null>(null);
  const [logoSaving, setLogoSaving] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [logoNotice, setLogoNotice] = useState("");
  const logoFileRef = useRef<HTMLInputElement>(null);

  const selectedClub = useMemo(
    () => clubs.find((c) => c.id === clubId) || null,
    [clubs, clubId]
  );

  const savedLogoUrl = selectedClub?.logoUrl || null;
  const officialLogoUrl = useMemo(
    () => (clubId ? resolveOfficialClubLogoUrl(clubId) : null),
    [clubId]
  );
  const displayLogoUrl = logoPreviewUrl || savedLogoUrl || officialLogoUrl;
  const hasConfiguredLogo = Boolean(savedLogoUrl);
  const logoDirty = Boolean(logoDraftFile && logoPreviewUrl);

  const loadClubs = useCallback(async () => {
    const rows = await adminListCamClubs();
    setClubs(rows);
    setClubId((prev) => {
      if (prev && rows.some((r) => r.id === prev)) return prev;
      return rows[0]?.id || "";
    });
  }, []);

  const loadCourts = useCallback(async (id: string) => {
    if (!id) {
      setCourts([]);
      return;
    }
    const rows = await adminListCourtRows(id);
    setCourts(rows);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await loadClubs();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cargar clubes");
    } finally {
      setLoading(false);
    }
  }, [loadClubs]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!clubId) return;
    setBusy(true);
    void loadCourts(clubId)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Error al cargar canchas")
      )
      .finally(() => setBusy(false));
    void adminListConnectors(clubId)
      .then((rows) => {
        setConnectors(rows.filter((c) => !c.revokedAt));
        setSelectedConnectorId((prev) =>
          prev && rows.some((r) => r.id === prev && !r.revokedAt)
            ? prev
            : rows.find((r) => !r.revokedAt)?.id || ""
        );
      })
      .catch(() => setConnectors([]));
  }, [clubId, loadCourts]);

  useEffect(() => {
    // Al cambiar de club se descarta la vista previa local y el estado de guardado del logo.
    setLogoDraftFile(null);
    setLogoError("");
    setLogoNotice("");
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (logoFileRef.current) logoFileRef.current.value = "";
  }, [clubId]);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    };
  }, [logoPreviewUrl]);

  const onPickLogo = (file: File | null) => {
    if (!file) return;
    setLogoError("");
    setLogoNotice("");
    try {
      validateRivieraCamLogoFile(file);
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "Archivo no válido");
      if (logoFileRef.current) logoFileRef.current.value = "";
      return;
    }
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setLogoDraftFile(file);
  };

  const cancelLogoDraft = () => {
    setLogoDraftFile(null);
    setLogoError("");
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (logoFileRef.current) logoFileRef.current.value = "";
  };

  const saveLogo = async () => {
    if (!clubId || !logoDraftFile) return;
    setLogoSaving(true);
    setLogoError("");
    setLogoNotice("");
    try {
      const uploadedUrl = await uploadRivieraCamClubLogo(clubId, logoDraftFile);
      const res = await adminSetClubLogo({ clubId, logoUrl: uploadedUrl });
      if (!res.ok) {
        setLogoError(res.error || "No se pudo guardar el logo");
        return;
      }
      // Conserva el logo anterior hasta confirmar asociación; luego refresca.
      cancelLogoDraft();
      await loadClubs();
      setLogoNotice("Logo de Riviera Cam guardado");
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "No se pudo subir el logo");
    } finally {
      setLogoSaving(false);
    }
  };

  const clearConfiguredLogo = async () => {
    if (!clubId || !hasConfiguredLogo) return;
    setLogoSaving(true);
    setLogoError("");
    setLogoNotice("");
    try {
      const res = await adminSetClubLogo({ clubId, logoUrl: null });
      if (!res.ok) {
        setLogoError(res.error || "No se pudo quitar el logo");
        return;
      }
      await removeRivieraCamClubLogoFiles(clubId);
      cancelLogoDraft();
      await loadClubs();
      setLogoNotice("Se restauró el logo oficial del club");
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "No se pudo quitar el logo");
    } finally {
      setLogoSaving(false);
    }
  };

  const openLinkWizard = (courtId: string) => {
    setWizardCourtId(courtId);
    setWizardAssignmentId(null);
    setWizardStep("ubicacion");
    setCamName("Cámara 1");
    setAngleLabel("");
    setIsPrimary(true);
    setSourceKind("https_playback");
    setSourceRef("");
    setPlaybackUrl("");
    setOffersLive(false);
    setOffersDvr(true);
    setConfirmVisual(false);
    setPreviewUrl(null);
    setLivePreviewUrl(null);
    setLivePreviewError("");
    setLiveReceiving(false);
    setPreviewMeta(null);
    setWizardOpen(true);
    setNotice("");
    setError("");
  };

  const openEdit = (courtId: string, cam: RivieraCamAdminCameraRow) => {
    setEditCourtId(courtId || "");
    setEditCam(cam);
    setSourceKind(resolveSourceKind(cam.sourceKind));
    setSourceRef(cam.sourceRef || "");
    setPlaybackUrl("");
    setOffersLive(cam.offersLive);
    setOffersDvr(cam.offersDvr);
    setEditOpen(true);
    setError("");
    setNotice("");
  };

  const onAddCourt = async () => {
    if (!clubId || !newCourtName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminUpsertCourt({
        clubId,
        name: newCourtName.trim(),
      });
      if (!res.ok) {
        setError(res.error || "No se pudo agregar la cancha");
        return;
      }
      setNewCourtName("");
      setAddCourtOpen(false);
      setNotice("Cancha agregada");
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onWizardSaveLocation = async () => {
    if (!clubId || !wizardCourtId) return;
    setBusy(true);
    setError("");
    try {
      if (!wizardAssignmentId) {
        const res = await adminLinkCamera({
          clubId,
          courtId: wizardCourtId,
          name: camName,
          angleLabel: angleLabel || undefined,
          isPrimary,
          sourceKind: "pending_connector",
          offersLive: false,
          offersDvr: false,
        });
        if (!res.ok || !res.assignmentId) {
          setError(res.error || "No se pudo vincular la cámara");
          return;
        }
        setWizardAssignmentId(res.assignmentId);
      }
      setWizardStep("fuente");
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onWizardSaveSource = async () => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    setError("");
    try {
      let nextRef = sourceRef || undefined;
      let nextOffersDvr = offersDvr;
      let nextOffersLive = offersLive;
      if (sourceKind === "club_connector") {
        if (!selectedConnectorId || !recorderAlias.trim()) {
          setError("Selecciona conector y grabador");
          return;
        }
        nextRef = buildClubConnectorSourceRef({
          connectorId: selectedConnectorId,
          alias: recorderAlias.trim(),
          channel: channelIndex,
        });
        setSourceRef(nextRef);
        nextOffersDvr = true;
        nextOffersLive = Boolean(liveInputId.trim()) || offersLive;
        setOffersDvr(true);
        setOffersLive(nextOffersLive);
      }
      const res = await adminUpdateCameraSource({
        assignmentId: wizardAssignmentId,
        sourceKind,
        sourceRef: nextRef,
        playbackUrl:
          sourceKind === "https_playback" ? playbackUrl : undefined,
        offersLive: nextOffersLive,
        offersDvr: nextOffersDvr,
      });
      if (!res.ok) {
        setError(res.error || "No se pudo guardar la fuente");
        return;
      }
      if (sourceKind === "club_connector" && liveInputId.trim()) {
        const liveBind = await adminSetLiveBinding({
          assignmentId: wizardAssignmentId,
          liveInputId: liveInputId.trim(),
          livePlaybackId: livePlaybackId.trim() || undefined,
          offersLive: true,
        });
        if (!liveBind.ok) {
          setError(liveBind.error || "Fuente OK; falló vínculo Live Input");
          return;
        }
      }
      setConfirmVisual(false);
      setWizardStep("prueba");
      const conn = connectors.find((c) => c.id === selectedConnectorId);
      setBridgeChecks({
        lastSeen: Boolean(conn?.online),
        recorder: Boolean(conn?.meta?.aliases?.includes(recorderAlias) || conn?.online),
        recordings: false,
        clip: false,
      });
      const preview = await adminGetPreview(wizardAssignmentId);
      if (preview.ok) {
        setPreviewUrl(preview.playbackUrl || null);
        setPreviewMeta({
          clubName: preview.clubName || "",
          courtName: preview.courtName || "",
          cameraName: preview.cameraName || "",
          angleLabel: preview.angleLabel || null,
        });
        if (preview.playbackUrl) {
          setBridgeChecks((b) => ({ ...b, clip: true, recordings: true }));
        }
      }
      await refreshLivePreview(wizardAssignmentId, nextOffersLive);
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onIssueConnector = async () => {
    if (!clubId) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminIssueConnector({
        clubId,
        name: `Puente ${selectedClub?.name || "club"}`,
      });
      if (!res.ok || !res.token) {
        setError(res.error || "No se pudo emitir el token del puente");
        return;
      }
      setIssuedToken(res.token);
      setNotice(
        "Token emitido una sola vez. Guárdalo en el Mac del club (config del conector)."
      );
      const rows = await adminListConnectors(clubId);
      setConnectors(rows.filter((c) => !c.revokedAt));
      if (res.connectorId) setSelectedConnectorId(res.connectorId);
    } finally {
      setBusy(false);
    }
  };

  const onEnqueueTestClip = async () => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    setError("");
    try {
      const end = new Date();
      const start = new Date(end.getTime() - 60 * 1000);
      const res = await adminEnqueueTestClip({
        assignmentId: wizardAssignmentId,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
      });
      if (!res.ok) {
        setError(res.error || "No se pudo encolar el clip de prueba");
        return;
      }
      setBridgeChecks((b) => ({ ...b, recordings: true }));
      setNotice(
        `Clip de prueba encolado (${res.jobId}). El puente debe estar en start para preparar el video.`
      );
    } finally {
      setBusy(false);
    }
  };

  const onMarkSignal = async (state: "ok" | "no_signal" | "needs_config") => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    try {
      const res = await adminSetSignalState(wizardAssignmentId, state);
      if (!res.ok) {
        setError(res.error || "No se pudo registrar la prueba");
        return;
      }
      setNotice(signalLabel(state));
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const onPublish = async () => {
    if (!wizardAssignmentId) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminConfirmAndPublish(
        wizardAssignmentId,
        confirmVisual
      );
      if (!res.ok) {
        setError(res.error || "No se pudo publicar");
        return;
      }
      setNotice("Publicada en Riviera Cam");
      setWizardOpen(false);
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onDeactivate = async (assignmentId: string) => {
    if (!window.confirm("¿Desactivar esta cámara?")) return;
    setBusy(true);
    try {
      const res = await adminDeactivateAssignment(assignmentId);
      if (!res.ok) {
        setError(res.error || "No se pudo desactivar");
        return;
      }
      setNotice("Cámara desactivada");
      await loadCourts(clubId);
      await loadClubs();
    } finally {
      setBusy(false);
    }
  };

  const onSaveEdit = async () => {
    if (!editCam) return;
    setBusy(true);
    setError("");
    try {
      if (editCourtId && editCourtId !== courts.find((c) =>
        c.cameras.some((x) => x.assignmentId === editCam.assignmentId)
      )?.id) {
        const re = await adminReassignCamera({
          assignmentId: editCam.assignmentId,
          newCourtId: editCourtId,
          isPrimary: editCam.isPrimary,
        });
        if (!re.ok || !re.assignmentId) {
          setError(re.error || "No se pudo reasignar");
          return;
        }
        const up = await adminUpdateCameraSource({
          assignmentId: re.assignmentId,
          sourceKind,
          sourceRef: sourceRef || undefined,
          playbackUrl:
            sourceKind === "https_playback" && playbackUrl
              ? playbackUrl
              : undefined,
          offersLive,
          offersDvr,
        });
        if (!up.ok) {
          setError(up.error || "Fuente no actualizada tras reasignar");
          return;
        }
      } else {
        const up = await adminUpdateCameraSource({
          assignmentId: editCam.assignmentId,
          sourceKind,
          sourceRef: sourceRef || undefined,
          playbackUrl:
            sourceKind === "https_playback" && playbackUrl
              ? playbackUrl
              : undefined,
          offersLive,
          offersDvr,
        });
        if (!up.ok) {
          setError(up.error || "No se pudo actualizar");
          return;
        }
      }
      setEditOpen(false);
      setNotice("Asignación actualizada — requiere nueva verificación para publicar");
      await loadCourts(clubId);
    } finally {
      setBusy(false);
    }
  };

  const resolveSourceKind = (
    kind: string
  ): "https_playback" | "pending_connector" | "club_connector" => {
    if (kind === "https_playback") return "https_playback";
    if (kind === "club_connector") return "club_connector";
    return "pending_connector";
  };

  const refreshLivePreview = async (
    assignmentId: string,
    wantsLive: boolean
  ) => {
    setLivePreviewUrl(null);
    setLivePreviewError("");
    setLiveReceiving(false);
    if (!wantsLive) return;
    const live = await adminLoadLivePreview(assignmentId);
    if (live.ok && live.hlsUrl) {
      setLivePreviewUrl(live.hlsUrl);
      return;
    }
    setLivePreviewError(live.message || live.error || "Directo no disponible");
  };

  const openTestExisting = async (
    courtId: string,
    cam: RivieraCamAdminCameraRow
  ) => {
    setWizardCourtId(courtId);
    setWizardAssignmentId(cam.assignmentId);
    setCamName(cam.name);
    setAngleLabel(cam.angleLabel || "");
    setIsPrimary(cam.isPrimary);
    setSourceKind(resolveSourceKind(cam.sourceKind));
    setSourceRef(cam.sourceRef || "");
    setOffersLive(cam.offersLive);
    setOffersDvr(cam.offersDvr);
    setWizardStep("prueba");
    setWizardOpen(true);
    setConfirmVisual(false);
    setPreviewUrl(null);
    setBridgeChecks({
      lastSeen: false,
      recorder: false,
      recordings: false,
      clip: false,
    });
    setBusy(true);
    setError("");
    try {
      const preview = await adminGetPreview(cam.assignmentId);
      if (preview.ok) {
        // playbackUrl = clip/MP4 o URL HTTPS estática — NO el directo HLS.
        setPreviewUrl(preview.playbackUrl || null);
        setPreviewMeta({
          clubName: preview.clubName || "",
          courtName: preview.courtName || "",
          cameraName: preview.cameraName || "",
          angleLabel: preview.angleLabel || null,
        });
        if (preview.sourceKind) {
          setSourceKind(resolveSourceKind(preview.sourceKind));
        }
        if (typeof preview.offersLive === "boolean") {
          setOffersLive(preview.offersLive);
        }
        if (preview.playbackUrl) {
          setBridgeChecks((b) => ({ ...b, clip: true, recordings: true }));
        }
      } else {
        setPreviewUrl(null);
        setError(preview.error || "Sin vista previa");
      }
      await refreshLivePreview(cam.assignmentId, cam.offersLive);
    } finally {
      setBusy(false);
    }
  };

  const clubCourts = courts.filter((court) => court.clubId === clubId);
  const empty = selectedClub && !loading && !busy && !error && !clubCourts.length;
  const actions = (
    <div className="admin-rcam__toolbar-actions">
      <button
        type="button"
        className="admin-cc__btn admin-cc__btn--ghost"
        title="Actualizar la lista de clubes"
        onClick={() => void refresh()}
        disabled={loading || busy || logoSaving}
      >
        <TablerIcon name="refresh" size={16} />
        Actualizar
      </button>
      {selectedClub && (
        <button
          type="button"
          className="admin-cc__btn admin-cc__btn--primary"
          onClick={() => setAddCourtOpen(true)}
          disabled={loading || busy || logoSaving}
        >
          <TablerIcon name="plus" size={16} />
          Agregar cancha
        </button>
      )}
    </div>
  );

  return (
    <div className="admin-dash__section-stack admin-rcam">
      <section className="admin-rcam__club" aria-label="Club y vista previa">
        <label className="admin-rcam__club-select">
          <span>Club</span>
          <select
            value={clubId}
            onChange={(e) => setClubId(e.target.value)}
            disabled={loading || clubs.length === 0 || logoSaving}
          >
            {clubs.length === 0 ? (
              <option value="">{loading ? "Cargando…" : "Sin clubes"}</option>
            ) : (
              clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {formatCourtCount(c.courtCount)}
                </option>
              ))
            )}
          </select>
        </label>

        {clubId && selectedClub ? (
          <div className="admin-rcam__logo-block">
            <div
              className="admin-rcam__club-preview"
              role="group"
              aria-label={`Vista previa de tarjeta pública de ${selectedClub.name}`}
            >
              <RivieraCamClubLogoFrame
                logoUrl={displayLogoUrl}
                clubName={selectedClub.name}
                size="card"
              />
              <div className="admin-rcam__club-preview-copy">
                <span className="admin-rcam__logo-label">Vista previa</span>
                <span className="admin-rcam__club-preview-name">
                  {selectedClub.name}
                </span>
                <span className="admin-rcam__club-preview-meta">
                  {formatCourtCount(selectedClub.courtCount)}
                </span>
              </div>
            </div>

            <div className="admin-rcam__logo-controls">
              <div className="admin-rcam__logo-actions">
                <input
                  ref={logoFileRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  hidden
                  aria-label="Archivo del logo"
                  onChange={(e) =>
                    onPickLogo(e.target.files?.[0] || null)
                  }
                  disabled={logoSaving || !clubId}
                />
                {!logoDirty ? (
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => logoFileRef.current?.click()}
                    disabled={logoSaving || !clubId}
                  >
                    <TablerIcon name="upload" size={15} />
                    {hasConfiguredLogo || officialLogoUrl
                      ? "Cambiar logo"
                      : "Subir logo"}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                      onClick={() => void saveLogo()}
                      disabled={logoSaving}
                    >
                      {logoSaving ? "Guardando…" : "Guardar"}
                    </button>
                    <button
                      type="button"
                      className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                      onClick={cancelLogoDraft}
                      disabled={logoSaving}
                    >
                      Cancelar
                    </button>
                  </>
                )}
                {hasConfiguredLogo && !logoDirty ? (
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => void clearConfiguredLogo()}
                    disabled={logoSaving}
                  >
                    Usar logo oficial
                  </button>
                ) : null}
              </div>
              <p className="admin-rcam__logo-hint">
                PNG, WebP o JPG · Hasta 5 MB
              </p>
              <div className="admin-rcam__logo-status" aria-live="polite">
                {logoError ? (
                  <p className="admin-rcam__logo-error" role="alert">
                    {logoError}{" "}
                    {logoDraftFile ? (
                      <button
                        type="button"
                        className="admin-rcam__inline-retry"
                        onClick={() => void saveLogo()}
                        disabled={logoSaving}
                      >
                        Reintentar
                      </button>
                    ) : null}
                  </p>
                ) : logoNotice ? (
                  <p className="admin-rcam__logo-notice" role="status">
                    {logoNotice}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <section className="admin-rcam__courts" aria-label="Canchas del club">
        {!empty && (
          <header className="admin-rcam__heading">
            <h2>Canchas</h2>
            {actions}
          </header>
        )}
        {error ? (
          <p className="admin-rcam__error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="admin-rcam__notice" role="status">
            {notice}
          </p>
        ) : null}

        {loading || (busy && !clubCourts.length) ? (
          <p className="admin-rcam__muted" role="status">Cargando Riviera Cam…</p>
        ) : !selectedClub && !error ? (
          <p className="admin-rcam__muted">No hay clubes disponibles.</p>
        ) : null}

        {empty && (
          <div className="admin-rcam__empty">
            <div className="admin-rcam__viewfinder" aria-hidden="true">
              <TablerIcon name="video" size={32} />
            </div>
            <h2>Sin canchas</h2>
            <p>Agrega la primera cancha del club para vincular una cámara.</p>
            {actions}
          </div>
        )}

        {clubCourts.length > 0 && (
          <div className="admin-rcam__grid">
            {clubCourts.map((court) => (
              <article className="admin-rcam__court" key={court.id} aria-label={court.name}>
                <header className="admin-rcam__court-head">
                  <h3>{court.name}</h3>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => openLinkWizard(court.id)}
                    disabled={busy}
                  >
                    <TablerIcon name="plus" size={14} />
                    Vincular cámara
                  </button>
                </header>
                {!court.cameras.length && (
                  <p className="admin-rcam__unlinked">
                    <TablerIcon name="video-off" size={22} />
                    Sin cámara vinculada
                  </p>
                )}
                {court.cameras.map((cam) => {
                  const live = cam.offersLive && cam.signalState === "ok";
                  return (
                    <section className="admin-rcam__camera" key={cam.assignmentId} aria-label={cam.name}>
                      <div className="admin-rcam__camera-head">
                        <div>
                          <h4>{cam.name}</h4>
                          <span className="admin-rcam__caption">
                            {[cam.angleLabel, cam.isPrimary && "Principal"].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        <span
                          className="admin-rcam__signal"
                          data-signal={cam.signalState}
                          title="Señal registrada en la última prueba"
                        >
                          <TablerIcon
                            name={live ? "broadcast" : cam.signalState === "no_signal" ? "video-off" : "video"}
                            size={15}
                          />
                          {live ? "En vivo" : signalLabel(cam.signalState)}
                        </span>
                      </div>
                      <dl className="admin-rcam__facts">
                        <div>
                          <dt>Fuente</dt>
                          <dd>{sourceSummary(cam, connectors, clubId)}</dd>
                        </div>
                        <div>
                          <dt>Última prueba</dt>
                          <dd>{formatChecked(cam.lastCheckedAt)}</dd>
                        </div>
                        <div>
                          <dt>Grabaciones</dt>
                          <dd>{recordingLabel(cam.recordingState, cam.offersLive, cam.offersDvr)}</dd>
                        </div>
                        <div>
                          <dt>Publicación</dt>
                          <dd>{pubLabel(cam.published)}</dd>
                        </div>
                      </dl>
                      <div className="admin-rcam__actions">
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--sm"
                          onClick={() => void openTestExisting(court.id, cam)}
                          disabled={busy}
                        >
                          <TablerIcon name="player-play" size={14} />
                          Probar señal
                        </button>
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                          onClick={() => openEdit(court.id, cam)}
                          disabled={busy}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                          onClick={() => void onDeactivate(cam.assignmentId)}
                          disabled={busy}
                        >
                          Desactivar
                        </button>
                      </div>
                    </section>
                  );
                })}
              </article>
            ))}
          </div>
        )}
      </section>

      {addCourtOpen ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true" aria-label="Agregar cancha">
          <div className="admin-rcam__modal-card">
            <h3>Agregar cancha</h3>
            <p className="admin-rcam__muted">
              {selectedClub?.name || "Club"} — catálogo Riviera Cam
            </p>
            <label className="admin-rcam__field">
              <span>Nombre de la cancha</span>
              <input
                value={newCourtName}
                onChange={(e) => setNewCourtName(e.target.value)}
                placeholder="Cancha Central"
              />
            </label>
            <div className="admin-rcam__modal-actions">
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                onClick={() => setAddCourtOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                onClick={() => void onAddCourt()}
                disabled={busy || !newCourtName.trim()}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {wizardOpen ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true" aria-label="Vincular cámara">
          <div className="admin-rcam__modal-card admin-rcam__modal-card--wide">
            <h3>Vincular cámara</h3>
            <p className="admin-rcam__steps">
              <span className={wizardStep === "ubicacion" ? "is-active" : ""}>
                1. Ubicación
              </span>
              <span className={wizardStep === "fuente" ? "is-active" : ""}>
                2. Fuente
              </span>
              <span className={wizardStep === "prueba" ? "is-active" : ""}>
                3. Prueba y publicación
              </span>
            </p>

            {wizardStep === "ubicacion" ? (
              <div className="admin-rcam__form">
                <label className="admin-rcam__field">
                  <span>Cancha</span>
                  <select
                    value={wizardCourtId}
                    onChange={(e) => setWizardCourtId(e.target.value)}
                  >
                    {courts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="admin-rcam__field">
                  <span>Nombre de cámara</span>
                  <input
                    value={camName}
                    onChange={(e) => setCamName(e.target.value)}
                    placeholder="Cámara 1"
                  />
                </label>
                <label className="admin-rcam__field">
                  <span>Ángulo (opcional)</span>
                  <input
                    value={angleLabel}
                    onChange={(e) => setAngleLabel(e.target.value)}
                    placeholder="Fondo norte"
                  />
                </label>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                  />
                  Cámara principal de la cancha
                </label>
                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardOpen(false)}
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onWizardSaveLocation()}
                    disabled={busy || !camName.trim()}
                  >
                    Continuar
                  </button>
                </div>
              </div>
            ) : null}

            {wizardStep === "fuente" ? (
              <div className="admin-rcam__form">
                <label className="admin-rcam__field">
                  <span>Tipo de fuente</span>
                  <select
                    value={sourceKind}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSourceKind(
                        v === "https_playback"
                          ? "https_playback"
                          : v === "club_connector"
                            ? "club_connector"
                            : "pending_connector"
                      );
                    }}
                  >
                    <option value="club_connector">
                      Conector del club (Reolink / NVR local)
                    </option>
                    <option value="https_playback">
                      URL HTTPS de reproducción
                    </option>
                    <option value="pending_connector">
                      Guardar como pendiente
                    </option>
                  </select>
                </label>

                {sourceKind === "club_connector" ? (
                  <>
                    <div className="admin-rcam__logo-actions">
                      <button
                        type="button"
                        className="admin-cc__btn admin-cc__btn--sm"
                        onClick={() => void onIssueConnector()}
                        disabled={busy || !clubId}
                      >
                        Emitir credencial del puente
                      </button>
                    </div>
                    {issuedToken ? (
                      <p className="admin-rcam__notice" role="status">
                        Token (una vez): <code>{issuedToken}</code>
                      </p>
                    ) : null}
                    <label className="admin-rcam__field">
                      <span>Conector autorizado</span>
                      <select
                        value={selectedConnectorId}
                        onChange={(e) => setSelectedConnectorId(e.target.value)}
                      >
                        <option value="">— Selecciona —</option>
                        {connectors.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.online ? "en línea" : "sin señal"} ·{" "}
                            {c.tokenPrefix}…
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="admin-rcam__field">
                      <span>Grabador (alias local reolink-cli)</span>
                      <select
                        value={recorderAlias}
                        onChange={(e) => setRecorderAlias(e.target.value)}
                      >
                        {Array.from(
                          new Set([
                            "riviera-piloto-17",
                            "riviera-nev",
                            ...(connectors.find((c) => c.id === selectedConnectorId)
                              ?.meta?.aliases || []),
                          ])
                        ).map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="admin-rcam__field">
                      <span>Cloudflare Live Input ID (uid)</span>
                      <input
                        value={liveInputId}
                        onChange={(e) => setLiveInputId(e.target.value)}
                        placeholder="uid del Live Input"
                        autoComplete="off"
                      />
                    </label>
                    <label className="admin-rcam__field">
                      <span>Playback ID HLS (opcional)</span>
                      <input
                        value={livePlaybackId}
                        onChange={(e) => setLivePlaybackId(e.target.value)}
                        placeholder="si difiere del Live Input"
                        autoComplete="off"
                      />
                    </label>
                    <label className="admin-rcam__field">
                      <span>Canal (índice CLI)</span>
                      <select
                        value={String(channelIndex)}
                        onChange={(e) => setChannelIndex(Number(e.target.value))}
                      >
                        {(
                          connectors.find((c) => c.id === selectedConnectorId)?.meta
                            ?.channels || [{ index: 0, name: "Canal 0" }]
                        ).map((ch) => (
                          <option key={ch.index} value={String(ch.index)}>
                            {ch.name} (CLI {ch.index})
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="admin-rcam__muted">
                      source_ref se guarda como connector:…|alias:…|ch:… scoped al
                      club. Dos clubes pueden tener «Cancha 1» y canal 0.
                    </p>
                  </>
                ) : null}

                {sourceKind === "https_playback" ? (
                  <label className="admin-rcam__field">
                    <span>URL HTTPS</span>
                    <input
                      value={playbackUrl}
                      onChange={(e) => setPlaybackUrl(e.target.value)}
                      placeholder="https://…"
                    />
                  </label>
                ) : null}

                {sourceKind === "pending_connector" ? (
                  <p className="admin-rcam__muted">
                    Queda pendiente hasta configurar el puente o una URL HTTPS.
                  </p>
                ) : null}

                {sourceKind !== "club_connector" ? (
                  <>
                    <label className="admin-rcam__check">
                      <input
                        type="checkbox"
                        checked={offersLive}
                        onChange={(e) => setOffersLive(e.target.checked)}
                      />
                      Ofrece señal en vivo
                    </label>
                    <label className="admin-rcam__check">
                      <input
                        type="checkbox"
                        checked={offersDvr}
                        onChange={(e) => setOffersDvr(e.target.checked)}
                      />
                      Ofrece historial / DVR
                    </label>
                  </>
                ) : null}

                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardStep("ubicacion")}
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onWizardSaveSource()}
                    disabled={
                      busy ||
                      (sourceKind === "https_playback" && !playbackUrl.trim()) ||
                      (sourceKind === "club_connector" &&
                        (!selectedConnectorId || !recorderAlias.trim()))
                    }
                  >
                    Continuar a prueba
                  </button>
                </div>
              </div>
            ) : null}

            {wizardStep === "prueba" ? (
              <div className="admin-rcam__form">
                <ul className="admin-rcam__muted" style={{ margin: 0, paddingLeft: "1.1rem" }}>
                  <li>
                    Directo disponible:{" "}
                    {liveReceiving
                      ? "OK (reproduciendo)"
                      : livePreviewUrl
                        ? "lista — toca reproducir"
                        : livePreviewError
                          ? `pendiente — ${livePreviewError}`
                          : offersLive
                            ? "pendiente"
                            : "no ofrecido"}
                  </li>
                  <li>
                    Grabación reproducible:{" "}
                    {bridgeChecks.clip || previewUrl ? "OK" : "pendiente"}
                  </li>
                  <li>
                    Cancha confirmada por una persona:{" "}
                    {confirmVisual ? "OK" : "pendiente"}
                  </li>
                  {sourceKind === "club_connector" ? (
                    <>
                      <li>
                        Última comunicación con el puente:{" "}
                        {bridgeChecks.lastSeen ? "OK" : "pendiente"}
                      </li>
                      <li>
                        Grabador accesible:{" "}
                        {bridgeChecks.recorder ? "OK" : "pendiente"}
                      </li>
                    </>
                  ) : null}
                </ul>
                <div className="admin-rcam__preview">
                  <div className="admin-rcam__preview-meta">
                    <strong>{previewMeta?.clubName}</strong>
                    <span>
                      {previewMeta?.courtName}
                      {previewMeta?.cameraName
                        ? ` · ${previewMeta.cameraName}`
                        : ""}
                      {previewMeta?.angleLabel
                        ? ` · ${previewMeta.angleLabel}`
                        : ""}
                    </span>
                  </div>
                  {livePreviewUrl ? (
                    <div className="admin-rcam__preview-live">
                      <RivieraCamLivePlayer
                        hlsUrl={livePreviewUrl}
                        showAdminDiagnostics
                        onReceivingChange={setLiveReceiving}
                        onFatal={() =>
                          setLivePreviewError(
                            "Fallo al reproducir el directo. Reintenta."
                          )
                        }
                      />
                    </div>
                  ) : null}
                  {previewUrl ? (
                    <video
                      className="admin-rcam__preview-video"
                      src={previewUrl}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedData={() =>
                        setBridgeChecks((b) => ({ ...b, clip: true }))
                      }
                    />
                  ) : null}
                  {!livePreviewUrl && !previewUrl ? (
                    <div className="admin-rcam__preview-empty">
                      {offersLive && livePreviewError
                        ? livePreviewError
                        : sourceKind === "club_connector"
                          ? "Encola un clip de prueba o espera el directo del puente"
                          : sourceKind === "https_playback"
                            ? "Falta configurar — sin URL HTTPS reproducible"
                            : "Falta configurar la fuente de esta cámara"}
                      {offersLive ? (
                        <button
                          type="button"
                          className="admin-cc__btn admin-cc__btn--sm"
                          style={{ marginTop: "0.75rem" }}
                          onClick={() =>
                            wizardAssignmentId &&
                            void refreshLivePreview(wizardAssignmentId, true)
                          }
                          disabled={busy || !wizardAssignmentId}
                        >
                          Reintentar directo
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="admin-rcam__signal-actions">
                  {sourceKind === "club_connector" ? (
                    <button
                      type="button"
                      className="admin-cc__btn admin-cc__btn--sm"
                      onClick={() => void onEnqueueTestClip()}
                      disabled={busy}
                    >
                      Encolar clip de prueba (60 s)
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("ok")}
                    disabled={
                      busy ||
                      (!previewUrl && !livePreviewUrl && !bridgeChecks.clip)
                    }
                  >
                    Se recibió video
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("no_signal")}
                    disabled={busy}
                  >
                    Sin señal
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => void onMarkSignal("needs_config")}
                    disabled={busy}
                  >
                    Guardar sin completar
                  </button>
                </div>
                <label className="admin-rcam__check">
                  <input
                    type="checkbox"
                    checked={confirmVisual}
                    onChange={(e) => setConfirmVisual(e.target.checked)}
                    disabled={
                      !previewUrl && !liveReceiving && !bridgeChecks.clip
                    }
                  />
                  Confirmo que el video corresponde a esta cancha (revisión física)
                </label>
                <div className="admin-rcam__modal-actions">
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                    onClick={() => setWizardStep("fuente")}
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                    onClick={() => void onPublish()}
                    disabled={
                      busy ||
                      !confirmVisual ||
                      (offersDvr &&
                        sourceKind === "club_connector" &&
                        !bridgeChecks.clip)
                    }
                  >
                    Publicar grabaciones en Riviera Cam
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {editOpen && editCam ? (
        <div className="admin-rcam__modal" role="dialog" aria-modal="true" aria-label="Editar asignación">
          <div className="admin-rcam__modal-card">
            <h3>Editar asignación</h3>
            <p className="admin-rcam__muted">{editCam.name}</p>
            <label className="admin-rcam__field">
              <span>Cancha</span>
              <select
                value={editCourtId}
                onChange={(e) => setEditCourtId(e.target.value)}
              >
                {courts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-rcam__field">
              <span>Fuente</span>
              <select
                value={sourceKind}
                onChange={(e) =>
                  setSourceKind(
                    e.target.value === "https_playback"
                      ? "https_playback"
                      : "pending_connector"
                  )
                }
              >
                {sourceKind === "club_connector" && (
                  <option value="club_connector" disabled>Conector del club</option>
                )}
                <option value="https_playback">URL HTTPS</option>
                <option value="pending_connector">Pendiente</option>
              </select>
            </label>
            {sourceKind === "https_playback" ? (
              <label className="admin-rcam__field">
                <span>Nueva URL HTTPS (dejar vacío para no cambiar)</span>
                <input
                  value={playbackUrl}
                  onChange={(e) => setPlaybackUrl(e.target.value)}
                  placeholder={
                    editCam.hasPlaybackUrl
                      ? "URL ya configurada — pega una nueva para reemplazar"
                      : "https://…"
                  }
                />
              </label>
            ) : null}
            <label className="admin-rcam__check">
              <input
                type="checkbox"
                checked={offersLive}
                onChange={(e) => setOffersLive(e.target.checked)}
              />
              Vivo
            </label>
            <label className="admin-rcam__check">
              <input
                type="checkbox"
                checked={offersDvr}
                onChange={(e) => setOffersDvr(e.target.checked)}
              />
              Historial
            </label>
            <div className="admin-rcam__modal-actions">
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--ghost admin-cc__btn--sm"
                onClick={() => setEditOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="admin-cc__btn admin-cc__btn--primary admin-cc__btn--sm"
                onClick={() => void onSaveEdit()}
                disabled={busy}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default AdminRivieraCamPanel;
